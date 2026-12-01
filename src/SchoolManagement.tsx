import { useCallback, useEffect, useState } from 'react'
import DashboardShell from './DashboardShell'
import StudentDatabase from './StudentDatabase'
import SmsSetup, { SetupChecklist } from './SmsSetup'
import SmsResults from './SmsResults'
import SmsReports from './SmsReports'
import SmsDashboard from './SmsDashboard'
import { API_BASE } from './apiBase'

type Role = 'Admin' | 'Teacher' | 'Principal'
type Page = 'Dashboard' | 'Students' | 'Attendance' | 'Scores' | 'Reports' | 'Setup'
type SmsSettings = {
  academicYear: string
  terms: string[]
  currentTerm: string
  caWeight: number
  examWeight: number
  gradeBands: { grade: string; minimum: number; remark: string }[]
}
type Assignment = { id: string; teacherId: string; teacherName: string; className: string; section: string; subject: string; active: number }
type SmsClass = { className: string; section: string }
type Learner = { id: string; surname: string; firstName: string; otherNames: string; admissionNumber: string; className: string; section: string; status: string; attendance?: string }

const today = () => new Date().toISOString().slice(0, 10)
const defaultYear = () => {
  const year = new Date().getFullYear()
  return `${year}/${year + 1}`
}

