// The BRIDGE core: Arc USDC → a stablecoin on another chain (src/chains.js), and addresses that bring money INTO Arc.
// Two providers, same shape: Relay (most chains, about 1 s) and Circle CCTP V2 + Forwarding (the chains Relay lacks).
//
// RULES (same spirit as _swapCore.js):
//   · Never sign calldata a provider sent. Relay's order is checked field by field AND its id is recomputed here (EIP-712
//     hash of the terms), then we build approve + deposit ourselves, to contracts pinned in src/network.js.
//   · Simulate before asking for the PIN: exactly `amount` USDC must leave the wallet, into the pinned contract.
//   · The other chain cannot be simulated. Delivery is followed afterwards (relayStatus / cctpStatus).
import { encodeFunctionData, decodeFunctionData, hashStruct, formatUnits, pad } from 'viem'
import { encodeAggregate3, ERC20_ABI, BALANCE_OF_ABI } from './_swapCore.js'

export const RELAY_API = 'https://api.relay.link'
export const IRIS_API = 'https://iris-api.circle.com'
const ARC_DOMAIN = 26
// The estimate shows the minimum at 50 bps; execute asks Relay for a tighter 25 bps, so a small price move between the
// two still meets the minimum the user saw.
export const ESTIMATE_BPS = 50, EXECUTE_BPS = 25

const eq = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase()
const isUint = (s) => /^\d+$/.test(String(s ?? ''))

// ---------- Relay ----------

// Copied from @relay-protocol/settlement-sdk 0.0.165 (MIT), src/order ORDER_EIP712_TYPES. The deposit id = hashStruct(order).
const ORDER_TYPES = {
  Order: [
    { name: 'version', type: 'string' }, { name: 'solverChainId', type: 'string' }, { name: 'solver', type: 'address' },
    { name: 'salt', type: 'uint256' }, { name: 'inputs', type: 'Input[]' }, { name: 'output', type: 'Output' },
    { name: 'fees', type: 'Fee[]' },
  ],
  Input: [{ name: 'payment', type: 'InputPayment' }, { name: 'refunds', type: 'InputRefund[]' }],
  InputPayment: [
    { name: 'chainId', type: 'string' }, { name: 'currency', type: 'bytes' }, { name: 'amount', type: 'uint256' },
    { name: 'weight', type: 'uint256' },
  ],
  InputRefund: [
    { name: 'chainId', type: 'string' }, { name: 'recipient', type: 'bytes' }, { name: 'currency', type: 'bytes' },
    { name: 'minimumAmount', type: 'uint256' }, { name: 'deadline', type: 'uint32' }, { name: 'extraData', type: 'bytes' },
  ],
  Output: [
    { name: 'chainId', type: 'string' }, { name: 'payments', type: 'OutputPayment[]' }, { name: 'deadline', type: 'uint32' },
    { name: 'calls', type: 'bytes[]' }, { name: 'extraData', type: 'bytes' },
  ],
  OutputPayment: [
    { name: 'recipient', type: 'bytes' }, { name: 'currency', type: 'bytes' }, { name: 'minimumAmount', type: 'uint256' },
    { name: 'expectedAmount', type: 'uint256' },
  ],
  Fee: [
    { name: 'recipientChainId', type: 'string' }, { name: 'recipient', type: 'bytes' },
    { name: 'currencyChainId', type: 'string' }, { name: 'currency', type: 'bytes' }, { name: 'amount', type: 'uint256' },
  ],
}
export const relayOrderId = (order) => hashStruct({ types: ORDER_TYPES, primaryType: 'Order', data: order })

const DEPOSIT_ABI = [{ type: 'function', name: 'depositErc20', stateMutability: 'nonpayable', outputs: [], inputs: [
  { name: 'depositor', type: 'address' }, { name: 'token', type: 'address' },
  { name: 'amount', type: 'uint256' }, { name: 'id', type: 'bytes32' },
] }]

export async function relayQuote(key, body) {
  const res = await fetch(`${RELAY_API}/quote/v3`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': key }, body: JSON.stringify(body),
  })
  let data; try { data = await res.json() } catch { data = {} }
  return { ok: res.ok, status: res.status, data }
}

