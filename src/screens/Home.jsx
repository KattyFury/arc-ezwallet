import { useState, useEffect, useRef } from 'react'
import { QRCodeSVG, QRCodeCanvas } from 'qrcode.react'
import { saveImageToPhotos, brandedQrCanvas } from '../saveImage'
import NavBar from '../components/NavBar'
import Icon from '../components/Icon'
import NotifArea, { NOTIF_FS } from '../components/NotifArea'
import { useNav } from '../nav'
import { fmtTokenAmount, shortenAddr, GAS_RESERVE_USDC } from '../data'
import { getTokenBalances, cachedBalances, getUnverifiedTokens } from '../chain'
import { ensureWalletAddress } from '../circle'
import { buildQR } from '../qr'
import { NETWORK_NOTE } from '../clientNet'
import { useFitFontSize } from '../useFitFontSize'
import { GRADIENT } from '../brandBg'

// HOME (layout B, owner 2026-12-27) - replaces the separate Send and Receive screens. Top to bottom: USDC + EURC
// balances (tap = the other assets), notifications, the wallet QR, four actions, NavBar. One flex column: the QR card
// takes whatever height is left, so everything fits one screen on any phone.
const MAIN = ['USDC', 'EURC']
const CARD = { background: 'var(--color-card)', borderRadius: 16, flexShrink: 0 }
const TOKEN_ICON = { width: 'calc(24 * var(--u))', height: 'calc(24 * var(--u))', borderRadius: '50%', flexShrink: 0 }
const PLAIN_BTN = { background: 'none', border: 'none', padding: 0, fontFamily: 'inherit', color: 'var(--color-content)', cursor: 'pointer', WebkitTapHighlightColor: 'transparent' }

function MainBalance({ symbol, amount }) {
  const text = amount == null ? '…' : fmtTokenAmount(amount, symbol).replace(/^\d+/, n => n.replace(/\B(?=(\d{3})+$)/g, ','))   // commas in the whole part only
  const [ref, fitSize, fitLine] = useFitFontSize(text, { max: 28, min: 14, weight: 600 })
  return (
    <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
      <span ref={ref} style={{ width: '100%', height: 'var(--lh-title)', display: 'flex', alignItems: 'center', fontSize: fitSize, lineHeight: fitLine, fontWeight: 'var(--fw-semibold)', whiteSpace: 'nowrap' }}>{text}</span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 'calc(8 * var(--u))', fontSize: 'var(--fs-caption)', color: 'var(--color-muted-2)' }}>
        <img src={`/tokens/${symbol.toLowerCase()}.png`} alt="" style={{ ...TOKEN_ICON, width: 'calc(20 * var(--u))', height: 'calc(20 * var(--u))' }} />
        {symbol}
      </span>
    </span>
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