export default function SchoolManagement({ token, role, centre, userName, onLogout, menuOpen, onMenu, brandColor, showNotice }: {
  token: string | null
  role: Role
  centre: string
  userName: string
  onLogout: () => void
  menuOpen: boolean
  onMenu: (open: boolean) => void
  brandColor?: string
  showNotice: (message: string) => void
}) {
  const [page, setPage] = useState<Page>('Dashboard')
  const [studentAction, setStudentAction] = useState<{ id: number; type: 'add' | 'import' } | null>(null)
  const [settings, setSettings] = useState<SmsSettings>({ academicYear: defaultYear(), terms: ['First Term', 'Second Term', 'Third Term'], currentTerm: 'First Term', caWeight: 40, examWeight: 60, gradeBands: [{ grade: 'A', minimum: 80, remark: 'Excellent' }, { grade: 'B', minimum: 70, remark: 'Very good' }, { grade: 'C', minimum: 60, remark: 'Good' }, { grade: 'D', minimum: 50, remark: 'Pass' }, { grade: 'F', minimum: 0, remark: 'Needs improvement' }] })
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [classes, setClasses] = useState<SmsClass[]>([])
  const [selectedClass, setSelectedClass] = useState('')
  const [selectedSection, setSelectedSection] = useState('')
  const [date, setDate] = useState(today())
  const [learners, setLearners] = useState<Learner[]>([])
  const [saving, setSaving] = useState(false)

  const request = useCallback(async (path: string, options: RequestInit = {}) => {
    const response = await fetch(`${API_BASE}/api${path}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(options.headers || {}) }
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || 'Request failed.')
    return body
  }, [token])

  const loadWorkspace = useCallback(async () => {
    const [config, classData] = await Promise.all([request('/sms/settings'), request('/sms/classes')])
    setSettings(config.settings)
    setAssignments(config.assignments || [])
    setClasses(classData.classes || [])
  }, [request])

  useEffect(() => {
    if (role === 'Principal') return
    void loadWorkspace().catch((error) => showNotice(error instanceof Error ? error.message : 'Could not load school management data.'))
  }, [loadWorkspace, role, showNotice])

  const classPairs = role === 'Admin' ? classes : assignments.map(({ className, section }) => ({ className, section }))
  const uniqueClasses = [...new Set(classPairs.map((item) => item.className))].sort()
  const sectionsForClass = [...new Set(classPairs.filter((item) => item.className === selectedClass).map((item) => item.section))].sort()
  const loadRoster = async () => {
    if (!selectedClass || !selectedSection) { showNotice('Choose a class and section first.'); return }
    const params = new URLSearchParams({ className: selectedClass, section: selectedSection })
    try {
      const body = await request(`/sms/attendance?${params}&date=${encodeURIComponent(date)}`)
      setLearners(body.students || [])
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not load class records.')
    }
  }

  const saveAttendance = async () => {
    if (learners.some((learner) => !learner.attendance)) { showNotice('Mark attendance for every student before saving.'); return }
    setSaving(true)
    try {
      await request('/sms/attendance', { method: 'PUT', body: JSON.stringify({ date, academicYear: settings.academicYear, term: settings.currentTerm, className: selectedClass, section: selectedSection, records: learners.map(({ id, attendance }) => ({ studentId: id, status: attendance })) }) })
      showNotice('Daily attendance saved.')
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not save attendance.') }
    finally { setSaving(false) }
  }

  const dashboardAction = (action: 'addStudent' | 'importStudents' | 'scores' | 'reports' | 'credits' | 'setup') => {
    if (action === 'addStudent' || action === 'importStudents') {
      setPage('Students')
      setStudentAction({ id: Date.now(), type: action === 'addStudent' ? 'add' : 'import' })
    } else if (action === 'setup') setPage('Setup')
    else if (action === 'scores') setPage('Scores')
    else if (action === 'reports') setPage('Reports')
    else window.location.assign('/admin?tab=Billing')
  }
  const pages: Page[] = role === 'Admin'
    ? ['Dashboard', 'Students', 'Attendance', 'Scores', 'Reports', 'Setup']
    : role === 'Teacher' ? ['Dashboard', 'Attendance', 'Scores', 'Reports'] : ['Dashboard']
  const setRecord = (id: string, value: string) => {
    setLearners((current) => current.map((learner) => learner.id === id ? { ...learner, attendance: value } : learner))
  }
  const rosterControls = <div className="sms-record-controls">
    <select value={selectedClass} onChange={(event) => { setSelectedClass(event.target.value); setSelectedSection(''); setLearners([]) }}><option value="">Select class</option>{uniqueClasses.map((item) => <option key={item}>{item}</option>)}</select>
    <select value={selectedSection} onChange={(event) => { setSelectedSection(event.target.value); setLearners([]) }}><option value="">Select section</option>{sectionsForClass.map((item) => <option key={item}>{item}</option>)}</select>
  </div>

  return (
    <DashboardShell role={role} centre={centre} userName={userName} items={pages} tab={page} onTab={(item) => { setPage(item as Page); onMenu(false) }} onLogout={onLogout} menuOpen={menuOpen} onMenu={onMenu} brandColor={brandColor} product="sms">
      <section className="content-wrap sms-workspace">
        {page !== 'Dashboard' && <div className="sms-page-heading"><div><p className="eyebrow">School Management System</p><h1>{page === 'Students' ? 'Student records' : page === 'Setup' ? 'School setup' : page === 'Reports' ? 'Report cards' : page === 'Scores' ? 'Result entry' : 'Daily attendance'}</h1></div></div>}
        {page === 'Dashboard' && <SmsDashboard token={token} role={role} showNotice={showNotice} onAction={dashboardAction} />}
        {page === 'Students' && role === 'Admin' && <SetupChecklist token={token} onOpen={() => setPage('Setup')} showNotice={showNotice} />}
        {page === 'Students' && role === 'Admin' && <StudentDatabase token={token} showNotice={showNotice} initialAction={studentAction} />}
        {page === 'Setup' && role === 'Admin' && <SmsSetup token={token} showNotice={showNotice} />}
        {page === 'Attendance' && <section className="panel sms-entry-panel"><h2>Take daily class attendance</h2><div className="sms-record-controls">{rosterControls}<label>Date<input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label><button className="secondary-button" type="button" onClick={() => void loadRoster()}>Load class</button></div>
          {learners.length > 0 && <><div className="sms-roster">{learners.map((learner) => <label key={learner.id}><span><strong>{learner.surname}, {learner.firstName} {learner.otherNames}</strong><small>{learner.admissionNumber}</small></span><select value={learner.attendance || ''} onChange={(event) => setRecord(learner.id, event.target.value)}><option value="">Mark attendance</option><option value="present">Present</option><option value="absent">Absent</option><option value="late">Late</option><option value="excused">Excused</option></select></label>)}</div><button className="primary-button" type="button" disabled={saving} onClick={() => void saveAttendance()}>{saving ? 'Saving...' : 'Save attendance'}</button></>}
        </section>}
        {page === 'Scores' && role !== 'Principal' && <SmsResults token={token} role={role} showNotice={showNotice} />}
        {page === 'Reports' && role !== 'Principal' && <SmsReports token={token} role={role} showNotice={showNotice} />}
      </section>
    </DashboardShell>
  )
}
