import { useState } from 'react'
import type { ReactNode } from 'react'
import { DEFAULT_SCHOOL_COLOR, schoolColorStyle } from './schoolColor'
import './shells.css'

export type ShellRole = 'Admin' | 'Teacher' | 'Student' | 'Principal'

type Props = {
  role: ShellRole
  centre: string
  userName: string
  detail?: string
  items: string[]
  tab: string
  onTab: (item: string) => void
  onLogout: () => void
  menuOpen: boolean
  onMenu: (open: boolean) => void
  examMode?: boolean
  brandColor?: string
  product?: 'cbt' | 'sms'
  children: ReactNode
}

const ICONS: Record<string, string> = {
  Overview: 'M3 11l9-7 9 7 M5 10v10h14V10 M10 20v-6h4v6',
  Dashboard: 'M3 3h8v8H3z M13 3h8v5h-8z M13 10h8v11h-8z M3 13h8v8H3z',
  Accounts: 'M16 20v-1a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v1 M10 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M20 20v-1a3 3 0 0 0-2-2.8 M16 5.2a3 3 0 0 1 0 5.6',
  'Student Database': 'M4 4h16v16H4z M8 8h8 M8 12h8 M8 16h5',
  Attendance: 'M8 3v3 M16 3v3 M4 8h16 M5 5h14v16H5z M9 13l2 2 4-4',
  Scores: 'M4 20V10 M10 20V4 M16 20V8 M22 20H2',
  Reports: 'M6 3h9l4 4v14H6z M14 3v5h5 M9 13h6 M9 17h6',
  Setup: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-1.6 2.8-.2-.1a1.7 1.7 0 0 0-1.8.2l-.2.1h-3.2l-.1-.2a1.7 1.7 0 0 0-1.6-1l-.2.1-1.6-2.8.1-.2a1.7 1.7 0 0 0-.3-1.8L9 14V10l.2-.1a1.7 1.7 0 0 0 .3-1.8l-.1-.2L11 5l.2.1a1.7 1.7 0 0 0 1.8-.3L13 4h3l.2.2a1.7 1.7 0 0 0 1.8.3l.2-.1 1.6 2.8-.1.2a1.7 1.7 0 0 0 .3 1.8l.2.1v4z',
  Schedule: 'M4 6h16v14H4z M4 10h16 M8 3v4 M16 3v4',
  'My exams': 'M6 3h9l4 4v14H6z M14 3v5h5 M9 13h6 M9 17h6',
  Questions: 'M12 3a6 6 0 0 0-3.5 10.9V16h7v-2.1A6 6 0 0 0 12 3z M9.5 19h5 M10.5 21.5h3',
  Approvals: 'M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6l8-3z M9 12l2.2 2.2L15.5 10',
  Archived: 'M3 7h18v14H3z M3 7l2-4h14l2 4 M9 12h6',
  Results: 'M4 20V10 M10 20V4 M16 20v-7 M22 20H2',
  Billing: 'M3 6h18v12H3z M3 10h18 M7 15h3',
  Profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21a8 8 0 0 1 16 0',
  Appearance: 'M12 3v2 M12 19v2 M3 12h2 M19 12h2 M5.64 5.64l1.42 1.42 M16.94 16.94l1.42 1.42 M18.36 5.64l-1.42 1.42 M7.06 16.94l-1.42 1.42 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  logout: 'M9 4H5v16h4 M16 8l4 4-4 4 M20 12H9',
  menu: 'M4 7h16 M4 12h16 M4 17h16'
}

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name] || ICONS.Overview} /></svg>
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?'

const SIDE_NOTE: Record<ShellRole, string> = {
  Admin: 'Administrator console',
  Teacher: 'Teacher workspace',
  Student: 'Student portal',
  Principal: 'Principal dashboard'
}

