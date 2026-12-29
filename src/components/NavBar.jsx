import { useNav } from '../nav'
import Icon from '../components/Icon'

// THE NAVBAR (tabs: owner 2026-12-29): a white bar filling row 10 (774-844 of 844), four equal icon + label tabs.
const TABS = [
  { id: 'Home',       label: 'Home',     icon: 'home' },
  { id: 'Contacts',   label: 'Contacts', icon: 'contacts' },
  { id: 'TxHistory',  label: 'History',  icon: 'clock' },
  { id: 'MenuScreen', label: 'Account',  icon: 'human' },
]

export default function NavBar({ active }) {
  const { navigate } = useNav()
  return (
    <nav style={{ position: 'absolute', left: 0, right: 0, top: '91.71dvh', height: '8.29dvh', display: 'flex', background: 'var(--color-white)', borderTop: '1px solid var(--color-line)' }}>
      {TABS.map(tab => {
        const on = active === tab.id
        return (
          <button
            key={tab.id}
            onClick={() => navigate(tab.id)}
            aria-current={on ? 'page' : undefined}
            style={{
              flex: '1 1 0', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 0,
              background: 'none', border: 'none', padding: 0, cursor: 'pointer', WebkitTapHighlightColor: 'transparent',
              fontFamily: 'inherit', fontSize: 'var(--fs-small)',
              fontWeight: on ? 'var(--fw-semibold)' : 'var(--fw-normal)', color: on ? 'var(--color-black)' : 'var(--color-muted-2)',
            }}>
            <Icon name={tab.icon} size="calc(24 * var(--u))" />
            {tab.label}
          </button>
        )
      })}
    </nav>
  )
}
