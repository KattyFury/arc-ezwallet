import { useState, useEffect, useRef } from 'react'
import { QRCodeCanvas } from 'qrcode.react'
import { useNav } from '../nav'
import Icon from '../components/Icon'
import NotifBell from '../components/NotifBell'
import ScreenSheet from '../components/ScreenSheet'
import ExitBar from '../components/ExitBar'
import { saveImageToPhotos, brandedQrCanvas } from '../saveImage'
import { ensureWalletAddress } from '../circle'
import { shortenAddr } from '../data'
import { buildQR } from '../qr'
import { NETWORK_NOTE } from '../clientNet'
import { GRADIENT } from '../brandBg'

// RECEIVE (owner 2026-12-29): the plain wallet QR, moved off Home. "Set amount" goes on to CreateQR. The bell is here
// too: the QR is being held out to someone, so the money must be announced on this screen.
export default function Receive() {
  const { navigate } = useNav()
  const [walletAddr, setWalletAddr] = useState(localStorage.getItem('ez_wallet_addr') || '')
  const [copied, setCopied] = useState(false)
  const qrRef = useRef(null)

  useEffect(() => { if (!walletAddr) ensureWalletAddress().then(a => { if (a) setWalletAddr(a) }).catch(() => {}) }, [])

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

  const QR = 'calc(258 * var(--u))'
  return (
    <div className="screen" style={{ background: GRADIENT }}>
      <ScreenSheet />
      <div className="sheet-title">Receive</div>
      <NotifBell />

      <div style={{ position: 'absolute', left: 'var(--m)', width: 'var(--cw)', top: '11.81dvh', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'calc(16 * var(--u))' }}>
        <div ref={qrRef} style={{ width: QR, height: QR, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {walletAddr
            ? <QRCodeCanvas value={buildQR(walletAddr)} size={512} level="M" title="Your wallet address" style={{ width: QR, height: QR }} />
            : <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--color-muted-2)' }}>Loading...</span>}
        </div>
        <div style={{ fontSize: 'var(--fs-caption)', fontWeight: 'var(--fw-semibold)', textAlign: 'center', color: 'var(--color-error)' }}>{NETWORK_NOTE}</div>
        <button onClick={copyAddr} aria-label="Copy wallet address" style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 'calc(16 * var(--u))', padding: 'calc(16 * var(--u))', boxSizing: 'border-box',
          background: 'var(--color-card)', border: 'none', borderRadius: 16, fontFamily: 'inherit', color: 'var(--color-content)', textAlign: 'left', cursor: 'pointer',
        }}>
          <span style={{ flex: 1, minWidth: 0, fontSize: 'var(--fs-content-2)', overflowWrap: 'anywhere' }}>{copied ? 'Address copied' : walletAddr || '…'}</span>
          <Icon name={copied ? 'check' : 'copy'} size="calc(24 * var(--u))" color={copied ? 'var(--color-primary)' : 'var(--color-brand)'} />
        </button>
        <button className="btn btn-secondary" onClick={() => navigate('CreateQR')} style={{ width: '100%', height: 'var(--btn-h)' }}>Set amount</button>
      </div>

      <div className="row10-dual">
        <button className="btn btn-secondary" onClick={() => navigate('Home')}>Back</button>
        <button className="btn btn-primary" onClick={share} style={{ gap: 'calc(8 * var(--u))' }}>
          <Icon name="share" size="var(--ib-content-1)" />
          Share
        </button>
      </div>
      <ExitBar onClick={() => navigate('Home')} />
    </div>
  )
}
