import { useEffect, useState } from 'react'

type Theme = 'auto' | 'light' | 'dark'
const THEME_STORAGE_KEY = 'theme'
const THEME_LABELS: Record<Theme, string> = { auto: '◐ Auto', light: '☀ Light', dark: '☾ Dark' }
const NEXT_THEME: Record<Theme, Theme> = { auto: 'light', light: 'dark', dark: 'auto' }
const systemDark = window.matchMedia('(prefers-color-scheme: dark)')
const applyTheme = (theme: Theme) => {
  document.documentElement.dataset.theme = theme === 'auto' ? (systemDark.matches ? 'dark' : 'light') : theme
}
const storedTheme = () => (localStorage.getItem(THEME_STORAGE_KEY) as Theme | null) ?? 'auto'
applyTheme(storedTheme()) // before first paint, so light mode never flashes dark

export function ThemeButton() {
  const [theme, setTheme] = useState(storedTheme)

  useEffect(() => {
    localStorage.setItem(THEME_STORAGE_KEY, theme)
    const update = () => applyTheme(theme)
    update()
    systemDark.addEventListener('change', update)
    return () => systemDark.removeEventListener('change', update)
  }, [theme])

  return (
    <button
      type="button"
      className="ghost"
      onClick={() => setTheme(NEXT_THEME[theme])}
      title="Appearance: Auto follows macOS"
      aria-label={`Appearance: ${theme}`}
    >
      {THEME_LABELS[theme]}
    </button>
  )
}
