// The cross-chain half of /api/swap (called by swap.js; the "_" prefix keeps Pages from routing this file).
//   estimate       { toChain, tokenOut, amountIn, walletAddress, recipient?, userToken?, walletId? } → amountOut, minOut, via, feeMax?
//   execute        { toChain, tokenOut, amountIn, minOut, recipient, refId, userToken, walletId } → challengeId, via
//   bridgeStatus   { via, txHash = the Arc transaction } → state, txHash
//   depositAddress { fromChain, token, amountIn, refundTo, userToken, walletId } → address (money INTO Arc)
//   depositStatus  { address } → deposits[]
// Out of Arc = USDC only: from EURC, Relay answers an opaque router call we cannot check.
import { sha256, toHex } from 'viem'
import { amountProblem, toBaseUnits, isValidAddress } from '../../src/money.js'
import { chainOf, CHAINS } from '../../src/chains.js'
import {
  relayQuote, outboundQuoteBody, checkRelayQuote, relayBatch, relayStatus, relayDeposits,
  cctpQuote, cctpBatch, cctpStatus, simulateDebit, units, ESTIMATE_BPS, EXECUTE_BPS,
} from './_bridgeCore.js'

const W3S_API = 'https://api.circle.com/v1/w3s'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase()
const HASH = /^0x[0-9a-f]{64}$/i
const ACTIONS = ['bridgeStatus', 'depositAddress', 'depositStatus']
export const isBridge = (net, body) => ACTIONS.includes(body.action) || (body.toChain != null && Number(body.toChain) !== net.chainId)

const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } })
const err = (msg, status, detail, code) => {
  if (detail) console.error('[bridge]', msg, JSON.stringify(detail))
  return reply({ error: msg, ...(code ? { code } : {}) }, status)
}

async function circle(method, path, body, apiKey, userToken) {
  const res = await fetch(`${W3S_API}${path}`, {
    method, headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-User-Token': userToken },
    body: body ? JSON.stringify(body) : undefined,
  })
  try { return await res.json() } catch { return { message: `Circle HTTP ${res.status}` } }
}
// The address CIRCLE has for this walletId (same rule as send.js): never one from the request when money moves.
async function walletAddressOf(net, apiKey, userToken, walletId) {
  const d = await circle('GET', '/wallets', null, apiKey, userToken)
  return (d?.data?.wallets || []).find(w => w.id === walletId && w.blockchain === net.circleBlockchain)?.address || null
}
async function feeMaxOf(net, apiKey, userToken, walletId, batchData) {
  const d = await circle('POST', '/transactions/contractExecution/estimateFee',
    { walletId, contractAddress: net.contracts.multicall3From, callData: batchData }, apiKey, userToken)
  return d?.data?.medium?.networkFee ? { feeMax: d.data.medium.networkFee } : { error: d?.message || 'no fee', code: d?.code }
}

// A token or bridge contract pasted as the receiver would swallow the money.
const NOT_A_PERSON = (net) => new Set([
  '0x0000000000000000000000000000000000000000', '0x000000000000000000000000000000000000dead',
  ...Object.values(net.contracts), ...Object.values(net.tokens).map(t => t.address),
  ...CHAINS.flatMap(c => Object.values(c.tokens).map(t => t.address)),
].map(a => a.toLowerCase()))
export const badRecipient = (net, a) => !isValidAddress(a) || NOT_A_PERSON(net).has(a.trim().toLowerCase())

const OWN = 'This is your EZwallet address. It only works on Arc, so money sent to it on another network would be stuck.'

