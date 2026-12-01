import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { API_BASE } from './apiBase'

type Role = 'Admin' | 'Teacher' | 'Principal'
type ClassOption = { className: string; section: string }
type TermOption = { id: string; name: string; current: boolean }
type SessionOption = { id: string; name: string; current: boolean; terms: TermOption[] }
type SubjectProgress = { subject: string; status: string; teachers: { teacherId?: string; teacherName?: string }[] }
type ClassProgress = { className: string; section: string; notStarted: number; inProgress: number; submitted: number; subjects: SubjectProgress[] }
type TopStudent = { name: string; admissionNumber: string; average: number; position: number | null }
type DashboardData = {
  role: Role
  sessions: SessionOption[]
  classes: ClassOption[]
  selectedSession: { id: string; name: string } | null
  selectedTerm: { id: string; name: string } | null
  selectedClass: ClassOption | null
  summary: null | {
    totalStudents: number; activeStudents: number; teachers: number; creditBalance: number
    studentsPerClass: (ClassOption & { totalStudents: number; activeStudents: number })[]
  }
  setupChecklist: { key: string; label: string; done: boolean }[]
  resultProgress: ClassProgress[]
  teachersOwing: { className: string; section: string; subject: string; status: string; teacher: string }[]
  performance: {
    available: boolean; overallAverage: number | null; passRate: number | null; studentsScored: number
    gradeDistribution: { grade: string; count: number }[]
    classComparison: (ClassOption & { average: number | null; studentsScored: number; topStudents: TopStudent[] })[]
    subjectPerformance: { subject: string; average: number; highest: number; lowest: number; studentsScored: number }[]
    bestSubject: { subject: string; average: number } | null
    weakestSubject: { subject: string; average: number } | null
  }
  classTeacher: null | {
    className: string; section: string
    students: { id: string; surname: string; firstName: string; otherNames: string; admissionNumber: string; status: string }[]
    studentCount: number; hasMoreStudents: boolean; progress: ClassProgress | null
    missingScores: { name: string; subjects: string[] }[]; hasMoreMissingScores: boolean
    average: number | null; topStudents: TopStudent[]; bottomStudents: TopStudent[]
    attendance: { entries: number; days: number; lastDate: string }
    commentsDone: number; ratingsDone: number; reportCardPreviewAvailable: boolean; canGenerateReportCards: boolean
  }
  subjectTeacher: null | { assignments: {
    className: string; section: string; subject: string; status: string
    stats: { average: number; highest: number; lowest: number; studentsScored: number } | null
    gradeDistribution: { grade: string; count: number }[]
  }[] }
  activity: { createdAt: string; actor: string; message: string }[]
  principalAccounts: { id: string; name: string; username: string }[]
}

type Action = 'addStudent' | 'importStudents' | 'scores' | 'reports' | 'credits' | 'setup'

const escapeXml = (value: unknown) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;')