export const outboundQuoteBody = (net, { chain, token, wallet, recipient, amount, bps }) => ({
  user: wallet, recipient, refundTo: wallet, tradeType: 'EXACT_INPUT', amount: amount.toString(), slippageTolerance: String(bps),
  originChainId: net.chainId, originCurrency: net.tokens.USDC.address,
  destinationChainId: chain.id, destinationCurrency: token.address,
})

// Is this quote exactly what the user asked for? → { orderId, out, min } or { error }.
export function checkRelayQuote(net, data, { chain, token, wallet, recipient, amount, minOut = 0n, now = Date.now() }) {
  const usdc = net.tokens.USDC.address, depository = net.contracts.relayDepository
  const v2 = data?.protocol?.v2, o = v2?.orderData, pd = v2?.paymentDetails
  if (!o || o.version !== 'v1') return { error: 'no v1 order' }
  if (o.inputs?.length !== 1 || o.output?.payments?.length !== 1) return { error: 'unexpected order shape' }
  const { payment, refunds } = o.inputs[0], out = o.output, pay = out.payments[0]
  if (payment.chainId !== 'arc' || !eq(payment.currency, usdc) || String(payment.amount) !== amount.toString()) return { error: 'input differs from the request' }
  // A refund goes to this wallet on Arc, or to the receiver on the destination chain - nowhere else.
  if (!refunds?.some(r => r.chainId === 'arc')) return { error: 'no refund on Arc' }
  for (const r of refunds) {
    const good = r.chainId === 'arc' ? eq(r.recipient, wallet) && eq(r.currency, usdc)
      : r.chainId === chain.slug && eq(r.recipient, recipient) && eq(r.currency, token.address)
    if (!good) return { error: 'refund goes elsewhere' }
  }
  if (out.chainId !== chain.slug || !eq(pay.currency, token.address)) return { error: 'another chain or token' }
  if (!eq(pay.recipient, recipient)) return { error: 'pays someone else' }
  if (out.calls?.length) return { error: 'order runs extra calls' }
  if (o.fees?.length) return { error: 'order carries an extra fee' }
  if (!(Number(out.deadline) * 1000 > now + 600000)) return { error: 'expired' }
  if (!isUint(pay.minimumAmount) || !isUint(pay.expectedAmount)) return { error: 'bad output amounts' }
  const min = BigInt(pay.minimumAmount), exp = BigInt(pay.expectedAmount)
  if (min <= 0n || exp < min) return { error: 'bad output amounts' }
  if (min < minOut) return { error: 'below the amount shown', code: 'PRICE_MOVED' }
  if (pd?.chainId !== 'arc' || !eq(pd.depository, depository) || !eq(pd.currency, usdc) || String(pd.amount) !== amount.toString()) return { error: 'payment details differ' }

  // The id we deposit under must be the hash of the very terms checked above.
  let id; try { id = relayOrderId(o) } catch (e) { return { error: `order cannot be hashed: ${e.message}` } }
  if (!eq(id, v2.orderId)) return { error: 'order id does not match its terms' }

  // Relay's own deposit step must say the same (a change of contract or method on their side stops here).
  const step = data.steps?.find(s => s.id === 'deposit')?.data
  if (!step || !eq(step.to, depository) || BigInt(step.value || 0) !== 0n || Number(step.chainId) !== net.chainId) return { error: 'unexpected deposit step' }
  let args; try { ({ args } = decodeFunctionData({ abi: DEPOSIT_ABI, data: step.data })) } catch { return { error: 'unknown deposit call' } }
  if (!eq(args[0], wallet) || !eq(args[1], usdc) || args[2] !== amount || !eq(args[3], id)) return { error: 'deposit call differs' }
  return { orderId: id, out: exp, min }
}

// ---------- Circle CCTP V2 + Forwarding Service ----------

