import { useCallback, useEffect, useState, type FormEvent } from 'react'
import DashboardShell from './DashboardShell'
import StudentDatabase from './StudentDatabase'
import { API_BASE } from './apiBase'

type Role = 'Admin' | 'Teacher'
type Page = 'Students' | 'Attendance' | 'Scores' | 'Reports' | 'Setup'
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
type Learner = { id: string; surname: string; firstName: string; otherNames: string; admissionNumber: string; className: string; section: string; status: string; attendance?: string; caScore?: number | null; examScore?: number | null }
type Report = { student: Learner; subjects: { subject: string; caScore: number; examScore: number; total: number; grade: string; remark: string }[]; attendance: { present: number; absent: number; late: number; excused: number; schoolDays: number }; average: number | null; overallGrade: string }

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
  const [page, setPage] = useState<Page>(role === 'Admin' ? 'Students' : 'Attendance')
  const [settings, setSettings] = useState<SmsSettings>({ academicYear: defaultYear(), terms: ['First Term', 'Second Term', 'Third Term'], currentTerm: 'First Term', caWeight: 40, examWeight: 60, gradeBands: [{ grade: 'A', minimum: 80, remark: 'Excellent' }, { grade: 'B', minimum: 70, remark: 'Very good' }, { grade: 'C', minimum: 60, remark: 'Good' }, { grade: 'D', minimum: 50, remark: 'Pass' }, { grade: 'F', minimum: 0, remark: 'Needs improvement' }] })
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [classes, setClasses] = useState<SmsClass[]>([])
  const [teachers, setTeachers] = useState<{ id: string; name: string }[]>([])
  const [selectedClass, setSelectedClass] = useState('')
  const [selectedSection, setSelectedSection] = useState('')
  const [subject, setSubject] = useState('')
  const [date, setDate] = useState(today())
  const [learners, setLearners] = useState<Learner[]>([])
  const [reports, setReports] = useState<Report[]>([])
  const [termsText, setTermsText] = useState('')
  const [gradeText, setGradeText] = useState('')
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
    setTermsText(config.settings.terms.join('\n'))
    setGradeText(config.settings.gradeBands.map((band: SmsSettings['gradeBands'][number]) => `${band.minimum},${band.grade},${band.remark}`).join('\n'))
    setAssignments(config.assignments || [])
    setTeachers(config.teachers || [])
    setClasses(classData.classes || [])
  }, [request])

  useEffect(() => {
    void loadWorkspace().catch((error) => showNotice(error instanceof Error ? error.message : 'Could not load school management data.'))
  }, [loadWorkspace, showNotice])

  const classPairs = role === 'Admin' ? classes : assignments.map(({ className, section }) => ({ className, section }))
  const uniqueClasses = [...new Set(classPairs.map((item) => item.className))].sort()
  const sectionsForClass = [...new Set(classPairs.filter((item) => item.className === selectedClass).map((item) => item.section))].sort()
  const subjectsForClass = [...new Set(assignments.filter((item) => item.className === selectedClass && item.section === selectedSection).map((item) => item.subject))].sort()

  const loadRoster = async (mode: 'attendance' | 'scores') => {
    if (!selectedClass || !selectedSection) { showNotice('Choose a class and section first.'); return }
    if (mode === 'scores' && !subject) { showNotice('Choose a subject first.'); return }
    const params = new URLSearchParams({ className: selectedClass, section: selectedSection })
    const path = mode === 'attendance'
      ? `/sms/attendance?${params}&date=${encodeURIComponent(date)}`
      : `/sms/scores?${params}&subject=${encodeURIComponent(subject)}&academicYear=${encodeURIComponent(settings.academicYear)}&term=${encodeURIComponent(settings.currentTerm)}`
    try {
      const body = await request(path)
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

  const saveScores = async () => {
    const records = learners.filter((learner) => learner.caScore != null && learner.examScore != null)
    if (!records.length) { showNotice('Enter at least one complete CA and exam score before saving.'); return }
    setSaving(true)
    try {
      await request('/sms/scores', { method: 'PUT', body: JSON.stringify({ academicYear: settings.academicYear, term: settings.currentTerm, className: selectedClass, section: selectedSection, subject, records: records.map(({ id, caScore, examScore }) => ({ studentId: id, caScore: Number(caScore), examScore: Number(examScore) })) }) })
      showNotice(`${subject} scores saved.`)
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not save scores.') }
    finally { setSaving(false) }
  }

  const loadReports = async () => {
    if (!selectedClass || !selectedSection) { showNotice('Choose a class and section first.'); return }
    const params = new URLSearchParams({ className: selectedClass, section: selectedSection, academicYear: settings.academicYear, term: settings.currentTerm })
    try {
      const body = await request(`/sms/reports?${params}`)
      setReports(body.reports || [])
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not generate report cards.') }
  }

  const saveSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const terms = termsText.split(/\r?\n/).map((term) => term.trim()).filter(Boolean)
    const gradeBands = gradeText.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
      const [minimum, grade, ...remark] = line.split(',')
      return { minimum: Number(minimum), grade: String(grade || '').trim(), remark: remark.join(',').trim() }
    })
    setSaving(true)
    try {
      const body = await request('/sms/settings', { method: 'PUT', body: JSON.stringify({ academicYear: String(values.get('academicYear') || '').trim(), terms, currentTerm: String(values.get('currentTerm') || ''), caWeight: Number(values.get('caWeight')), examWeight: Number(values.get('examWeight')), gradeBands }) })
      setSettings(body.settings); setTermsText(body.settings.terms.join('\n')); setGradeText(body.settings.gradeBands.map((band: SmsSettings['gradeBands'][number]) => `${band.minimum},${band.grade},${band.remark}`).join('\n'))
      showNotice('School year, term, and grading settings saved.')
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not save settings.') }
    finally { setSaving(false) }
  }

  const addAssignment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    setSaving(true)
    try {
      await request('/sms/assignments', { method: 'POST', body: JSON.stringify({ teacherId: values.get('teacherId'), className: values.get('className'), section: values.get('section'), subject: values.get('subject') }) })
      await loadWorkspace()
      form.reset()
      showNotice('Teacher assignment added.')
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not add teacher assignment.') }
    finally { setSaving(false) }
  }

  const removeAssignment = async (assignment: Assignment) => {
    if (!window.confirm(`Remove ${assignment.teacherName}'s ${assignment.subject} assignment for ${assignment.className} ${assignment.section}?`)) return
    try {
      await request(`/sms/assignments/${assignment.id}`, { method: 'DELETE' })
      await loadWorkspace()
      showNotice('Teacher assignment removed.')
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not remove assignment.') }
  }

  const pages: Page[] = role === 'Admin' ? ['Students', 'Attendance', 'Scores', 'Reports', 'Setup'] : ['Attendance', 'Scores', 'Reports']
  const setRecord = (id: string, field: 'attendance' | 'caScore' | 'examScore', value: string) => {
    setLearners((current) => current.map((learner) => learner.id === id ? { ...learner, [field]: field === 'attendance' ? value : value === '' ? null : Number(value) } : learner))
  }
  const rosterControls = <div className="sms-record-controls">
    <select value={selectedClass} onChange={(event) => { setSelectedClass(event.target.value); setSelectedSection(''); setSubject(''); setLearners([]) }}><option value="">Select class</option>{uniqueClasses.map((item) => <option key={item}>{item}</option>)}</select>
    <select value={selectedSection} onChange={(event) => { setSelectedSection(event.target.value); setSubject(''); setLearners([]) }}><option value="">Select section</option>{sectionsForClass.map((item) => <option key={item}>{item}</option>)}</select>
  </div>

  return (
    <DashboardShell role={role} centre={centre} userName={userName} items={pages} tab={page} onTab={(item) => { setPage(item as Page); onMenu(false) }} onLogout={onLogout} menuOpen={menuOpen} onMenu={onMenu} brandColor={brandColor} product="sms">
      <section className="content-wrap sms-workspace">
        <div className="sms-page-heading"><div><p className="eyebrow">School Management System</p><h1>{page === 'Students' ? 'Student records' : page === 'Setup' ? 'School setup' : page === 'Reports' ? 'Report cards' : page === 'Scores' ? 'Assessment scores' : 'Daily attendance'}</h1></div></div>
        {page === 'Students' && role === 'Admin' && <StudentDatabase token={token} showNotice={showNotice} />}
        {page === 'Setup' && role === 'Admin' && <div className="sms-setup-grid">
          <form className="form-panel" onSubmit={(event) => void saveSettings(event)}>
            <h2>Academic year, terms and grading</h2>
            <div className="form-grid">
              <label>Academic year<input name="academicYear" required value={settings.academicYear} onChange={(event) => setSettings({ ...settings, academicYear: event.target.value })} placeholder="2026/2027" /></label>
              <label>Current term<select name="currentTerm" value={settings.currentTerm} onChange={(event) => setSettings({ ...settings, currentTerm: event.target.value })}>{settings.terms.map((term) => <option key={term}>{term}</option>)}</select></label>
              <label>Continuous assessment weight (%)<input name="caWeight" type="number" min="0" max="100" required value={settings.caWeight} onChange={(event) => setSettings({ ...settings, caWeight: Number(event.target.value), examWeight: 100 - Number(event.target.value) })} /></label>
              <label>Exam weight (%)<input name="examWeight" type="number" min="0" max="100" required value={settings.examWeight} onChange={(event) => setSettings({ ...settings, examWeight: Number(event.target.value), caWeight: 100 - Number(event.target.value) })} /></label>
              <label className="wide-field">Terms (one per line)<textarea value={termsText} onChange={(event) => setTermsText(event.target.value)} rows={3} /></label>
              <label className="wide-field">Grade bands (minimum, grade, remark — one per line)<textarea value={gradeText} onChange={(event) => setGradeText(event.target.value)} rows={6} /></label>
            </div>
            <div className="form-actions"><button className="primary-button" disabled={saving}>{saving ? 'Saving...' : 'Save school settings'}</button></div>
          </form>
          <section className="panel"><h2>Assign teachers</h2><p>Teachers can enter attendance and scores only for their assigned classes and subjects.</p>
            <form className="sms-assignment-form" onSubmit={(event) => void addAssignment(event)}>
              <label>Teacher<select name="teacherId" required defaultValue=""><option value="" disabled>Choose teacher</option>{teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select></label>
              <label>Class<input name="className" required placeholder="e.g. JSS 1" /></label>
              <label>Section<input name="section" required placeholder="e.g. A" /></label>
              <label>Subject<input name="subject" required placeholder="e.g. Mathematics" /></label>
              <button className="primary-button" disabled={saving}>Assign teacher</button>
            </form>
            <div className="sms-assignment-list">{assignments.map((assignment) => <div key={assignment.id}><span><strong>{assignment.teacherName}</strong><small>{assignment.className} {assignment.section} · {assignment.subject}</small></span><button type="button" className="text-button" onClick={() => void removeAssignment(assignment)}>Remove</button></div>)}{assignments.length === 0 && <p>No teacher assignments yet.</p>}</div>
          </section>
        </div>}
        {page === 'Attendance' && <section className="panel sms-entry-panel"><h2>Take daily class attendance</h2><div className="sms-record-controls">{rosterControls}<label>Date<input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label><button className="secondary-button" type="button" onClick={() => void loadRoster('attendance')}>Load class</button></div>
          {learners.length > 0 && <><div className="sms-roster">{learners.map((learner) => <label key={learner.id}><span><strong>{learner.surname}, {learner.firstName} {learner.otherNames}</strong><small>{learner.admissionNumber}</small></span><select value={learner.attendance || ''} onChange={(event) => setRecord(learner.id, 'attendance', event.target.value)}><option value="">Mark attendance</option><option value="present">Present</option><option value="absent">Absent</option><option value="late">Late</option><option value="excused">Excused</option></select></label>)}</div><button className="primary-button" type="button" disabled={saving} onClick={() => void saveAttendance()}>{saving ? 'Saving...' : 'Save attendance'}</button></>}
        </section>}
        {page === 'Scores' && <section className="panel sms-entry-panel"><h2>Enter assessment scores</h2><div className="sms-record-controls">{rosterControls}<label>Subject{role === 'Admin' ? <input list="sms-subject-options" value={subject} onChange={(event) => { setSubject(event.target.value); setLearners([]) }} placeholder="e.g. Mathematics" /> : <select value={subject} onChange={(event) => { setSubject(event.target.value); setLearners([]) }}><option value="">Select subject</option>{subjectsForClass.map((item) => <option key={item}>{item}</option>)}</select>}{role === 'Admin' && <datalist id="sms-subject-options">{subjectsForClass.map((item) => <option key={item} value={item} />)}</datalist>}</label><button className="secondary-button" type="button" onClick={() => void loadRoster('scores')}>Load class</button></div><p className="sms-score-help">Scores are each entered out of 100 and weighted {settings.caWeight}% continuous assessment / {settings.examWeight}% examination for {settings.currentTerm}, {settings.academicYear}.</p>
          {learners.length > 0 && <><div className="sms-roster sms-score-roster"><div className="sms-score-header"><span>Student</span><span>CA / 100</span><span>Exam / 100</span></div>{learners.map((learner) => <div key={learner.id}><span><strong>{learner.surname}, {learner.firstName} {learner.otherNames}</strong><small>{learner.admissionNumber}</small></span><input aria-label={`${learner.firstName} continuous assessment`} type="number" min="0" max="100" value={learner.caScore ?? ''} onChange={(event) => setRecord(learner.id, 'caScore', event.target.value)} /><input aria-label={`${learner.firstName} exam score`} type="number" min="0" max="100" value={learner.examScore ?? ''} onChange={(event) => setRecord(learner.id, 'examScore', event.target.value)} /></div>)}</div><button className="primary-button" type="button" disabled={saving} onClick={() => void saveScores()}>{saving ? 'Saving...' : 'Save scores'}</button></>}
        </section>}
        {page === 'Reports' && <section className="panel sms-entry-panel sms-reports-panel"><h2>Generate term report cards</h2><div className="sms-record-controls">{rosterControls}<button className="secondary-button" type="button" onClick={() => void loadReports()}>Generate reports</button>{reports.length > 0 && <button className="primary-button" type="button" onClick={() => window.print()}>Print report cards</button>}</div>
          <div className="sms-report-list">{reports.map((report) => <article className="sms-report-card" key={report.student.id}><header><div><h2>{centre}</h2><p>Student report card · {settings.currentTerm} · {settings.academicYear}</p></div><div><strong>{report.student.surname}, {report.student.firstName} {report.student.otherNames}</strong><small>{report.student.admissionNumber} · {report.student.className} {report.student.section}</small></div></header>
            <table><thead><tr><th>Subject</th><th>CA</th><th>Exam</th><th>Total</th><th>Grade</th><th>Remark</th></tr></thead><tbody>{report.subjects.map((item) => <tr key={item.subject}><td>{item.subject}</td><td>{item.caScore}</td><td>{item.examScore}</td><td>{item.total}</td><td>{item.grade}</td><td>{item.remark}</td></tr>)}</tbody></table>
            <footer><span>{report.average === null ? 'No scores entered' : `Average: ${report.average}% · Overall: ${report.overallGrade}`}</span><span>Attendance: {report.attendance.present} present / {report.attendance.schoolDays} days</span></footer>
          </article>)}{reports.length === 0 && <p>Choose a class and section, then generate report cards for the selected term.</p>}</div>
        </section>}
      </section>
    </DashboardShell>
  )
}
