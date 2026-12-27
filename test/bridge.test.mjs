// The merged Swap's cross-chain half: a provider answer that differs from the request in ANY way must stop before the PIN.
// The fixture is a real Relay quote (Arc → Base, 20 USDC, 2026-12-27).
import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { getAddress, decodeFunctionData, parseAbi } from 'viem'
import { getNetwork } from '../src/network.js'
import { CHAINS, chainOf } from '../src/chains.js'
import { checkRelayQuote, relayOrderId, relayBatch, cctpBatch, cctpFees, judgeDebit, relayDeposits, relayStatus, FORWARD_HOOK } from '../functions/api/_bridgeCore.js'
import { isBridge, badRecipient, handleBridge } from '../functions/api/_bridge.js'

const net = getNetwork('mainnet')
const RAW = readFileSync(new URL('./fixtures/relay-arc-base.json', import.meta.url), 'utf8')
const WALLET = '0x10d7303decdf11a76b1867bf1186c66120c50e39', RECIPIENT = '0x6adb7d28d23da51709c4f954be1b1be3216467ab'
const OTHER = '0x1111111111111111111111111111111111111111'
const base = chainOf(8453)
const quote = () => JSON.parse(RAW)
const NOW = (quote().protocol.v2.orderData.output.deadline - 3600) * 1000
const ask = (over = {}) => ({ chain: base, token: base.tokens.USDC, wallet: WALLET, recipient: RECIPIENT, amount: 20000000n, now: NOW, ...over })
const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })

test('chain list: unique ids, checksummed addresses, one provider each', () => {
  assert.equal(new Set(CHAINS.map(c => c.id)).size, CHAINS.length)
  for (const c of CHAINS) {
    assert.ok(c.via === 'relay' ? c.slug : Number.isInteger(c.domain), c.name)
    for (const t of Object.values(c.tokens)) assert.equal(getAddress(t.address), t.address, c.name)
  }
  assert.equal(chainOf(5042), null)
})

test('a real Relay quote passes, and its id is the hash of its terms', () => {
  const q = quote(), r = checkRelayQuote(net, q, ask())
  assert.equal(r.error, undefined)
  assert.equal(r.orderId, q.protocol.v2.orderId)
  assert.ok(r.min > 19000000n && r.out >= r.min && r.out <= 20000000n)
})

test('a request that differs from the quote is refused', () => {
  for (const over of [{ recipient: OTHER }, { wallet: OTHER }, { amount: 20000001n }, { chain: chainOf(1), token: chainOf(1).tokens.USDC },
    { token: chainOf(1).tokens.USDC }, { now: NOW + 7200000 }]) assert.ok(checkRelayQuote(net, quote(), ask(over)).error, Object.keys(over)[0])
  assert.equal(checkRelayQuote(net, quote(), ask({ minOut: 20000000n })).code, 'PRICE_MOVED')
})

test('tampered terms are refused, even when the id is recomputed to match them', () => {
  const cases = {
    recipient: o => { o.output.payments[0].recipient = OTHER },
    token: o => { o.output.payments[0].currency = OTHER },
    chain: o => { o.output.chainId = 'ethereum' },
    refund: o => { o.inputs[0].refunds[0].recipient = OTHER },
    'refund on the other chain': o => { o.inputs[0].refunds[1].recipient = OTHER },
    'no refund on Arc': o => { o.inputs[0].refunds.shift() },
    'extra call': o => { o.output.calls = ['0x1234'] },
    'extra payment': o => { o.output.payments.push(o.output.payments[0]) },
    'extra fee': o => { o.fees = [{ recipientChainId: 'arc', recipient: OTHER, currencyChainId: 'arc', currency: OTHER, amount: '1' }] },
    'zero minimum': o => { o.output.payments[0].minimumAmount = '0' },
  }
  for (const [name, change] of Object.entries(cases)) {
    const q = quote(), v2 = q.protocol.v2, old = v2.orderId.slice(2)
    change(v2.orderData)
    v2.orderId = relayOrderId(v2.orderData)
    const step = q.steps.find(s => s.id === 'deposit').data
    step.data = step.data.replace(old, v2.orderId.slice(2))
    const { error } = checkRelayQuote(net, q, ask())
    assert.ok(error && !/hash|id does not match|deposit call/.test(error), `${name}: ${error}`)
  }
})

test('an id or a deposit step that does not match the terms is refused', () => {
  let q = quote(); q.protocol.v2.orderData.output.payments[0].minimumAmount = '1'
  assert.match(checkRelayQuote(net, q, ask()).error, /id does not match/)
  q = quote(); q.steps.find(s => s.id === 'deposit').data.to = OTHER
  assert.match(checkRelayQuote(net, q, ask()).error, /deposit step/)
  q = quote(); q.protocol.v2.paymentDetails.depository = OTHER
  assert.ok(checkRelayQuote(net, q, ask()).error)
  assert.ok(checkRelayQuote(net, {}, ask()).error)
})

const MULTI = parseAbi(['function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool,bytes)[])'])
const callsOf = (batch) => decodeFunctionData({ abi: MULTI, data: batch.batchData }).args[0]