// "cctp-forward" (24 bytes) + version 0 + length 0 (developers.circle.com/cctp/concepts/forwarding-service, single-hook format).
export const FORWARD_HOOK = '0x636374702d666f72776172640000000000000000000000000000000000000000'
const FINALITY = 2000   // standard. Circle's fee API answers the same price for both speeds from Arc (2026-12-27).
const BURN_ABI = [{ type: 'function', name: 'depositForBurnWithHook', stateMutability: 'nonpayable', outputs: [], inputs: [
  { name: 'amount', type: 'uint256' }, { name: 'destinationDomain', type: 'uint32' }, { name: 'mintRecipient', type: 'bytes32' },
  { name: 'burnToken', type: 'address' }, { name: 'destinationCaller', type: 'bytes32' }, { name: 'maxFee', type: 'uint256' },
  { name: 'minFinalityThreshold', type: 'uint32' }, { name: 'hookData', type: 'bytes' },
] }]

// Circle's fee list → { fee, maxFee } in USDC base units, or null when anything is missing (never a guess).
// maxFee = the high forwarding price + 20%: gas may rise while the user types the PIN, and a burn whose maxFee is too
// low is not forwarded. 20% of ~0.07 USDC is about one cent.
export function cctpFees(list, amount) {
  const f = Array.isArray(list) ? list.find(x => x.finalityThreshold === FINALITY) : null
  const { med, high } = f?.forwardFee || {}
  if (!Number.isSafeInteger(med) || !Number.isSafeInteger(high) || med <= 0 || high < med) return null
  if (typeof f.minimumFee !== 'number' || !(f.minimumFee >= 0)) return null
  const bps100 = BigInt(Math.ceil(f.minimumFee * 100))                        // minimumFee is in basis points, may be 1.3
  const protocol = (amount * bps100 + 999999n) / 1000000n
  return { fee: BigInt(med) + protocol, maxFee: (BigInt(high) * 12n + 9n) / 10n + protocol, floor: BigInt(high) + protocol }
}

export async function cctpQuote(chain, amount) {
  const res = await fetch(`${IRIS_API}/v2/burn/USDC/fees/${ARC_DOMAIN}/${chain.domain}?forward=true`)
  let data; try { data = await res.json() } catch { data = null }
  const fees = res.ok ? cctpFees(data, amount) : null
  return fees || { error: `CCTP fee ${res.status}`, detail: data }
}

// ---------- One batch, one PIN ----------

// [approve(contract, amount), pay-in] through Multicall3From → { target, batchData }.
function batchOf(net, target, amount, callData) {
  const approve = encodeFunctionData({ abi: ERC20_ABI, functionName: 'approve', args: [target, amount] })
  return { target, batchData: encodeAggregate3([
    { target: net.tokens.USDC.address, allowFailure: false, callData: approve },
    { target, allowFailure: false, callData },
  ]) }
}
export const relayBatch = (net, { wallet, amount, orderId }) => batchOf(net, net.contracts.relayDepository, amount,
  encodeFunctionData({ abi: DEPOSIT_ABI, functionName: 'depositErc20', args: [wallet, net.tokens.USDC.address, amount, orderId] }))
// destinationCaller = 0: if forwarding ever fails, anyone can deliver the same message by hand. Never burn again.
export const cctpBatch = (net, { chain, recipient, amount, maxFee }) => batchOf(net, net.contracts.tokenMessenger, amount,
  encodeFunctionData({ abi: BURN_ABI, functionName: 'depositForBurnWithHook', args: [
    amount, chain.domain, pad(recipient), net.tokens.USDC.address, pad('0x0'), maxFee, FINALITY, FORWARD_HOOK] }))

// Reads eth_simulateV1's three calls (balance, batch, balance) → { ok, before, reason } - strict: an unreadable balance is
// a refusal, never a zero.
export function judgeDebit(calls, target, amount) {
  if (calls?.length !== 3) return { ok: false, reason: 'missing call results' }
  const [a, tx, b] = calls
  const word = (c) => c.status === '0x1' && /^0x[0-9a-fA-F]{64}$/.test(c.returnData || '') ? BigInt(c.returnData) : null
  const before = word(a), after = word(b)
  if (before === null) return { ok: false, reason: 'balance unreadable' }
  if (before < amount) return { ok: false, before, reason: 'not enough USDC', code: 'NOT_ENOUGH' }
  if (tx.status !== '0x1') return { ok: false, before, reason: `batch reverts: ${tx.error?.message || ''}` }
  if (after === null) return { ok: false, before, reason: 'balance unreadable' }
  if (before - after !== amount) return { ok: false, before, reason: `wallet would lose ${before - after}, asked ${amount}` }
  if (!tx.logs?.some(l => eq(l.address, target))) return { ok: false, before, reason: 'the bridge contract recorded nothing' }
  return { ok: true, before }
}