// One key per (refId, exact request): the same request repeated can never create a second transfer, and a changed one
// never gets the old challenge back.
const idempotencyKey = (...parts) => {
  const h = sha256(toHex(JSON.stringify(parts))).slice(2)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

// Quote + check + build. minOut (base units of the destination token) = what the screen promised, 0 for an estimate.
async function plan(net, key, { chain, token, wallet, recipient, amount, minOut = 0n }) {
  const moved = { error: 'The price moved. Check the new amount and try again.', status: 409, code: 'PRICE_MOVED' }
  if (chain.via === 'relay') {
    if (!key) return { error: 'Sending to this network is not set up yet.', status: 503 }
    const q = await relayQuote(key, outboundQuoteBody(net, { chain, token, wallet, recipient, amount, bps: minOut ? EXECUTE_BPS : ESTIMATE_BPS }))
    if (!q.ok) {
      if (q.data?.errorCode === 'AMOUNT_TOO_LOW') return { error: 'This amount is too small for that network.', status: 400, code: 'TOO_SMALL' }
      return { error: 'Could not get a price for that network right now. Please try again in a moment.', status: 502, detail: q.data }
    }
    const c = checkRelayQuote(net, q.data, { chain, token, wallet, recipient, amount, minOut })
    if (c.code === 'PRICE_MOVED') return moved
    if (c.error) return { error: 'This transfer could not be verified - nothing was sent.', status: 502, detail: { bad: c.error, requestId: q.data?.requestId } }
    return { out: c.out, min: c.min, seconds: q.data.details?.timeEstimate ?? null,
      batch: relayBatch(net, { wallet, amount, orderId: c.orderId }) }
  }
  const f = await cctpQuote(chain, amount)
  if (f.error) return { error: 'Could not get a price for that network right now. Please try again in a moment.', status: 502, detail: f }
  // Keep to the minimum on the screen: a bit less margin than usual is fine, less than Circle's current price is not.
  const maxFee = minOut && amount - f.maxFee < minOut ? amount - minOut : f.maxFee
  if (maxFee >= amount) return minOut ? moved : { error: 'This amount is too small for that network.', status: 400, code: 'TOO_SMALL' }
  if (maxFee < f.floor) return moved
  return { out: amount - f.fee, min: amount - maxFee, seconds: null, batch: cctpBatch(net, { chain, recipient, amount, maxFee }) }
}

export async function handleBridge(ctx, net, body) {
  const apiKey = ctx.env.API_KEY || ctx.env.CIRCLE_API_KEY
  const key = ctx.env.RELAY_API_KEY
  const { action, userToken, walletId, refId } = body
  const usdc = net.tokens.USDC

  if (action === 'bridgeStatus') {
    if (!HASH.test(body.txHash)) return err('txHash required', 400)
    const s = body.via === 'cctp' ? await cctpStatus(body.txHash) : await relayStatus(key, body.txHash)
    return s.error ? err('Could not check the transfer right now.', 503, s) : reply(s)
  }
  if (action === 'depositStatus') {
    if (!isValidAddress(body.address)) return err('address required', 400)
    const s = await relayDeposits(key, body.address)
    return s.error ? err('Could not check deposits right now.', 503, s) : reply(s)
  }

  const inbound = action === 'depositAddress'
  const chain = chainOf(inbound ? body.fromChain : body.toChain)
  const sym = inbound ? body.token : body.tokenOut
  const token = chain && Object.hasOwn(chain.tokens, sym) ? chain.tokens[sym] : null
  if (!token) return err('This network or token is not supported.', 400)

  if (inbound) {
    if (chain.via !== 'relay') return err('Receiving from this network is not supported yet.', 400)
    if (!key) return err('Receiving from other networks is not set up yet.', 503)
    if (!apiKey || !userToken || !walletId) return err('missing params', 400)
    const problem = amountProblem(body.amountIn, token.decimals)
    if (problem) return err(problem, 400)
    // A refund happens on the OTHER chain, where this wallet does not exist: it goes back to the sender ("sender", right
    // for a personal wallet) or to an address the user gives (needed for an exchange). Never silently to this wallet.
    // recoveryAddress = who may withdraw what Relay cannot refund by itself: the user's own key, never ours. It
    // takes one personal_sign with that key (docs.relay.link, Programmatic Withdrawals), nothing on the other chain.
    const refundTo = body.refundTo === 'sender' ? '0x0000000000000000000000000000000000000000' : body.refundTo
    if (body.refundTo !== 'sender' && badRecipient(net, refundTo)) return err('refundTo required', 400)
    const wallet = await walletAddressOf(net, apiKey, userToken, walletId)
    if (!wallet) return err('Could not find your wallet - please try again.', 502)
    if (same(refundTo, wallet)) return err(OWN, 400, null, 'OWN_WALLET')
    const amount = toBaseUnits(body.amountIn, token.decimals)
    const q = await relayQuote(key, {
      user: wallet, recipient: wallet, refundTo, recoveryAddress: wallet, useDepositAddress: true, tradeType: 'EXACT_INPUT',
      amount: amount.toString(),
      originChainId: chain.id, originCurrency: token.address, destinationChainId: net.chainId, destinationCurrency: usdc.address,
    })
    if (!q.ok && q.data?.errorCode === 'AMOUNT_TOO_LOW') return err('This amount is too small for that network.', 400, null, 'TOO_SMALL')
    const d = q.data?.details, dep = q.data?.steps?.find(s => s.id === 'deposit')?.depositAddress
    if (!q.ok || badRecipient(net, dep?.address || '') || same(dep.address, wallet) || dep.type !== 'open'
      || !same(dep.recoveryAddress, wallet) || String(d?.currencyIn?.amount) !== amount.toString() || !/^[1-9]\d*$/.test(d?.currencyOut?.amount) || !same(d?.recipient, wallet)
      || d.currencyOut?.currency?.chainId !== net.chainId || !same(d.currencyOut.currency.address, usdc.address)
      || d.currencyIn?.currency?.chainId !== chain.id || !same(d.currencyIn.currency.address, token.address)) {
      return err('Could not create an address right now. Please try again in a moment.', 502, q.ok ? { details: d, dep } : q.data)
    }
    return reply({ address: dep.address, chain: chain.id, token: sym, amountOut: units(d.currencyOut.amount, usdc.decimals) })
  }

  if (action !== 'estimate' && action !== 'execute') return err('unknown action', 400)
  if (body.tokenIn !== 'USDC') return err('Only USDC can be sent to another network. Swap to USDC first.', 400, null, 'USDC_ONLY')
  const problem = amountProblem(body.amountIn, usdc.decimals)
  if (problem) return err(problem, 400)
  const amount = toBaseUnits(body.amountIn, usdc.decimals)

  if (action === 'estimate') {
    const wallet = body.walletAddress
    if (!isValidAddress(wallet)) return err('missing params', 400)
    if (body.recipient && badRecipient(net, body.recipient)) return err('This address cannot receive money.', 400)
    if (body.recipient && same(body.recipient.trim(), wallet)) return err(OWN, 400, null, 'OWN_WALLET')
    // No receiver yet: priced with this wallet as a stand-in, execute never accepts it.
    const p = await plan(net, key, { chain, token, wallet, recipient: (body.recipient || wallet).trim(), amount })
    if (p.error) return err(p.error, p.status, p.detail, p.code)
    // Arc's own fee for this exact batch, when the wallet is known. Missing = the client shows no number, never a guess.
    const fee = apiKey && userToken && walletId ? await feeMaxOf(net, apiKey, userToken, walletId, p.batch.batchData) : {}
    if (fee.error) console.error('[bridge] estimateFee:', fee.error)
    return reply({ via: chain.via, amountOut: units(p.out, token.decimals), minOut: units(p.min, token.decimals),
      seconds: p.seconds, feeMax: fee.feeMax || null })
  }

  if (!apiKey || !userToken || !walletId) return err('missing params', 400)
  if (!UUID.test(refId || '')) return err('refId (uuid) required', 400)
  // No default receiver: this wallet's address is not usable by the user on another chain.
  if (!body.recipient || badRecipient(net, body.recipient)) return err('This address cannot receive money.', 400)
  if (amountProblem(body.minOut, token.decimals)) return err('minOut required', 400)
  const recipient = body.recipient.trim()
  const wallet = await walletAddressOf(net, apiKey, userToken, walletId)
  if (!wallet) return err('Could not find your wallet - please try again.', 502)

  if (same(recipient, wallet)) return err(OWN, 400, null, 'OWN_WALLET')

  const p = await plan(net, key, { chain, token, wallet, recipient, amount, minOut: toBaseUnits(body.minOut, token.decimals) })
  if (p.error) return err(p.error, p.status, p.detail, p.code)
  const sim = await simulateDebit(net, wallet, p.batch, amount)
  if (sim.error) return err('Could not check this transfer right now - nothing was sent. Please try again in a moment.', 503, sim)
  if (sim.code === 'NOT_ENOUGH') return err('Not enough USDC.', 400, null, sim.code)
  if (!sim.ok) return err('This transfer would not go through - nothing was sent.', 502, { reason: sim.reason })
  const fee = await feeMaxOf(net, apiKey, userToken, walletId, p.batch.batchData)
  if (fee.error) return err('Could not check the network fee - nothing was sent. Please try again in a moment.', 502, fee)
  // Gas is paid in the same USDC (networkFee is a decimal string, up to 18 places) → rounded up to 6.
  const [i, f = ''] = String(fee.feeMax).split('.')
  const feeBase = BigInt(i + f.slice(0, 6).padEnd(6, '0')) + (/[1-9]/.test(f.slice(6)) ? 1n : 0n)
  if (sim.before < amount + feeBase) return err(`Not enough USDC for the network fee (up to ${Number(fee.feeMax).toFixed(3)})`, 400, null, 'NO_USDC_FOR_FEE')

  const tx = await circle('POST', '/user/transactions/contractExecution', {
    idempotencyKey: idempotencyKey(refId.toLowerCase(), walletId, chain.id, sym, amount.toString(), body.minOut, recipient.toLowerCase()), walletId, contractAddress: net.contracts.multicall3From, callData: p.batch.batchData, feeLevel: 'MEDIUM', refId,
  }, apiKey, userToken)
  const challengeId = tx?.data?.challengeId
  if (!challengeId) return err(tx?.message || 'no challengeId', 502, tx)
  // No amounts or order id: after a retry Circle may hand back the first challenge, built from an earlier quote.
  return reply({ challengeId, via: chain.via })
}