test('batches: exact approve + one pay-in, both to pinned contracts, no failure allowed', () => {
  const r = callsOf(relayBatch(net, { wallet: WALLET, amount: 20000000n, orderId: quote().protocol.v2.orderId }))
  const steps = quote().steps
  assert.deepEqual(r.map(c => c.callData), steps.map(s => s.data.data))     // same bytes as Relay's own steps
  assert.deepEqual(r.map(c => c.target.toLowerCase()), steps.map(s => s.data.to.toLowerCase()))
  const c = callsOf(cctpBatch(net, { chain: chainOf(1329), recipient: RECIPIENT, amount: 5000000n, maxFee: 60000n }))
  assert.equal(c[1].target.toLowerCase(), net.contracts.tokenMessenger.toLowerCase())
  assert.ok(c[1].callData.includes(RECIPIENT.slice(2)) && c[1].callData.includes(FORWARD_HOOK.slice(2)))
  assert.ok([...r, ...c].every(x => x.allowFailure === false))
})

test('CCTP fees: margin on the high price, never a guess', () => {
  const list = [{ finalityThreshold: 2000, minimumFee: 1.3, forwardFee: { low: 50000, med: 52000, high: 60000 } }]
  assert.deepEqual(cctpFees(list, 10000000n), { fee: 53300n, maxFee: 73300n, floor: 61300n })
  for (const bad of [null, {}, [], [{ finalityThreshold: 1000 }], [{ finalityThreshold: 2000, minimumFee: 0 }],
    [{ finalityThreshold: 2000, forwardFee: { med: 1, high: 2 } }]]) assert.equal(cctpFees(bad, 1000000n), null)
})

test('simulation: only an exact debit into the bridge contract passes', () => {
  const T = net.contracts.relayDepository, w = (n) => '0x' + n.toString(16).padStart(64, '0')
  const run = (before, after, tx = {}) => judgeDebit([{ status: '0x1', returnData: before }, { status: '0x1', logs: [{ address: T }], ...tx }, { status: '0x1', returnData: after }], T, 5n)
  assert.equal(run(w(9n), w(4n)).ok, true)
  assert.equal(run(w(9n), w(3n)).ok, false)
  assert.equal(run(w(9n), w(9n)).ok, false)
  assert.equal(run(w(4n), w(0n)).code, 'NOT_ENOUGH')
  assert.equal(run('0x', w(4n)).ok, false)
  assert.equal(run(w(9n), '0x').ok, false)
  assert.equal(run(w(9n), w(4n), { status: '0x0' }).ok, false)
  assert.equal(run(w(9n), w(4n), { logs: [{ address: OTHER }] }).ok, false)
  assert.equal(judgeDebit([], T, 5n).ok, false)
})

test('routing: Arc to Arc stays with the normal swap', () => {
  assert.equal(isBridge(net, { action: 'estimate' }), false)
  assert.equal(isBridge(net, { action: 'execute', toChain: 5042 }), false)
  assert.equal(isBridge(net, { action: 'execute', toChain: 8453 }), true)
  assert.equal(isBridge(net, { action: 'depositAddress' }), true)
})

test('receiver: contracts and dead addresses are refused', () => {
  for (const a of ['', 'x', '0x0000000000000000000000000000000000000000', base.tokens.USDC.address, net.contracts.relayDepository]) assert.equal(badRecipient(net, a), true, a)
  assert.equal(badRecipient(net, RECIPIENT), false)
})

test('deposits: replaced requests are dropped, the payout hash is read', async () => {
  globalThis.fetch = async () => Response.json({ requests: [
    { id: 'a', status: 'waiting', supersededByRequestId: 'b', depositAddress: { address: OTHER } },
    { id: 'c', status: 'success', depositAddress: { address: RECIPIENT } }, { id: 'd', status: 'success', depositAddress: null },
    { id: 'b', status: 'success', supersededByRequestId: null, depositAddress: { address: OTHER }, data: { outTxs: [{ txHash: '0x1' }] } } ] })
  assert.deepEqual(await relayDeposits('k', OTHER), { deposits: [{ id: 'b', state: 'success', txHash: '0x1' }] })
})

test('relay status: only the request paid by this very transaction', async () => {
  const tx = '0x' + 'ab'.repeat(32), row = (h) => ({ status: 'success', data: { inTxs: [{ txHash: h }], outTxs: [{ txHash: '0x2' }] } })
  globalThis.fetch = async () => Response.json({ requests: [row('0x9'), row(tx.toUpperCase().replace('0X', '0x'))] })
  assert.deepEqual(await relayStatus('k', tx), { state: 'success', txHash: '0x2' })
  globalThis.fetch = async () => Response.json({ requests: [row('0x9')] })
  assert.deepEqual(await relayStatus('k', tx), { state: 'waiting', txHash: null })
})

