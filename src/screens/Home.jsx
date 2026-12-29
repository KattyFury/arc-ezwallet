import { useState, useEffect } from 'react'
import NavBar from '../components/NavBar'
import Icon from '../components/Icon'
import NotifBell from '../components/NotifBell'
import FundsPopup from '../components/FundsPopup'
import { useNav } from '../nav'
import { fmtTokenAmount, shortenAddr, GAS_RESERVE_USDC } from '../data'
import { getTokenBalances, cachedBalances, getUnverifiedTokens } from '../chain'
import { ensureWalletAddress } from '../circle'
import { useFitFontSize } from '../useFitFontSize'
import { SHORTCUTS, MAX_SHORTCUTS, loadShortcuts, saveShortcuts } from '../shortcuts'

// HOME ("One card", owner 2026-12-29). On the 10-row grid: row 1 = address, copy, bell. Rows 2-5 = one balance card,
// other tokens unfold inside it. Rows 6-9 = 7 shortcuts + Edit, then Send and Receive as two flat full-width buttons.
// Row 10 = NavBar. No QR here: it is on the Receive screen.
const MAIN = [['USDC', '$'], ['EURC', '€']]
const IDLE_MS = 10 * 60 * 1000   // the open token list folds itself after 10 minutes without a touch
const CARD = { background: 'var(--color-card)', borderRadius: 16, flexShrink: 0 }
const TOKEN_ICON = { width: 'calc(24 * var(--u))', height: 'calc(24 * var(--u))', borderRadius: '50%', flexShrink: 0 }
const PLAIN_BTN = { background: 'none', border: 'none', padding: 0, fontFamily: 'inherit', color: 'var(--color-content)', cursor: 'pointer', WebkitTapHighlightColor: 'transparent' }
const LINE = '1px solid var(--color-line)'

function MainBalance({ symbol, sign, amount, small, note }) {
  const text = amount == null ? '…' : sign + fmtTokenAmount(amount, symbol).replace(/^\d+/, n => n.replace(/\B(?=(\d{3})+$)/g, ','))   // commas in the whole part only
  const [ref, fitSize, fitLine] = useFitFontSize(text, { max: small ? 22 : 34, min: 14, weight: 600 })
  const icon = `calc(${small ? 24 : 40} * var(--u))`
  return (
    <div style={{ flex: small ? '0 0 calc(56 * var(--u))' : '1 1 0', minHeight: 0, display: 'flex', alignItems: 'center', gap: 'calc(16 * var(--u))', borderBottom: LINE }}>
      <img src={`/tokens/${symbol.toLowerCase()}.png`} alt="" style={{ ...TOKEN_ICON, width: icon, height: icon }} />
      <span style={{ flexShrink: 0, maxWidth: '45%', fontSize: 'var(--fs-content-2)' }}>
        {symbol}
        {note && <span style={{ display: 'block', fontSize: 'var(--fs-small)', color: 'var(--color-warning-text)' }}>{note}</span>}
      </span>
      <span ref={ref} style={{ flex: 1, minWidth: 0, textAlign: 'right', fontSize: fitSize, lineHeight: fitLine, fontWeight: 'var(--fw-semibold)', whiteSpace: 'nowrap' }}>{text}</span>
    </div>
  )
}

