import type { ReactNode } from 'react'
import type { Page } from '../shared/tracks'
import styles from './SideNav.module.css'

const SCREENS: { page: Page; name: string; title: string; hotkey: string; icon: ReactNode }[] = [
  {
    page: 'library',
    name: 'Library',
    title: 'Library',
    hotkey: '⌘1',
    icon: <path d="M3 2.5v11M6.5 2.5v11M9.5 3l3.5 10.2" />,
  },
  {
    page: 'sort',
    name: 'Sort',
    title: 'Sort',
    hotkey: '⌘2',
    icon: <path d="M2.5 3.5h11M2.5 8h7M2.5 12.5h4M12 7v6.5M9.8 11.3 12 13.5l2.2-2.2" />,
  },
  {
    page: 'duplicates',
    name: 'Duplicates',
    title: 'Duplicates',
    hotkey: '⌘3',
    icon: <path d="M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3" />,
  },
  {
    page: 'unrated',
    name: 'Unrated',
    title: 'Missing ratings',
    hotkey: '⌘4',
    icon: <path d="M8 2.2l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.4l-3.6 1.9.7-4L2.2 6.5l4-.6z" />,
  },
  {
    page: 'vinyls',
    name: 'Vinyls',
    title: 'Vinyls',
    hotkey: '⌘5',
    icon: (
      <>
        <circle cx="8" cy="8" r="5.5" />
        <circle cx="8" cy="8" r="1.5" />
      </>
    ),
  },
  {
    page: 'vinyl',
    name: 'Add vinyl',
    title: 'Add vinyl',
    hotkey: '⌘6',
    icon: (
      <>
        <circle cx="8" cy="8" r="5.5" />
        <path d="M8 5.5v5M5.5 8h5" />
      </>
    ),
  },
  {
    page: 'music',
    name: 'Get music',
    title: 'Get music',
    hotkey: '⌘7',
    icon: <path d="M8 2.5v7M5 6.5l3 3 3-3M2.5 9.5v4h11v-4" />,
  },
  {
    page: 'settings',
    name: 'Settings',
    title: 'Settings',
    hotkey: '⌘,',
    icon: (
      <>
        <path d="M2.5 5h5M11.5 5h2M2.5 11h2M8.5 11h5" />
        <circle cx="9.5" cy="5" r="2" />
        <circle cx="6.5" cy="11" r="2" />
      </>
    ),
  },
]

/** `badges` count what is left to do on a screen, e.g. 3 "to rate". */
type Props = { page: Page; goTo: (page: Page) => void; badges: Partial<Record<Page, { count: number; label: string }>> }

export function SideNav({ page, goTo, badges }: Props) {
  // Print stickers is opened from Vinyls and has no entry of its own.
  const current = page === 'stickers' ? 'vinyls' : page
  return (
    <nav className={styles.sideNav} aria-label="Screens">
      {SCREENS.map(({ page: target, name, title, hotkey, icon }) => {
        const badge = badges[target]
        return (
          <button
            key={target}
            type="button"
            className={current === target ? styles.active : undefined}
            aria-current={current === target ? 'page' : undefined}
            title={`${title} (${hotkey})`}
            onClick={() => goTo(target)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              {icon}
            </svg>
            <span>{name}</span>
            <kbd>{hotkey}</kbd>
            {badge && badge.count > 0 && <span className={styles.badge} aria-label={`${badge.count} ${badge.label}`}>{badge.count}</span>}
          </button>
        )
      })}
    </nav>
  )
}
