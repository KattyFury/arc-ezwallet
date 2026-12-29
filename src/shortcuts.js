// HOME SHORTCUTS (owner 2026-12-29): 7 features the user picks and orders; the 8th button is always Edit.
import { NET } from './clientNet'
import { isLabsHost } from './labs'
import { acct } from './store'

// screen = navigate there; popup = FundsPopup's mode, opened over Home. The first 7 are the default.
export const SHORTCUTS = [
  ...(NET.swap ? [{ id: 'swap', label: 'Swap', icon: 'swap', screen: 'Swap' }] : []),
  { id: 'scan', label: 'Scan QR', icon: 'scan', screen: 'QRScanner' },
  { id: 'paste', label: 'Paste', icon: 'paste', screen: 'PasteAddress' },
  { id: 'createQr', label: 'Create QR', icon: 'qr', screen: 'CreateQR' },
  { id: 'savedQr', label: 'Saved QR', icon: 'download', screen: 'SavedQRList' },
  { id: 'deposit', label: 'Deposit', icon: 'deposit', popup: 'deposit' },
  { id: 'withdraw', label: 'Withdraw', icon: 'withdraw', popup: 'withdraw' },
  { id: 'services', label: 'Services', icon: 'hub', screen: 'ServiceHub' },
  { id: 'security', label: 'Security', icon: 'shield', screen: 'Security' },
  ...(typeof window !== 'undefined' && isLabsHost(window.location.hostname) ? [{ id: 'lending', label: 'Lending', icon: 'lending', screen: 'Lending' }] : []),
]
export const MAX_SHORTCUTS = 7

const key = () => `ez_shortcuts_${acct()}`

// Ids in the user's order. Ids this build does not know (a feature switched off) are skipped.
export function loadShortcuts() {
  let ids = []
  try { ids = JSON.parse(localStorage.getItem(key()) || '[]') } catch { /* unreadable = default */ }
  ids = Array.isArray(ids) ? ids.filter(id => SHORTCUTS.some(s => s.id === id)).slice(0, MAX_SHORTCUTS) : []
  return ids.length ? ids : SHORTCUTS.slice(0, MAX_SHORTCUTS).map(s => s.id)
}
export function saveShortcuts(ids) { localStorage.setItem(key(), JSON.stringify(ids)) }
