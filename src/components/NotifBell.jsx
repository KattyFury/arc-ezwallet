import { useState, useEffect, useRef } from 'react'
import Icon from './Icon'
import { useNav } from '../nav'
import { getNotifs, dismissNotif, addNotif, markNotifsSeen, hasUnseenNotifs } from '../notif'
import { loadHistoryRows, getTxMemo } from '../chain'
import { findContactName, acct } from '../store'
import { fmtTokenAmount, shortenAddr } from '../data'
import { pollInbox } from '../inbox'

// Detect incoming money (poll Circle's list + on-chain receipts) → create a "received" notification (shared by every screen with a NotifBell)
// Duplicate guard: each tx hash is announced ONCE (a set of announced hashes is stored).
// SPLIT PER WALLET (bug fix 2026-09-11, same fix as notif.js's own notification list, right above) -
// these were global keys too, so a hash "already announced" on one account silently suppressed the
// SAME hash's notification on a different account signed into afterward, and ez_last_recv_ts made an
// old account look like it had no new activity when really it had just never been checked from here.
function notifiedHashes() {
  try { return new Set(JSON.parse(localStorage.getItem(`ez_notified_hashes_${acct()}`) || '[]')) } catch { return new Set() }
}
function markNotified(hash) {
  const s = notifiedHashes(); s.add(hash)
  localStorage.setItem(`ez_notified_hashes_${acct()}`, JSON.stringify([...s].slice(-100)))
}

// Overlap guard: if the network is slow when the next tick arrives, skip that tick - never fire 2 requests in parallel.
let polling = false

function pollIncoming(after) {
  const addr = localStorage.getItem('ez_wallet_addr')
  if (!addr || polling) return
  polling = true
  // The newest 20 of Circle's list + their on-chain receipts (src/chain.js loadHistoryRows) - NOT the explorer API,
  // which answers a Cloudflare bot challenge on mainnet (2026-10-01). Receipts are remembered, so a poll only reads
  // the chain for a transaction it has not seen before.
  loadHistoryRows({ limit: 20 })
    .then(async all => {
      const lower = addr.toLowerCase()
      // A hash the wallet just SENT (from = wallet) AND also received = a SWAP (token exchange, one single tx).
      // → the incoming notification for a swap must say "swap complete", NOT "received from a stranger"
      // (a market vendor seeing an unknown contract address would panic). The two notifications stay separate.
      const outHashes = new Set(all.filter(tx => tx.from?.toLowerCase() === lower).map(tx => tx.hash))
      const recv = all.filter(tx => tx.to?.toLowerCase() === lower)
      const lastSeen = parseInt(localStorage.getItem(`ez_last_recv_ts_${acct()}`) || '0')
      if (recv[0]) localStorage.setItem(`ez_last_recv_ts_${acct()}`, recv[0].timeStamp)
      // Nothing received yet: start from 1, so a new wallet's FIRST payment is announced too.
      else if (!lastSeen && localStorage.getItem('ez_wallet_id')) localStorage.setItem(`ez_last_recv_ts_${acct()}`, '1')
      if (lastSeen) {
        const seen = notifiedHashes()
        for (const tx of recv.filter(tx => parseInt(tx.timeStamp) > lastSeen && !seen.has(tx.hash)).reverse()) {
          const symbol = tx.tokenSymbol || 'USDC'
          const amt = fmtTokenAmount(parseFloat(tx.value) / Math.pow(10, parseInt(tx.tokenDecimal || 6)), symbol)
          if (outHashes.has(tx.hash)) {
            // The INCOMING leg of a swap: do NOT add a separate received notification (user decision 07-20, the two swap
            // notifications were merged) - the Swap screen already fired "Swapped X to ~Y (complete)". Still markNotified so it does not repeat.
          } else if (tx.unverified) {
            // An UNVERIFIED token (meme / airdrop / spam) - YELLOW, says so in words, not tappable (it is not in History).
            addNotif(`Received ${amt} ${symbol} (unverified token) from ${findContactName(tx.from) || shortenAddr(tx.from)}`, 'unverified', tx.hash, `recv-${tx.hash}-${tx.contractAddress}`, null, parseInt(tx.timeStamp) * 1000)
          } else {
            // Show the CONTACT NAME if the sender's address is saved (matching the "Sent to <name>" notification)
            const fromName = findContactName(tx.from) || shortenAddr(tx.from)
            // The sender's NOTE goes into the notification, bold, full length (owner 2026-10-03). Free: the receipt was
            // already read for this row by loadHistoryRows and its memo cached, so getTxMemo does not hit the chain again.
            const memo = await getTxMemo(tx.hash).catch(() => null)
            addNotif(`Received ${amt} ${symbol} from ${fromName}`, 'received', tx.hash, `recv-${tx.hash}`, memo, parseInt(tx.timeStamp) * 1000)
          }
          markNotified(tx.hash)
        }
        after()
      }
    }).catch(() => {}).finally(() => { polling = false })
}