function AssetRow({ icon, name, amount, title }) {
  return (
    <div title={title} style={{ display: 'flex', alignItems: 'center', gap: 'calc(8 * var(--u))', minHeight: 'calc(40 * var(--u))', fontSize: 'var(--fs-content-2)' }}>
      {icon}
      <span style={{ minWidth: 0, maxWidth: '50%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
      <span style={{ marginLeft: 'auto', fontWeight: 'var(--fw-semibold)', whiteSpace: 'nowrap' }}>{amount}</span>
    </div>
  )
}

// Pick the shortcuts: the tap order is the order on Home.
function EditShortcuts({ ids, onSave, onClose }) {
  const [picked, setPicked] = useState(ids)
  const full = picked.length >= MAX_SHORTCUTS
  const toggle = id => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : p.length < MAX_SHORTCUTS ? [...p, id] : p))
  return (
    <div className="popup-overlay" onClick={onClose}>
      <div role="dialog" aria-label="Edit shortcuts" className="scroll-hidden" onClick={e => e.stopPropagation()} style={{
        position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '85dvh', maxWidth: 'var(--screen-max)', margin: '0 auto', boxSizing: 'border-box',
        background: 'var(--color-white)', borderRadius: '16px 16px 0 0', padding: 'calc(24 * var(--u)) var(--m) calc(32 * var(--u))',
      }}>
        <div className="popup-title">Edit shortcuts</div>
        <div style={{ margin: 'calc(8 * var(--u)) 0 calc(16 * var(--u))', textAlign: 'center', fontSize: 'var(--fs-caption)', color: 'var(--color-muted-2)' }}>
          {full ? 'All 7 places are used. Tap one to remove it.' : 'Tap in the order you want, up to 7.'}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 'calc(8 * var(--u))' }}>
          {SHORTCUTS.map(s => {
            const n = picked.indexOf(s.id) + 1
            const off = !n && full
            return (
              <button key={s.id} onClick={() => toggle(s.id)} disabled={off} aria-pressed={n > 0} style={{
                ...PLAIN_BTN, ...TILE, position: 'relative', height: 'calc(76 * var(--u))', cursor: off ? 'default' : 'pointer', background: 'var(--color-card)',
                boxShadow: n ? 'inset 0 0 0 2px var(--color-brand)' : 'none', color: off ? 'var(--color-muted)' : 'var(--color-content)',
              }}>
                <Icon name={s.icon} size="var(--it)" color={off ? 'var(--color-muted)' : 'var(--color-brand)'} />
                {s.label}
                {n > 0 && <span style={{ position: 'absolute', top: 'calc(4 * var(--u))', right: 'calc(4 * var(--u))', width: 'calc(20 * var(--u))', height: 'calc(20 * var(--u))', borderRadius: '50%', background: 'var(--color-brand)', color: 'var(--color-white)', fontSize: 'var(--fs-small)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{n}</span>}
              </button>
            )
          })}
        </div>
        <div className="popup-actions" style={{ marginTop: 'calc(24 * var(--u))' }}>
          <button className="btn btn-secondary" onClick={onClose}>Back</button>
          <button className="btn btn-primary" disabled={!picked.length} onClick={() => onSave(picked)}>Save</button>
        </div>
      </div>
    </div>
  )
}

const TILE = {
  minWidth: 0, borderRadius: 16, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 'var(--it-gap)',
  fontSize: 'var(--fs-small)', fontWeight: 'var(--fw-semibold)', whiteSpace: 'nowrap',
}

export default function Home() {
  const { navigate } = useNav()
  const [walletAddr, setWalletAddr] = useState(localStorage.getItem('ez_wallet_addr') || '')
  const [tokens, setTokens] = useState(() => cachedBalances(walletAddr))   // null = NOT KNOWN YET → '…', never a made-up 0
  const [unverified, setUnverified] = useState([])   // tokens this app does not list: view only, names are untrusted
  const [showOthers, setShowOthers] = useState(false)
  const [sending, setSending] = useState(false)      // the "Send to" sheet
  const [funds, setFunds] = useState(null)           // 'deposit' | 'withdraw' | null - FundsPopup
  const [editing, setEditing] = useState(false)
  const [shortcuts, setShortcuts] = useState(loadShortcuts)
  const [copied, setCopied] = useState(false)

  // Read again 5s after the previous read ENDS (never two at once, so an old answer cannot replace a newer one): money
  // can arrive any moment. A failed read keeps the last known balances.
  useEffect(() => {
    let cancelled = false
    let timer = null
    let addr = null   // the address lookup is retried in the same loop: a network drop at opening must not leave Home stuck
    const load = async () => {
      if (!document.hidden) {
        try {
          if (!addr) {
            addr = await ensureWalletAddress()
            if (addr && !cancelled) {
              setWalletAddr(addr)
              getUnverifiedTokens().then(us => { if (!cancelled) setUnverified(us) }).catch(() => {})
            }
          }
          if (addr && !cancelled) { const ts = await getTokenBalances(addr); if (!cancelled) setTokens(ts) }
        } catch { /* next round */ }
      }
      if (!cancelled) timer = setTimeout(load, 5000)
    }
    load()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [])

  useEffect(() => {
    if (!showOthers) return
    let timer
    const restart = () => { clearTimeout(timer); timer = setTimeout(() => setShowOthers(false), IDLE_MS) }
    restart()
    const events = ['pointerdown', 'keydown', 'wheel', 'touchmove']
    events.forEach(e => window.addEventListener(e, restart, { passive: true }))
    return () => { clearTimeout(timer); events.forEach(e => window.removeEventListener(e, restart)) }
  }, [showOthers])

  const amountOf = symbol => (tokens ? tokens.find(t => t.symbol === symbol)?.amount ?? 0 : null)
  const others = (tokens || []).filter(t => !MAIN.some(([s]) => s === t.symbol) && t.amount > 0)
  const otherCount = others.length + unverified.length
  const lowUsdc = tokens && amountOf('USDC') < GAS_RESERVE_USDC

  async function copyAddr() {
    if (!walletAddr) return
    await navigator.clipboard.writeText(walletAddr)
    setCopied(true); setTimeout(() => setCopied(false), 1500)
  }

  const tile = (s, onClick, extra) => (
    <button key={s.label} onClick={onClick} style={{ ...PLAIN_BTN, ...TILE, height: 'calc(76 * var(--u))', background: 'var(--color-white)', boxShadow: 'var(--shadow-y2)', ...extra }}>
      <Icon name={s.icon} size="var(--it)" color={s.color || 'var(--color-brand)'} />
      {s.label}
    </button>
  )

  return (
    <div className="screen" style={{ background: 'var(--color-card)' }}>
      {/* Blurred while Deposit / Withdraw is open, same as Account. */}
      <div style={{ position: 'absolute', inset: 0, filter: funds ? 'blur(6px)' : 'none', pointerEvents: funds ? 'none' : 'auto' }}>
        {/* ROW 1 */}
        <button onClick={copyAddr} aria-label="Copy wallet address" style={{
          ...PLAIN_BTN, position: 'absolute', left: 'var(--m)', top: 'calc(16 * var(--u))', height: 'calc(48 * var(--u))',
          display: 'flex', alignItems: 'center', gap: 'calc(8 * var(--u))', fontSize: 'var(--fs-content-1)', fontWeight: 'var(--fw-semibold)',
        }}>
          {copied ? 'Address copied' : walletAddr ? shortenAddr(walletAddr) : '…'}
          <Icon name={copied ? 'check' : 'copy'} size="calc(20 * var(--u))" color={copied ? 'var(--color-primary)' : 'var(--color-brand)'} />
        </button>
        <NotifBell />

        {/* ROWS 2-5: closed = two big balances; open = they shrink and the rest of the card is the token list. */}
        <div style={{
          position: 'absolute', left: 'var(--m)', width: 'var(--cw)', top: '10.19dvh', height: '38.86dvh', boxSizing: 'border-box',
          display: 'flex', flexDirection: 'column', padding: '0 calc(16 * var(--u))', overflow: 'hidden',
          background: 'var(--color-white)', borderRadius: 16, boxShadow: 'var(--shadow-y2)',
        }}>
          {MAIN.map(([symbol, sign]) => (
            <MainBalance key={symbol} symbol={symbol} sign={sign} amount={amountOf(symbol)} small={showOthers}
              note={symbol === 'USDC' && lowUsdc && !showOthers ? 'Out of USDC for transaction fees' : null} />
          ))}
          <button onClick={() => setShowOthers(v => !v)} aria-expanded={showOthers} style={{
            ...PLAIN_BTN, flexShrink: 0, height: 'calc(56 * var(--u))', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 'var(--fs-content-2)', color: 'var(--color-muted-2)',
          }}>
            Other tokens{otherCount > 0 ? ` (${otherCount})` : ''}
            <Icon name="down2" size="calc(24 * var(--u))" style={{ transform: showOthers ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
          </button>
          {showOthers && (
            <div className="scroll-thin" style={{ flex: '1 1 0', minHeight: 0, marginRight: 'calc(-12 * var(--u))', paddingRight: 'calc(8 * var(--u))', paddingBottom: 'calc(8 * var(--u))' }}>
              {otherCount === 0 && <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--color-muted-2)' }}>{tokens ? 'No other tokens yet' : 'Loading...'}</div>}
              {others.map(t => (
                <AssetRow key={t.symbol} name={t.symbol} amount={fmtTokenAmount(t.amount, t.symbol)}
                  icon={<img src={`/tokens/${t.symbol.toLowerCase()}.png`} alt="" style={TOKEN_ICON} />} />
              ))}
              {unverified.length > 0 && <div style={{ fontSize: 'var(--fs-small)', color: 'var(--color-warning-text)' }}>Unverified tokens</div>}
              {unverified.map(t => (
                <AssetRow key={t.address} title={t.address} name={t.symbol.slice(0, 16)} amount={t.amount.toLocaleString('en-US', { maximumFractionDigits: 4 })}
                  icon={<span className="token-icon" style={{ ...TOKEN_ICON, background: 'var(--color-muted-2)' }}>?</span>} />
              ))}
            </div>
          )}
        </div>

        {/* ROWS 6-9 */}
        <div style={{
          position: 'absolute', left: 'var(--m)', width: 'var(--cw)', top: '50.95dvh', height: '38.86dvh',
          display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
        }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', columnGap: 'calc(8 * var(--u))', rowGap: 'calc(16 * var(--u))', gridAutoRows: 'calc(76 * var(--u))' }}>
            {shortcuts.map(id => SHORTCUTS.find(s => s.id === id)).map(s => tile(s, () => (s.popup ? setFunds(s.popup) : navigate(s.screen))))}
            {tile({ label: 'Edit', icon: 'pencil', color: 'var(--color-muted-2)' }, () => setEditing(true), { gridColumn: 4, gridRow: 2, color: 'var(--color-muted-2)' })}
          </div>
          {[['Send', 'up', 'btn-primary', () => setSending(true)], ['Receive', 'down', 'btn-secondary', () => navigate('Receive')]].map(([label, icon, cls, onClick]) => (
            <button key={label} className={`btn ${cls}`} onClick={onClick} style={{ width: '100%', height: 'calc(64 * var(--u))', flexShrink: 0, gap: 'calc(8 * var(--u))' }}>
              <Icon name={icon} size="var(--ib-content-1)" />
              {label}
            </button>
          ))}
        </div>

        <NavBar active="Home" />
      </div>

      {sending && (
        <div className="popup-overlay" onClick={() => setSending(false)}>
          <div role="dialog" aria-label="Send to" onClick={e => e.stopPropagation()} style={{
            position: 'absolute', left: 0, right: 0, bottom: 0, background: 'var(--color-white)', borderRadius: '16px 16px 0 0',
            padding: 'calc(16 * var(--u)) var(--m) calc(32 * var(--u))',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 'calc(8 * var(--u))' }}>
              <span className="popup-title">Send to</span>
              <button onClick={() => setSending(false)} aria-label="Close" style={{ ...PLAIN_BTN, width: 'calc(44 * var(--u))', height: 'calc(44 * var(--u))', display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
                <Icon name="x" size="calc(24 * var(--u))" />
              </button>
            </div>
            <div style={{ display: 'flex', gap: 'calc(16 * var(--u))' }}>
              {[['Paste address', 'copy', 'PasteAddress'], ['Scan QR', 'scan', 'QRScanner']].map(([label, icon, screen]) => (
                <button key={screen} onClick={() => navigate(screen)} style={{
                  ...PLAIN_BTN, ...CARD, flex: '1 1 0', height: 'calc(136 * var(--u))',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 'calc(16 * var(--u))',
                  fontSize: 'var(--fs-content-1)', fontWeight: 'var(--fw-semibold)',
                }}>
                  <Icon name={icon} size="calc(40 * var(--u))" />
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {editing && <EditShortcuts ids={shortcuts} onClose={() => setEditing(false)} onSave={ids => { saveShortcuts(ids); setShortcuts(ids); setEditing(false) }} />}
      {funds && <FundsPopup mode={funds} back="Home" onClose={() => setFunds(null)} />}
    </div>
  )
}
