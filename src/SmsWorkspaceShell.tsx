import type { ReactNode } from 'react'
import { DEFAULT_SCHOOL_COLOR, schoolColorStyle } from './schoolColor'
import './shells.css'
import './sms-interface.css'

type Role = 'Admin' | 'Teacher' | 'Principal' | 'Student'

const pageDescriptions: Record<string, string> = {
  Dashboard: 'A clear view of school activity, learning progress, and what needs attention.',
  Students: 'Keep learner records accurate and connected to their classes.',
  Attendance: 'Record who is present and keep a dependable daily register.',
  Scores: 'Enter, review, and submit subject results for the selected term.',
  Reports: 'Review student performance and prepare school report cards.',
  Setup: 'Set up the academic year, classes, subjects, and grading rules.'
}

const pageGroups: Record<string, string> = {
  Dashboard: 'Overview',
  Students: 'School records',
  Attendance: 'School records',
  Scores: 'Teaching',
  Reports: 'Teaching',
  Setup: 'School records'
}

const pageGlyphs: Record<string, string> = {
  Dashboard: '▦',
  Students: '◉',
  Attendance: '✓',
  Scores: '∑',
  Reports: '▤',
  Setup: '⚙'
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?'

export default function SmsWorkspaceShell({ role, centre, userName, items, tab, onTab, onLogout, menuOpen, onMenu, brandColor, children }: {
  role: Role
  centre: string
  userName: string
  items: string[]
  tab: string
  onTab: (item: string) => void
  onLogout: () => void
  menuOpen: boolean
  onMenu: (open: boolean) => void
  brandColor?: string
  children: ReactNode
}) {
  const schoolTheme = schoolColorStyle(brandColor || DEFAULT_SCHOOL_COLOR)
  const groups = [...new Set(items.map((item) => pageGroups[item] || 'Workspace'))]
  const navigation = <nav className="sms-nav" aria-label="School workspace">
    {groups.map((group) => <div className="sms-nav-group" key={group}>
      <span className="sms-nav-label">{group}</span>
      {items.filter((item) => (pageGroups[item] || 'Workspace') === group).map((item) =>
        <button key={item} type="button" className={`sms-nav-item${item === tab ? ' is-active' : ''}`}
          aria-current={item === tab ? 'page' : undefined}
          onClick={() => { onTab(item); onMenu(false) }}>
          <span className="sms-nav-glyph" aria-hidden="true">{pageGlyphs[item] || '•'}</span><span>{item}</span>
        </button>)}
    </div>)}
    <button className="sms-nav-logout" type="button" onClick={onLogout}><span aria-hidden="true">↗</span> Sign out</button>
  </nav>

  return <div className={`sms-shell${menuOpen ? ' menu-open' : ''}`} style={schoolTheme}>
    <header className="sms-masthead">
      <button className="sms-menu-toggle" type="button" aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
        aria-expanded={menuOpen} onClick={() => onMenu(!menuOpen)}><span /><span /></button>
      <a className="sms-wordmark" href="/sms" aria-label="TIMPRIEST EDU School Management">
        <img src="/logo.svg" alt="" /><span><strong>TIMPRIEST EDU</strong><small>School office</small></span>
      </a>
      <div className="sms-campus"><span className="sms-campus-indicator" /><span><small>ACTIVE CAMPUS</small><strong>{centre}</strong></span></div>
      <div className="sms-masthead-user">
        <span className="sms-user-monogram">{initials(userName)}</span>
        <span className="sms-user-copy"><small>{role} account</small><strong>{userName}</strong></span>
        <button type="button" onClick={onLogout}>Sign out <span aria-hidden="true">↗</span></button>
      </div>
    </header>

    {menuOpen && <button className="sms-nav-scrim" type="button" aria-label="Close navigation" onClick={() => onMenu(false)} />}
    <div className="sms-workspace-frame">
      <aside className="sms-navigation">{navigation}</aside>
      <main className="sms-main">
        {pageDescriptions[tab] && tab !== 'Dashboard' && <header className="sms-page-intro">
          <div><p>{role} workspace <span>/</span> {tab}</p><h1>{tab}</h1><small>{pageDescriptions[tab]}</small></div>
          <div className="sms-date-stamp"><span>ACADEMIC OFFICE</span><strong>School operations</strong></div>
        </header>}
        {children}
        <footer className="sms-footer"><span>TIMPRIEST EDU</span><span>School Management System</span><span>School data stays in your workspace</span></footer>
      </main>
    </div>
  </div>
}