// Colour + icon per notification type.
const STYLE = {
  received: { color: 'var(--color-primary)', icon: 'down' },    // received = green
  sent:     { color: 'var(--color-info)',    icon: 'up' },      // sent = blue
  error:    { color: 'var(--color-error)',   icon: 'warning' }, // error = red
  announce: { color: 'var(--color-brand)',   icon: 'info' },    // from the ezwallet team (src/inbox.js) - owner decision 2026-09-29
  unverified: { color: 'var(--color-warning-text)', icon: 'down' },  // an UNVERIFIED token arrived = yellow (owner 2026-10-03)
}

// THE BELL (Home redesign, owner 2026-12-29) - row 1, right end. Used by Home and Receive, the two screens where money
// is waited for. Three parts: the round button (red dot = something not seen yet), the pill that grows out of it over
// row 1 when money arrives, and the full list a tap opens.
const PILL_MS = 6000
const H = 'calc(48 * var(--u))'
const ROW_TEXT = { minWidth: 0, overflowWrap: 'anywhere' }   // long text wraps, never widens the row

export default function NotifBell({ pollMs = 5000 }) {
  const { navigate } = useNav()
  const [notifs, setNotifs] = useState(getNotifs)
  const [open, setOpen] = useState(false)
  const [pill, setPill] = useState(null)
  const known = useRef(new Set(notifs.map(n => n.id)))

  // Ask on mount, every pollMs, and at once when the app comes back to the front. Nothing while it is hidden.
  useEffect(() => {
    const refresh = () => {
      const list = getNotifs()
      const fresh = list.find(n => n.type === 'received' && !known.current.has(n.id))
      list.forEach(n => known.current.add(n.id))
      setNotifs(list)
      if (fresh) setPill(fresh)
    }
    const tick = () => {
      if (document.visibilityState !== 'visible') return
      refresh()                 // also drops anything that passed 24h while the app stayed open
      pollIncoming(refresh)
      pollInbox(refresh)        // announcements - throttled to 5 minutes inside
    }
    tick()
    const id = setInterval(tick, pollMs)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick) }
  }, [pollMs])

  useEffect(() => {
    if (!pill) return
    const id = setTimeout(() => setPill(null), PILL_MS)
    return () => clearTimeout(id)
  }, [pill])

  useEffect(() => { if (open) markNotifsSeen() }, [open, notifs])

  const unseen = !open && hasUnseenNotifs(notifs)
  const showPill = pill && !open

  function clear(id, e) { e.stopPropagation(); dismissNotif(id); setNotifs(getNotifs()) }
  // Only listed-token transactions have anything to open in History.
  const canOpen = n => n.type === 'received' || n.type === 'sent'

  return (
    <>
      {open && <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />}
      <button onClick={() => { setPill(null); setOpen(v => !v) }} aria-expanded={open}
        aria-label={unseen ? 'Notifications, new' : 'Notifications'}
        style={{
          position: 'absolute', right: 'var(--m)', top: 'calc(16 * var(--u))', height: H, zIndex: 41,
          width: showPill ? 'var(--cw)' : H, transition: 'width 0.35s ease, background 0.2s',
          display: 'flex', alignItems: 'center', justifyContent: 'flex-end', padding: 0, border: 'none', borderRadius: 999,
          background: showPill ? 'var(--color-primary)' : 'var(--color-white)', boxShadow: 'var(--shadow-y2)',
          fontFamily: 'inherit', cursor: 'pointer', overflow: 'hidden', WebkitTapHighlightColor: 'transparent',
        }}>
        {showPill && (
          <span role="status" style={{ flex: 1, minWidth: 0, paddingLeft: 'calc(16 * var(--u))', textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 'var(--fs-caption)', fontWeight: 'var(--fw-semibold)', color: 'var(--color-white)' }}>
            {pill.text.replace(/^Received /, '+')}
          </span>
        )}
        <span style={{ position: 'relative', flexShrink: 0, width: H, height: H, borderRadius: '50%', background: 'var(--color-white)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="bell" size="calc(24 * var(--u))" color="var(--color-black)" />
          {unseen && <span style={{ position: 'absolute', top: 'calc(10 * var(--u))', right: 'calc(12 * var(--u))', width: 'calc(10 * var(--u))', height: 'calc(10 * var(--u))', borderRadius: '50%', background: 'var(--color-error)' }} />}
        </span>
      </button>

      {open && (
        <div role="dialog" aria-label="Notifications" style={{
          position: 'absolute', left: 'var(--m)', width: 'var(--cw)', top: 'calc(72 * var(--u))', maxHeight: '78dvh', zIndex: 41,
          display: 'flex', flexDirection: 'column', gap: 'calc(8 * var(--u))', padding: 'calc(16 * var(--u))', boxSizing: 'border-box',
          background: 'var(--color-white)', borderRadius: 16, boxShadow: 'var(--shadow-y2)',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
            <span style={{ fontSize: 'var(--fs-content-2)', fontWeight: 'var(--fw-semibold)' }}>Notifications</span>
            <button onClick={() => navigate('TxHistory')} style={{ background: 'none', border: 'none', padding: 'calc(8 * var(--u)) 0 calc(8 * var(--u)) calc(16 * var(--u))', fontFamily: 'inherit', fontSize: 'var(--fs-caption)', color: 'var(--color-brand)', cursor: 'pointer' }}>See history</button>
          </div>
          {notifs.length === 0 && <div style={{ padding: 'calc(16 * var(--u)) 0', textAlign: 'center', fontSize: 'var(--fs-caption)', color: 'var(--color-muted-2)' }}>No notifications yet</div>}
          <div className="scroll-hidden" style={{ minHeight: 0, display: 'flex', flexDirection: 'column', gap: 'calc(8 * var(--u))' }}>
            {notifs.map(n => {
              const s = STYLE[n.type] || STYLE.sent
              return (
                <div key={n.id} onClick={canOpen(n) ? () => navigate('TxHistory', n.hash ? { openHash: n.hash } : {}) : undefined}
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'calc(8 * var(--u))', background: 'var(--color-card)', borderRadius: 16, padding: 'calc(8 * var(--u))', flexShrink: 0, cursor: canOpen(n) ? 'pointer' : 'default' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 'calc(8 * var(--u))', fontSize: 'var(--fs-caption)', color: s.color, ...ROW_TEXT }}>
                    <Icon name={s.icon} size="var(--is-caption)" color={s.color} />
                    <span style={ROW_TEXT}>
                      {n.text}
                      {n.memo ? <> · <b style={{ fontWeight: 'var(--fw-bold)' }}>{n.memo}</b></> : null}
                    </span>
                  </span>
                  <button onClick={e => clear(n.id, e)} aria-label="Dismiss" style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', flexShrink: 0, padding: 'calc(8 * var(--u))' }}><Icon name="x" size="calc(20 * var(--u))" color={s.color} /></button>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </>
  )
}