function exportWorkbook(data: DashboardData) {
  const row = (cells: unknown[]) => `<Row>${cells.map((cell) =>
    `<Cell><Data ss:Type="String">${escapeXml(cell)}</Data></Cell>`).join('')}</Row>`
  const sheet = (name: string, rows: unknown[][]) =>
    `<Worksheet ss:Name="${escapeXml(name)}"><Table>${rows.map(row).join('')}</Table></Worksheet>`
  const performance = [
    ['Class', 'Section', 'Average', 'Students scored'],
    ...data.performance.classComparison.map((item) => [item.className, item.section, item.average ?? '', item.studentsScored])
  ]
  const progress = [
    ['Class', 'Section', 'Not started', 'In progress', 'Submitted', 'Total subjects'],
    ...data.resultProgress.map((item) => [
      item.className, item.section, item.notStarted, item.inProgress, item.submitted, item.subjects.length
    ])
  ]
  const owing = [
    ['Class', 'Section', 'Subject', 'Status', 'Teacher'],
    ...data.teachersOwing.map((item) => [item.className, item.section, item.subject, item.status, item.teacher])
  ]
  const workbook = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${sheet('Class performance', performance)}${sheet('Result progress', progress)}${sheet('Teachers owing', owing)}</Workbook>`
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([workbook], { type: 'application/vnd.ms-excel;charset=utf-8' }))
  link.download = 'school-dashboard.xls'
  link.click()
  URL.revokeObjectURL(link.href)
}

function formatDate(value: string) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function BarList({ items, value, label }: {
  items: { name: string; value: number }[]; value: (item: { name: string; value: number }) => string; label: string
}) {
  const maximum = Math.max(1, ...items.map((item) => item.value))
  if (!items.length) return <p className="sms-dashboard-empty">No computed results for this selection yet.</p>
  return <div className="sms-dashboard-bars" aria-label={label}>{items.map((item) => (
    <div className="sms-dashboard-bar-row" key={item.name}>
      <span>{item.name}</span><div className="sms-dashboard-bar-track"><i style={{ width: `${Math.max(3, item.value / maximum * 100)}%` }} /></div>
      <strong>{value(item)}</strong>
    </div>
  ))}</div>
}

export default function SmsDashboard({ token, role, showNotice, onAction }: {
  token: string | null; role: Role; showNotice: (message: string) => void; onAction: (action: Action) => void
}) {
  const [data, setData] = useState<DashboardData | null>(null)
  const [sessionId, setSessionId] = useState('')
  const [termId, setTermId] = useState('')
  const [className, setClassName] = useState('')
  const [section, setSection] = useState('')
  const [loading, setLoading] = useState(true)
  const [principalName, setPrincipalName] = useState('')
  const [principalUsername, setPrincipalUsername] = useState('')
  const [principalPassword, setPrincipalPassword] = useState('')

  const request = useCallback(async (path: string, init: RequestInit = {}) => {
    const response = await fetch(`${API_BASE}/api${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) }
    })
    const body = response.status === 204 ? {} : await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || 'Request failed.')
    return body
  }, [token])

  const classOptions = useMemo(() => [...new Set((data?.classes || []).map((item) => item.className))], [data?.classes])
  const sections = useMemo(() => (data?.classes || []).filter((item) => item.className === className)
    .map((item) => item.section), [className, data?.classes])
  const terms = data?.sessions.find((item) => item.id === sessionId)?.terms || []

  useEffect(() => {
    let active = true
    const params = new URLSearchParams()
    if (sessionId) params.set('sessionId', sessionId)
    if (termId) params.set('termId', termId)
    if (className) params.set('className', className)
    if (section) params.set('section', section)
    setLoading(true)
    void request(`/sms/dashboard?${params}`).then((result: DashboardData) => {
      if (!active) return
      setData(result)
      setSessionId((current) => current || result.selectedSession?.id || '')
      setTermId((current) => current || result.selectedTerm?.id || '')
      if (!className && result.selectedClass) {
        setClassName(result.selectedClass.className)
        setSection(result.selectedClass.section)
      }
    }).catch((error) => {
      if (active) showNotice(error instanceof Error ? error.message : 'Could not load the dashboard.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [className, request, section, sessionId, showNotice, termId])

  const createPrincipal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    try {
      await request('/sms/principal-accounts', { method: 'POST', body: JSON.stringify({
        name: principalName, username: principalUsername, password: principalPassword
      }) })
      setPrincipalName(''); setPrincipalUsername(''); setPrincipalPassword('')
      showNotice('Principal dashboard account created.')
      const refreshed = await request(`/sms/dashboard?sessionId=${encodeURIComponent(sessionId)}&termId=${encodeURIComponent(termId)}`) as DashboardData
      setData(refreshed)
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not create the principal account.') }
  }

  const revokePrincipal = async (account: DashboardData['principalAccounts'][number]) => {
    if (!window.confirm(`Revoke ${account.name}'s Principal dashboard access?`)) return
    try {
      await request(`/sms/principal-accounts/${encodeURIComponent(account.id)}`, { method: 'DELETE' })
      showNotice('Principal dashboard access revoked.')
      const refreshed = await request(`/sms/dashboard?sessionId=${encodeURIComponent(sessionId)}&termId=${encodeURIComponent(termId)}`) as DashboardData
      setData(refreshed)
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not revoke the principal account.') }
  }

  const classTeacher = data?.classTeacher

  if (!data && loading) return <section className="panel sms-dashboard-loading" role="status">Loading your school dashboard…</section>
  if (!data) return <section className="panel sms-dashboard-empty" role="alert">Dashboard data is not available. Check your connection and try again.</section>

  return <section className="sms-dashboard">
    <header className="sms-dashboard-heading">
      <div><p className="eyebrow">{role === 'Admin' ? 'Administrator overview' : role === 'Principal' ? 'Read-only overview' : 'Teacher overview'}</p>
        <h1>{role === 'Admin' ? 'School dashboard' : role === 'Principal' ? 'School performance' : 'My teaching dashboard'}</h1>
        <p>{data.selectedSession?.name || 'No academic session yet'}{data.selectedTerm ? ` · ${data.selectedTerm.name}` : ''}</p>
      </div>
      {(role === 'Admin' || role === 'Principal') && <button className="secondary-button" type="button" onClick={() => exportWorkbook(data)}>Export dashboard Excel</button>}
    </header>

    <div className="sms-dashboard-filters">
      <label>Session<select value={sessionId} onChange={(event) => {
        const next = data.sessions.find((item) => item.id === event.target.value)
        setSessionId(event.target.value)
        setTermId(next?.terms.find((item) => item.current)?.id || next?.terms[0]?.id || '')
      }}><option value="">No session</option>{data.sessions.map((item) => <option value={item.id} key={item.id}>{item.name}{item.current ? ' · Current' : ''}</option>)}</select></label>
      <label>Term<select value={termId} onChange={(event) => setTermId(event.target.value)}><option value="">No term</option>
        {terms.map((item) => <option value={item.id} key={item.id}>{item.name}{item.current ? ' · Current' : ''}</option>)}</select></label>
      <label>Class<select value={className} onChange={(event) => {
        const next = event.target.value
        setClassName(next)
        setSection(data.classes.find((item) => item.className === next)?.section || '')
      }}><option value="">All available classes</option>{classOptions.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label>Section<select value={section} disabled={!className} onChange={(event) => setSection(event.target.value)}>
        <option value="">All sections</option>{sections.map((item) => <option key={item}>{item}</option>)}</select></label>
    </div>

    {role === 'Admin' && data.summary && <>
      <div className="sms-dashboard-kpis">
        <article><strong>{data.summary.totalStudents.toLocaleString()}</strong><span>Total students</span></article>
        <article><strong>{data.summary.activeStudents.toLocaleString()}</strong><span>Active students</span></article>
        <article><strong>{data.summary.teachers.toLocaleString()}</strong><span>Teachers</span></article>
        <article><strong>{data.summary.creditBalance.toLocaleString()}</strong><span>Credit balance</span></article>
        <article><strong>{data.selectedSession?.name || '—'}</strong><span>Selected session</span></article>
        <article><strong>{data.selectedTerm?.name || '—'}</strong><span>Selected term</span></article>
      </div>
      <section className="panel sms-dashboard-actions"><h2>Quick actions</h2><div>
        <button className="primary-button" type="button" onClick={() => onAction('addStudent')}>Add student</button>
        <button className="secondary-button" type="button" onClick={() => onAction('importStudents')}>Import students</button>
        <button className="secondary-button" type="button" onClick={() => onAction('scores')}>Enter results</button>
        <button className="secondary-button" type="button" onClick={() => onAction('reports')}>Generate report cards</button>
        <button className="secondary-button" type="button" onClick={() => onAction('credits')}>Top up credits</button>
      </div></section>
      <section className="panel sms-dashboard-checklist"><div className="sms-dashboard-section-heading"><div><h2>School setup</h2>
        <p>{data.setupChecklist.filter((item) => item.done).length} of {data.setupChecklist.length} steps complete</p></div>
        <button className="secondary-button" type="button" onClick={() => onAction('setup')}>Continue setup</button></div>
        {data.setupChecklist.length ? <ul>{data.setupChecklist.map((item) => <li className={item.done ? 'is-done' : ''} key={item.key}>
          <span>{item.done ? '✓' : '○'}</span>{item.label}</li>)}</ul> : <p className="sms-dashboard-empty">Complete School Setup to begin.</p>}
      </section>
      <section className="panel"><div className="sms-dashboard-section-heading"><div><h2>Students per class</h2><p>Active and total student records</p></div></div>
        {data.summary.studentsPerClass.length ? <div className="sms-dashboard-table-wrap"><table><thead><tr><th>Class</th><th>Section</th><th>Active</th><th>Total</th></tr></thead><tbody>
          {data.summary.studentsPerClass.map((item) => <tr key={`${item.className}-${item.section}`}><td>{item.className}</td><td>{item.section}</td><td>{item.activeStudents}</td><td>{item.totalStudents}</td></tr>)}
        </tbody></table></div> : <p className="sms-dashboard-empty">No classes or student records yet.</p>}
      </section>
    </>}

    {role === 'Admin' && <section className="sms-dashboard-progress-grid">
      <section className="panel"><div className="sms-dashboard-section-heading"><div><h2>Result progress</h2><p>Subject submissions for the selected term</p></div></div>
        {data.resultProgress.length ? <div className="sms-dashboard-progress-list">{data.resultProgress.map((item) => <article key={`${item.className}-${item.section}`}>
          <div className="sms-dashboard-section-heading"><strong>{item.className} · {item.section}</strong><span>{item.submitted}/{item.subjects.length} submitted</span></div>
          <div className="sms-dashboard-progress-counts"><span className="submitted">{item.submitted} submitted</span><span className="in-progress">{item.inProgress} in progress</span><span className="not-started">{item.notStarted} not started</span></div>
        </article>)}</div> : <p className="sms-dashboard-empty">No subjects are assigned for this term yet.</p>}
      </section>
      <section className="panel"><div className="sms-dashboard-section-heading"><div><h2>Teachers owing scores</h2><p>Subjects not yet submitted</p></div></div>
        {data.teachersOwing.length ? <div className="sms-dashboard-table-wrap"><table><thead><tr><th>Class</th><th>Subject</th><th>Teacher</th><th>Status</th></tr></thead><tbody>
          {data.teachersOwing.map((item, index) => <tr key={`${item.className}-${item.section}-${item.subject}-${item.teacher}-${index}`}><td>{item.className} · {item.section}</td><td>{item.subject}</td><td>{item.teacher}</td><td>{item.status.replace('_', ' ')}</td></tr>)}
        </tbody></table></div> : <p className="sms-dashboard-empty">All assigned subjects have been submitted.</p>}
      </section>
    </section>}

    {role === 'Principal' && <section className="sms-dashboard-performance">
      <div className="sms-dashboard-kpis">
        <article><strong>{data.performance.overallAverage == null ? '—' : `${data.performance.overallAverage}%`}</strong><span>Overall average</span></article>
        <article><strong>{data.performance.passRate == null ? '—' : `${data.performance.passRate}%`}</strong><span>Pass rate</span></article>
        <article><strong>{data.performance.studentsScored.toLocaleString()}</strong><span>Students with results</span></article>
        <article><strong>{data.performance.bestSubject?.subject || '—'}</strong><span>Best subject</span></article>
        <article><strong>{data.performance.weakestSubject?.subject || '—'}</strong><span>Needs attention</span></article>
      </div>
      {!data.performance.available ? <div className="panel sms-dashboard-empty">No computed results are available for this session and term.</div> : <>
        <div className="sms-dashboard-chart-grid">
          <section className="panel"><h2>Grade distribution</h2><BarList label="Grade distribution" items={data.performance.gradeDistribution.map((item) => ({ name: item.grade, value: item.count }))} value={(item) => `${item.value} students`} /></section>
          <section className="panel"><h2>Class averages</h2><BarList label="Class averages" items={data.performance.classComparison.map((item) => ({ name: `${item.className} · ${item.section}`, value: item.average || 0 }))} value={(item) => `${item.value}%`} /></section>
        </div>
        <section className="panel"><h2>Class-by-class performance and top students</h2><div className="sms-dashboard-table-wrap"><table><thead><tr><th>Class</th><th>Average</th><th>Students</th><th>Top students</th></tr></thead><tbody>
          {data.performance.classComparison.map((item) => <tr key={`${item.className}-${item.section}`}><td>{item.className} · {item.section}</td><td>{item.average ?? '—'}%</td><td>{item.studentsScored}</td><td>{item.topStudents.map((student) => `${student.position ?? '—'}. ${student.name} (${student.average}%)`).join(' · ') || '—'}</td></tr>)}
        </tbody></table></div></section>
        <section className="panel"><h2>Subject performance</h2><div className="sms-dashboard-table-wrap"><table><thead><tr><th>Subject</th><th>Average</th><th>Highest</th><th>Lowest</th><th>Scored</th></tr></thead><tbody>
          {data.performance.subjectPerformance.map((item) => <tr key={item.subject}><td>{item.subject}</td><td>{item.average}%</td><td>{item.highest}</td><td>{item.lowest}</td><td>{item.studentsScored}</td></tr>)}
        </tbody></table></div></section>
      </>}
    </section>}

    {role === 'Teacher' && <>
      {classTeacher && <section className="panel sms-dashboard-teacher-class">
        <div className="sms-dashboard-section-heading"><div><h2>My class</h2><p>{classTeacher.className} · {classTeacher.section} · {classTeacher.studentCount} active students</p></div>
          {classTeacher.reportCardPreviewAvailable && (classTeacher.canGenerateReportCards
            ? <button className="primary-button" type="button" onClick={() => onAction('reports')}>Preview and generate report cards</button>
            : <button className="secondary-button" type="button" onClick={() => onAction('reports')}>Preview report cards</button>)}</div>
        <div className="sms-dashboard-kpis"><article><strong>{classTeacher.average == null ? '—' : `${classTeacher.average}%`}</strong><span>Class average</span></article>
          <article><strong>{classTeacher.attendance.days}</strong><span>Attendance days entered</span></article>
          <article><strong>{classTeacher.commentsDone}/{classTeacher.studentCount}</strong><span>Comments done</span></article>
          <article><strong>{classTeacher.ratingsDone}/{classTeacher.studentCount}</strong><span>Ratings done</span></article>
        </div>
        <div className="sms-dashboard-chart-grid">
          <div><h3>Subject result completion</h3>{classTeacher.progress ? <div className="sms-dashboard-subject-list">{classTeacher.progress.subjects.map((item) =>
            <div key={item.subject}><strong>{item.subject}</strong><span className={`sms-dashboard-status ${item.status}`}>{item.status.replace('_', ' ')}</span></div>)}</div>
            : <p className="sms-dashboard-empty">No subjects are assigned to this class yet.</p>}</div>
          <div><h3>Top students</h3>{classTeacher.topStudents.length ? classTeacher.topStudents.map((item) =>
            <p className="sms-dashboard-student-rank" key={`${item.admissionNumber}-${item.position}`}>{item.position ?? '—'}. {item.name} <strong>{item.average}%</strong></p>)
            : <p className="sms-dashboard-empty">No computed student results yet.</p>}
            <h3>Students needing support</h3>{classTeacher.bottomStudents.length ? classTeacher.bottomStudents.map((item) =>
              <p className="sms-dashboard-student-rank" key={`${item.admissionNumber}-${item.position}`}>{item.position ?? '—'}. {item.name} <strong>{item.average}%</strong></p>)
              : <p className="sms-dashboard-empty">No computed student results yet.</p>}</div>
        </div>
        <h3>Class student list{classTeacher.hasMoreStudents ? ' · first 200 shown' : ''}</h3>
        {classTeacher.students.length ? <div className="sms-dashboard-table-wrap"><table><thead><tr><th>Student</th><th>Admission number</th></tr></thead><tbody>
          {classTeacher.students.map((student) => <tr key={student.id}><td>{student.surname}, {student.firstName} {student.otherNames}</td><td>{student.admissionNumber}</td></tr>)}
        </tbody></table></div> : <p className="sms-dashboard-empty">No active students are in your class yet.</p>}
        <h3>Students with missing scores</h3>{classTeacher.missingScores.length ? <ul className="sms-dashboard-missing">{classTeacher.missingScores.map((item) =>
          <li key={item.name}><strong>{item.name}</strong> — {item.subjects.join(', ')}</li>)}</ul>
          : <p className="sms-dashboard-empty">No missing scores were found for this class.</p>}
        {classTeacher.hasMoreMissingScores && <small>Showing the first 50 students with missing scores.</small>}
      </section>}
      <section className="panel"><div className="sms-dashboard-section-heading"><div><h2>My assigned subjects</h2><p>Result status and computed class statistics</p></div>
        <button className="primary-button" type="button" onClick={() => onAction('scores')}>Continue entering scores</button></div>
        {data.subjectTeacher?.assignments.length ? <div className="sms-dashboard-table-wrap"><table><thead><tr><th>Class</th><th>Subject</th><th>Status</th><th>Average</th><th>High / low</th><th>Grade distribution</th></tr></thead><tbody>
          {data.subjectTeacher.assignments.map((item) => <tr key={`${item.className}-${item.section}-${item.subject}`}><td>{item.className} · {item.section}</td><td>{item.subject}</td>
            <td>{item.status.replace('_', ' ')}</td><td>{item.stats ? `${item.stats.average}%` : '—'}</td>
            <td>{item.stats ? `${item.stats.highest} / ${item.stats.lowest}` : '—'}</td>
            <td>{item.gradeDistribution.map((grade) => `${grade.grade}: ${grade.count}`).join(', ') || '—'}</td></tr>)}
        </tbody></table></div> : <p className="sms-dashboard-empty">No subject assignments found for your account.</p>}
      </section>
    </>}

    {role === 'Admin' && <section className="panel sms-dashboard-activity"><h2>Recent activity</h2>
      {data.activity.length ? <ul>{data.activity.map((item, index) => <li key={`${item.createdAt}-${index}`}><span>{item.message}</span><small>{item.actor} · {formatDate(item.createdAt)}</small></li>)}</ul>
        : <p className="sms-dashboard-empty">Recent result and student activity will appear here.</p>}
    </section>}

    {role === 'Admin' && <section className="panel sms-dashboard-principals">
      <h2>Principal dashboard access</h2><p>Create view-only school accounts for principals.</p>
      <form className="sms-dashboard-principal-form" onSubmit={(event) => void createPrincipal(event)}>
        <label>Principal name<input value={principalName} onChange={(event) => setPrincipalName(event.target.value)} maxLength={120} required /></label>
        <label>Username<input value={principalUsername} onChange={(event) => setPrincipalUsername(event.target.value)} minLength={3} maxLength={80} pattern="[A-Za-z0-9._-]+" required /></label>
        <label>Password<input type="password" value={principalPassword} onChange={(event) => setPrincipalPassword(event.target.value)} minLength={6} maxLength={200} required /></label>
        <button className="primary-button" type="submit">Create Principal access</button>
      </form>
      {data.principalAccounts.length ? <ul>{data.principalAccounts.map((account) => <li key={account.id}>
        <span><strong>{account.name}</strong> · {account.username}</span>
        <button className="secondary-button" type="button" onClick={() => void revokePrincipal(account)}>Revoke access</button>
      </li>)}</ul> : <p className="sms-dashboard-empty">No Principal accounts have been created.</p>}
      <small>Principal accounts can sign in at <a href="/sms/principal">/sms/principal</a>. They can view performance and export summaries, but cannot edit school records or access billing.</small>
    </section>}
  </section>
}
