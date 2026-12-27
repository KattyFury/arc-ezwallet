// Live check of the bridge core on Arc mainnet - quotes + eth_simulateV1 only. Nothing is signed, nothing costs money.
//   RELAY_API_KEY=... node tools/verify-bridge.mjs <wallet holding USDC> [amount=5]
// Every chain of src/chains.js: quote → check → build → simulate from that wallet, paying the wallet's own address.
import { getNetwork } from '../src/network.js'
import { CHAINS } from '../src/chains.js'
import { toBaseUnits } from '../src/money.js'
import { relayQuote, outboundQuoteBody, checkRelayQuote, relayBatch, cctpQuote, cctpBatch, simulateDebit, units, ESTIMATE_BPS } from '../functions/api/_bridgeCore.js'

const [wallet, amt = '5'] = process.argv.slice(2)
const key = process.env.RELAY_API_KEY
if (!wallet || !key) { console.error('Usage: RELAY_API_KEY=... node tools/verify-bridge.mjs <wallet> [amount]'); process.exit(1) }
const net = getNetwork('mainnet'), amount = toBaseUnits(amt, 6)

async function one(chain, sym) {
  const token = chain.tokens[sym], ask = { chain, token, wallet, recipient: wallet, amount }
  let r, batch
  if (chain.via === 'relay') {
    const q = await relayQuote(key, outboundQuoteBody(net, { ...ask, bps: ESTIMATE_BPS }))
    if (!q.ok) return `quote ${q.status} ${q.data?.errorCode || ''} ${q.data?.message || ''}`
    r = checkRelayQuote(net, q.data, ask)
    if (!r.error) batch = relayBatch(net, { ...ask, orderId: r.orderId })
  } else {
    r = await cctpQuote(chain, amount)
    if (!r.error) { r.out = amount - r.fee; r.min = amount - r.maxFee; batch = cctpBatch(net, { ...ask, maxFee: r.maxFee }) }
  }
  if (r.error) return `REFUSED ${r.error}`
  const sim = await simulateDebit(net, wallet, batch, amount)
  const d = chain.tokens[sym].decimals, out = r.out, min = r.min
  return { ok: sim.ok, line: `out ${units(out, d)}  min ${units(min, d)}  sim ${sim.ok ? 'OK' : sim.error || sim.reason}` }
}

let bad = 0
const jobs = CHAINS.flatMap(c => Object.keys(c.tokens).map(s => [c, s]))
for (let i = 0; i < jobs.length; i += 5) {
  await Promise.all(jobs.slice(i, i + 5).map(async ([c, s]) => {
    const r = await one(c, s).catch(e => `ERROR ${e.message}`)
    if (!r.ok) bad++
    console.log(`${r.ok ? '✅' : '❌'} ${c.name} ${s} (${c.via}): ${r.line || r}`)
  }))
}
console.log(bad ? `${bad} of ${jobs.length} failed` : `all ${jobs.length} OK`)
process.exit(bad ? 1 : 0)
