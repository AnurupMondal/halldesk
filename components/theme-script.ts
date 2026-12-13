// Runs in <head> before the page paints, so a dark page never flashes white. It follows the device
// while the choice is "System", re-applies when another tab changes the choice, and keeps the mobile
// browser bar in step. window.__setTheme(choice) is what the toggle calls; it works even when storage
// is blocked (the choice then lasts until the page is closed).
export const themeScript = `(() => {
  const m = matchMedia('(prefers-color-scheme: dark)')
  let memory = null
  const read = () => { try { return localStorage.getItem('theme') } catch { return memory } }
  const apply = () => {
    const t = read(), dark = t === 'dark' || (t !== 'light' && m.matches)
    document.documentElement.classList.toggle('dark', dark)
    document.querySelectorAll('meta[name="theme-color"]').forEach((e) => { e.content = dark ? '#0e0e14' : '#fbfbfd'; e.removeAttribute('media') })
    dispatchEvent(new Event('themechange'))
  }
  window.__applyTheme = apply
  window.__readTheme = () => read() ?? 'system'
  window.__setTheme = (c) => {
    memory = c === 'system' ? null : c
    try { if (c === 'system') localStorage.removeItem('theme'); else localStorage.setItem('theme', c) } catch {}
    apply()
  }
  apply()
  m.addEventListener ? m.addEventListener('change', apply) : m.addListener(apply)
  addEventListener('storage', (e) => { if (e.key === 'theme' || e.key === null) apply() })
})()`
