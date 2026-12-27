// THE WHITE SHEET every screen except Home sits on: it covers the screen's gradient completely. The tab that reached
// under the active NavBar item went away with the white NavBar (layout B, owner 2026-12-27).
// It is absolutely positioned, so everything drawn above it needs a position too.
export default function ScreenSheet() {
  return <div aria-hidden="true" style={{ position: 'absolute', inset: 0, background: 'var(--color-white)', pointerEvents: 'none' }} />
}