test('deposit address: a strange answer is never shown', async (t) => {
  t.mock.method(console, 'error', () => {})
  const usdc = net.tokens.USDC.address
  const get = async (dep = {}, d = {}, over = {}) => {
    globalThis.fetch = async (u) => String(u).endsWith('/wallets')
      ? Response.json({ data: { wallets: [{ id: 'w', blockchain: net.circleBlockchain, address: WALLET }] } })
      : Response.json({ steps: [{ id: 'deposit', depositAddress: { address: RECIPIENT, type: 'open', recoveryAddress: WALLET, ...dep } }],
        details: { recipient: WALLET, currencyIn: { amount: '20000000', currency: { chainId: 8453, address: base.tokens.USDC.address } },
          currencyOut: { amount: '19900000', currency: { chainId: 5042, address: usdc } }, ...d } })
    const r = await handleBridge({ env: { API_KEY: 'a', RELAY_API_KEY: 'r' } }, net, { action: 'depositAddress', fromChain: 8453, token: 'USDC',
      amountIn: '20', refundTo: 'sender', userToken: 'u', walletId: 'w', ...over })
    return { status: r.status, ...await r.json() }
  }
  const ok = await get()
  assert.equal(ok.address, RECIPIENT); assert.equal(ok.amountOut, '19.9')
  const cur = (amount, chainId, address) => ({ amount, currency: { chainId, address } })
  for (const args of [[{ address: '0x0000000000000000000000000000000000000000' }], [{ address: usdc }], [{ address: WALLET }], [{ address: undefined }],
    [{ type: 'strict' }], [{ recoveryAddress: OTHER }], [{}, { recipient: OTHER }], [{}, { currencyIn: cur('1', 8453, base.tokens.USDC.address) }],
    [{}, { currencyOut: cur('0', 5042, usdc) }], [{}, { currencyOut: cur('19900000', 1, usdc) }],
    [{}, {}, { refundTo: undefined }], [{}, {}, { refundTo: WALLET }], [{}, {}, { fromChain: 1329 }]]) {
    const r = await get(...args)
    assert.ok(r.status >= 400 && !r.address, JSON.stringify(args))
  }
})

// The whole execute, with every service faked.
const FAR = JSON.stringify(quote())
function services({ circleWallet = WALLET, before = 30000000n, fee = '0.02' } = {}) {
  const sent = [], w = (n) => '0x' + n.toString(16).padStart(64, '0')
  globalThis.fetch = async (url, o) => {
    const u = String(url), body = o?.body ? JSON.parse(o.body) : null
    if (u.endsWith('/wallets')) return Response.json({ data: { wallets: [{ id: 'w', blockchain: net.circleBlockchain, address: circleWallet }] } })
    if (u.includes('/quote/v3')) return new Response(FAR)
    if (u === net.simRpc) return Response.json({ result: [{ calls: [{ status: '0x1', returnData: w(before) },
      { status: '0x1', logs: [{ address: net.contracts.relayDepository }] }, { status: '0x1', returnData: w(before - 20000000n) }] }] })
    if (u.endsWith('/estimateFee')) return Response.json({ data: { medium: { networkFee: fee } } })
    if (u.endsWith('/user/transactions/contractExecution')) { sent.push(body); return Response.json({ data: { challengeId: 'c1' } }) }
    throw new Error('unexpected ' + u)
  }
  return sent
}
const REF = '11111111-1111-4111-8111-111111111111'
const run = async (over = {}) => {
  const r = await handleBridge({ env: { API_KEY: 'a', RELAY_API_KEY: 'r' } }, net, { action: 'execute', toChain: 8453, tokenIn: 'USDC', tokenOut: 'USDC',
    amountIn: '20', minOut: '19', recipient: RECIPIENT, refId: REF, userToken: 'u', walletId: 'w', ...over })
  return { status: r.status, ...await r.json() }
}

test('execute: creates one challenge, same request = same idempotency key', async (t) => {
  t.mock.method(Date, 'now', () => NOW)
  const sent = services(), r = await run()
  assert.equal(r.challengeId, 'c1')
  assert.equal(sent.length, 1)
  assert.match(sent[0].idempotencyKey, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
  await run(); await run({ minOut: '18' })
  assert.equal(sent[1].idempotencyKey, sent[0].idempotencyKey)
  assert.notEqual(sent[2].idempotencyKey, sent[0].idempotencyKey)
  assert.equal(sent[0].contractAddress, net.contracts.multicall3From)
})

test('execute: refuses before the PIN', async (t) => {
  t.mock.method(Date, 'now', () => NOW)
  t.mock.method(console, 'error', () => {})
  const cases = [[{ recipient: undefined }], [{ minOut: undefined }], [{ refId: 'x' }], [{ tokenIn: 'EURC' }], [{ toChain: 999999 }], [{ tokenOut: 'toString' }],
    [{ minOut: '19.999999' }], [{ recipient: OTHER }], [{ recipient: WALLET }], [{}, { circleWallet: OTHER }], [{}, { before: 20000000n }], [{}, { before: 20010000n }], [{ walletId: 'z' }]]
  for (const [over, svc] of cases) {
    const sent = services(svc), r = await run(over)
    assert.ok(r.status >= 400 && r.error, JSON.stringify([over, String(svc)]))
    assert.equal(sent.length, 0)
  }
})