export async function simulateDebit(net, wallet, { target, batchData }, amount) {
  if (!net.simRpc) return { error: 'no simulation RPC configured' }
  const bal = { to: net.tokens.USDC.address, data: encodeFunctionData({ abi: BALANCE_OF_ABI, functionName: 'balanceOf', args: [wallet] }) }
  let sim
  try {
    const r = await fetch(net.simRpc, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'eth_simulateV1', params: [{
        blockStateCalls: [{ calls: [bal, { from: wallet, to: net.contracts.multicall3From, data: batchData, value: '0x0' }, bal] }],
        validation: false, traceTransfers: false, returnFullTransactions: false,
      }, 'latest'] }) })
    sim = await r.json()
  } catch (e) { return { error: `simulation RPC unreachable: ${e.message}` } }
  if (sim.error || !sim.result?.[0]?.calls) return { error: `eth_simulateV1: ${sim.error?.message || 'no result'}` }
  return judgeDebit(sim.result[0].calls, target, amount)
}

// ---------- Following the money ----------

// → { state: 'waiting' | 'pending' | 'success' | 'refund' | 'failure', txHash }
const RELAY_STATES = { waiting: 'waiting', depositing: 'pending', pending: 'pending', submitted: 'pending', success: 'success', refund: 'refund', failure: 'failure' }
// Looked up by the Arc transaction the user signed, never by a quote's requestId: a retry makes a new quote, so the id at
// hand may belong to an order nobody paid. Relay ignores filters it does not know, hence the check on the answer.
export async function relayStatus(key, arcTx) {
  const res = await fetch(`${RELAY_API}/requests/v3?depositTxHash=${arcTx}`, { headers: { 'x-api-key': key } })
  let d; try { d = await res.json() } catch { d = {} }
  if (!res.ok || !Array.isArray(d.requests)) return { error: `Relay requests ${res.status}`, detail: d }
  const r = d.requests.find(r => r.data?.inTxs?.some(t => eq(t.txHash, arcTx)))
  return { state: r ? RELAY_STATES[r.status] || 'pending' : 'waiting', txHash: r?.data.outTxs?.[0]?.txHash || null }
}
// `attested` without a txHash for a long time = Circle has not forwarded: deliver the same message by hand (HANDOFF).
export async function cctpStatus(burnTx) {
  const res = await fetch(`${IRIS_API}/v2/messages/${ARC_DOMAIN}?transactionHash=${burnTx}`)
  if (res.status === 404) return { state: 'waiting', txHash: null, attested: false }
  let d; try { d = await res.json() } catch { d = {} }
  if (!res.ok) return { error: `CCTP status ${res.status}`, detail: d }
  const m = d.messages?.[0]
  return { state: m?.forwardTxHash ? 'success' : m ? 'pending' : 'waiting', txHash: m?.forwardTxHash || null, attested: m?.status === 'complete' }
}

// Every order paid into a deposit address (each deposit gets its own request; Relay may replace one by another, the
// replaced one is dropped) → [{ id, state, txHash }]. After a refund to the sender, the first outTx is the refund itself.
export async function relayDeposits(key, address) {
  const res = await fetch(`${RELAY_API}/requests/v3?${new URLSearchParams({ depositAddress: address, limit: '20' })}`, { headers: { 'x-api-key': key } })
  let d; try { d = await res.json() } catch { d = {} }
  if (!res.ok || !Array.isArray(d.requests)) return { error: `Relay requests ${res.status}`, detail: d }
  return { deposits: d.requests.filter(r => eq(r.depositAddress?.address, address) && !r.supersededByRequestId).map(r => ({ id: r.id, state: RELAY_STATES[r.status] || 'pending', txHash: r.data?.outTxs?.[0]?.txHash || null })) }
}

export const units = (base, decimals) => formatUnits(BigInt(base), decimals)