export default function Home() {
  const { navigate } = useNav()
  const [walletAddr, setWalletAddr] = useState(localStorage.getItem('ez_wallet_addr') || '')
  const [tokens, setTokens] = useState(() => cachedBalances(walletAddr))   // null = NOT KNOWN YET → '…', never a made-up 0
  const [unverified, setUnverified] = useState([])   // tokens this app does not list: view only, names are untrusted
  const [showAssets, setShowAssets] = useState(false)
  const [sending, setSending] = useState(false)      // the "Send to" sheet
  const [copied, setCopied] = useState(false)
  const qrRef = useRef(null)

  // Read again 5s after the previous read ENDS (never two at once, so an old answer cannot replace a newer one): the QR
  // is on this screen, so money can arrive any moment. A failed read keeps the last known balances.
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

  const amountOf = symbol => (tokens ? tokens.find(t => t.symbol === symbol)?.amount ?? 0 : null)
  const others = (tokens || []).filter(t => !MAIN.includes(t.symbol) && t.amount > 0)
  const lowUsdc = tokens && amountOf('USDC') < GAS_RESERVE_USDC

  async function copyAddr() {
    if (!walletAddr) return
    await navigator.clipboard.writeText(walletAddr)
    setCopied(true); setTimeout(() => setCopied(false), 1500)
  }

  // Share = the QR image PLUS the address as text (owner 2026-08-13: "2 things, not 1"). Do not drop the text.
  async function share() {
    const canvas = qrRef.current?.querySelector('canvas')
    if (!canvas || !navigator.canShare) return copyAddr()
    saveImageToPhotos(await brandedQrCanvas(canvas, { name: shortenAddr(walletAddr) }), 'ezwallet-qr.png', walletAddr)
  }

  const ACTIONS = [
    { label: 'Contacts', icon: 'human', onClick: () => navigate('Contacts') },
    { label: 'Send', icon: 'up', main: true, onClick: () => setSending(true) },
    { label: 'Receive', icon: 'down', main: true, onClick: () => navigate('CreateQR') },
    { label: 'Saved QR', icon: 'download', onClick: () => navigate('SavedQRList') },
  ]

  return (
    <div className="screen" style={{ background: GRADIENT }}>
      <div style={{
        position: 'absolute', left: 'var(--m)', width: 'var(--cw)', top: 0, height: '91.71dvh', padding: 'calc(24 * var(--u)) 0 calc(16 * var(--u))',
        display: 'flex', flexDirection: 'column', gap: 'calc(16 * var(--u))',
      }}>
        {/* BALANCES */}
        <div style={{ position: 'relative', flexShrink: 0, zIndex: showAssets ? 20 : 'auto' }}>
          {showAssets && <div onClick={() => setShowAssets(false)} style={{ position: 'fixed', inset: 0 }} />}
          <button onClick={() => setShowAssets(v => !v)} aria-expanded={showAssets} aria-label="Show other assets" style={{
            ...PLAIN_BTN, ...CARD, position: 'relative', width: '100%', textAlign: 'left', padding: 'calc(8 * var(--u)) calc(16 * var(--u))',
            display: 'flex', alignItems: 'center', gap: 'calc(16 * var(--u))',
          }}>
            <MainBalance symbol="USDC" amount={amountOf('USDC')} />
            <span style={{ width: 1, alignSelf: 'stretch', background: 'var(--color-line)' }} />
            <MainBalance symbol="EURC" amount={amountOf('EURC')} />
            <Icon name="down2" size="calc(24 * var(--u))" style={{ transform: showAssets ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
          </button>
          {showAssets && (
            <div className="scroll-hidden" style={{
              position: 'absolute', left: 0, right: 0, top: 'calc(100% + 8 * var(--u))', maxHeight: '50dvh',
              background: 'var(--color-white)', borderRadius: 16, boxShadow: 'var(--shadow-y2)', padding: 'calc(16 * var(--u))',
            }}>
              <div style={{ fontSize: 'var(--fs-small)', color: 'var(--color-muted-2)' }}>
                {!tokens ? 'Loading...' : others.length || unverified.length ? 'Other assets' : 'No other assets yet'}
              </div>
              {others.map(t => (
                <AssetRow key={t.symbol} name={t.symbol} amount={fmtTokenAmount(t.amount, t.symbol)}
                  icon={<img src={`/tokens/${t.symbol.toLowerCase()}.png`} alt="" style={TOKEN_ICON} />} />
              ))}
              {unverified.length > 0 && (
                <div style={{ marginTop: 'calc(8 * var(--u))', fontSize: 'var(--fs-small)', color: 'var(--color-warning-text)' }}>Unverified tokens</div>
              )}
              {unverified.map(t => (
                <AssetRow key={t.address} title={t.address} name={t.symbol.slice(0, 16)} amount={t.amount.toLocaleString('en-US', { maximumFractionDigits: 4 })}
                  icon={<span className="token-icon" style={{ ...TOKEN_ICON, background: 'var(--color-muted-2)' }}>?</span>} />
              ))}
            </div>
          )}
        </div>

        {/* NOTIFICATIONS */}
        <div style={{ ...CARD, height: 'calc(128 * var(--u))', padding: 'calc(8 * var(--u)) calc(16 * var(--u))', display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-small)', color: 'var(--color-muted-2)' }}>
            <span>Notifications</span>
            <button onClick={() => navigate('TxHistory')} style={{ ...PLAIN_BTN, fontSize: 'var(--fs-small)', color: 'inherit', padding: 'calc(8 * var(--u)) 0 calc(8 * var(--u)) calc(24 * var(--u))', margin: 'calc(-8 * var(--u)) 0' }}>See all</button>
          </div>
          {/* 5s: the wallet QR is always on this screen, so someone may be standing there waiting for the money. */}
          <NotifArea pollMs={5000} empty="No notifications yet"
            warning={lowUsdc ? (
              <div style={{ background: 'var(--color-white)', borderRadius: 16, padding: 'calc(8 * var(--u)) calc(16 * var(--u))', fontSize: NOTIF_FS, color: 'var(--color-warning-text)' }}>
                Out of USDC for transaction fees
              </div>
            ) : null} />
        </div>

        {/* WALLET QR - the SVG keeps itself square and centred inside whatever box is left. */}
        <div style={{ ...CARD, flex: '1 1 0', minHeight: 0, padding: 'calc(16 * var(--u))', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div style={{ flex: '1 1 0', minHeight: 0, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {walletAddr
              ? <QRCodeSVG value={buildQR(walletAddr)} level="M" marginSize={2} title="Your wallet address" style={{ width: '100%', height: '100%' }} />
              : <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--color-muted-2)' }}>Loading...</span>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'calc(8 * var(--u))' }}>
            <button onClick={copyAddr} aria-label="Copy wallet address" style={{ ...PLAIN_BTN, height: 'calc(44 * var(--u))', display: 'flex', alignItems: 'center', gap: 'calc(8 * var(--u))', fontSize: 'var(--fs-content-2)', fontWeight: 'var(--fw-semibold)' }}>
              {copied ? 'Address copied' : walletAddr ? shortenAddr(walletAddr) : '…'}
              <Icon name={copied ? 'check' : 'copy'} size="calc(20 * var(--u))" color={copied ? 'var(--color-primary)' : undefined} />
            </button>
            <button onClick={share} aria-label="Share wallet QR" style={{ ...PLAIN_BTN, width: 'calc(44 * var(--u))', height: 'calc(44 * var(--u))', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="share" size="calc(20 * var(--u))" />
            </button>
          </div>
          <div style={{ fontSize: 'var(--fs-small)', color: 'var(--color-error)' }}>{NETWORK_NOTE}</div>
        </div>

        {/* ACTIONS */}
        <div style={{ display: 'flex', gap: 'calc(8 * var(--u))', flexShrink: 0 }}>
          {ACTIONS.map(a => (
            <button key={a.label} onClick={a.onClick} style={{
              ...PLAIN_BTN, flex: '1 1 0', minWidth: 0, height: 'calc(72 * var(--u))', borderRadius: 16, boxShadow: 'var(--shadow-y2)',
              background: a.main ? 'var(--btn-grad-brand)' : 'var(--btn-grad-white)', color: a.main ? 'var(--color-white)' : 'var(--color-black)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 'var(--it-gap)',
              fontSize: 'var(--fs-caption)', fontWeight: 'var(--fw-semibold)', whiteSpace: 'nowrap',
            }}>
              <Icon name={a.icon} size="var(--it)" />
              {a.label}
            </button>
          ))}
        </div>
      </div>

      <NavBar active="Home" />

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

      {/* Off-screen raster QR for Share (display:none would stop it painting). */}
      <div ref={qrRef} style={{ position: 'absolute', left: -9999, top: -9999 }} aria-hidden="true">
        {walletAddr && <QRCodeCanvas value={buildQR(walletAddr)} size={512} level="M" />}
      </div>
    </div>
  )
}