// One shell per role. The pages inside it (children) are the same working screens as before.
export default function DashboardShell({ role, centre, userName, detail, items, tab, onTab, onLogout, menuOpen, onMenu, examMode = false, brandColor = DEFAULT_SCHOOL_COLOR, product = 'cbt', children }: Props) {
  const [accountsExpanded, setAccountsExpanded] = useState(tab === 'Teachers' || tab === 'Students')
  const schoolTheme = { ...schoolColorStyle(brandColor) }
  const portalName = product === 'sms' ? 'School Management System' : SIDE_NOTE[role]

  if (role === 'Student') {
    return (
      <div className={`ds ds-student ds-school-themed ${examMode ? 'exam-mode' : ''}`} style={schoolTheme}>
        <header className="ds-sbar">
          <div className="ds-sbar-in">
            <div className="ds-brand"><img src="/logo.svg" alt="" /><div><strong>TIMPRIEST EDU</strong><small>{centre}</small></div></div>
            <nav className="ds-pills" aria-label="Student pages">
              {items.map((item) => <button key={item} className={tab === item ? 'active' : ''} aria-current={tab === item ? 'page' : undefined} onClick={() => onTab(item)}><Icon name={item} size={18} />{item}</button>)}
            </nav>
            <div className="ds-sbar-right">
              <div className="ds-who"><span className="ds-avatar">{initials(userName)}</span><div><strong>{userName}</strong>{detail && <small>{detail}</small>}</div></div>
              <button className="ds-out" onClick={onLogout}><Icon name="logout" size={18} /><span>Log out</span></button>
            </div>
          </div>
        </header>
        <main className="ds-smain">{children}</main>
      </div>
    )
  }

  return (
    <div className={`ds ds-${role.toLowerCase()} ds-school-themed ${menuOpen ? 'open' : ''}`} style={schoolTheme}>
      <aside className="ds-side">
        <div className="ds-brand"><img src="/logo.svg" alt="" /><div><strong>TIMPRIEST EDU</strong><small>{portalName}</small></div></div>
        <div className="ds-centre"><span className="ds-dot" /><div><strong>{centre}</strong><small>{product === 'sms' ? 'School workspace' : `${role} portal`}</small></div></div>
        <nav className="ds-nav" aria-label={`${role} pages`}>
          {items.map((item) => {
            const isAccountChild = role === 'Admin' && (item === 'Teachers' || item === 'Students')
            if (role === 'Admin' && item === 'Accounts') {
              const expanded = accountsExpanded || tab === 'Teachers' || tab === 'Students'
              return (
                <div className="ds-nav-group" key="Accounts">
                  <button
                    className={`ds-nav-parent${tab === 'Accounts' || tab === 'Teachers' || tab === 'Students' ? ' active' : ''}`}
                    aria-expanded={expanded}
                    aria-controls="admin-account-submenu"
                    onClick={() => {
                      if (expanded && (tab === 'Teachers' || tab === 'Students')) onTab('Accounts')
                      setAccountsExpanded(!expanded)
                    }}
                  >
                    <Icon name="Accounts" />
                    <span>Accounts</span>
                    <span className={`ds-nav-chevron${expanded ? ' expanded' : ''}`} aria-hidden="true">⌄</span>
                  </button>
                  {expanded && (
                    <div className="ds-nav-submenu" id="admin-account-submenu">
                      {(['Teachers', 'Students'] as const).map((child) => (
                        <button key={child} className={`ds-nav-account-child${tab === child ? ' active' : ''}`} aria-current={tab === child ? 'page' : undefined} onClick={() => { onTab(child); onMenu(false) }}>
                          {child}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )
            }
            if (role === 'Admin' && (item === 'Accounts' || isAccountChild)) return null
            return <button key={item} className={`${tab === item ? 'active' : ''}${isAccountChild ? ' ds-nav-account-child' : ''}`} aria-current={tab === item ? 'page' : undefined} onClick={() => { onTab(item); onMenu(false) }}>
              {!isAccountChild && <Icon name={item} />}
              <span>{item}</span>
            </button>
          })}
        </nav>
        <div className="ds-side-foot">
          <button className="ds-logout" onClick={onLogout}><Icon name="logout" />Log out</button>
          <div className="ds-user"><span className="ds-avatar">{initials(userName)}</span><div><strong>{userName}</strong><small>{role}</small></div></div>
        </div>
      </aside>
      {menuOpen && <div className="ds-backdrop" onClick={() => onMenu(false)} />}
      <div className="ds-main">
        <header className="ds-top">
          <button className="ds-burger" type="button" aria-label="Open or close the menu" onClick={() => onMenu(!menuOpen)}><Icon name="menu" size={22} /></button>
          <div className="ds-crumb"><strong>{tab}</strong><span>{product === 'sms' ? 'School Management' : role === 'Admin' ? 'Administrator' : 'Teacher'}</span></div>
          <div className="ds-top-right">
            <span className="ds-portal-label"><span className="ds-portal-mark" />{product === 'sms' ? 'School Management' : `${role} portal`}</span>
            <div className="ds-top-user"><span className="ds-avatar small">{initials(userName)}</span><div><strong>{userName}</strong><small>{role}</small></div></div>
          </div>
        </header>
        <main className="ds-content">{children}</main>
      </div>
    </div>
  )
}
