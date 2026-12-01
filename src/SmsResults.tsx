import { useCallback, useEffect, useRef, useState } from 'react'
import { API_BASE } from './apiBase'

type Role = 'Admin' | 'Teacher'
type Component = { name: string; kind: 'continuous' | 'exam'; weight: number }
type Session = { id: string; name: string; current: boolean; terms: { id: string; name: string; current: boolean }[] }
type ClassSubject = { className: string; section: string; subject: string }
type Teacher = { id: string; name: string }
type ResultStatus = 'scored' | 'absent' | 'exempt'
type ResultStudent = {
  id: string
  surname: string
  firstName: string
  otherNames: string
  admissionNumber: string
  scores: Record<string, number | null>
  status: ResultStatus
}
type ResultSheet = { id: string; status: 'not_started' | 'in_progress' | 'submitted'; submittedAt?: string; submittedBy?: string; published?: boolean }
type ResultData = {
  scope: { sessionId: string; termId: string; academicYear: string; term: string; className: string; section: string; subject: string }
  sheet: ResultSheet | null
  published?: boolean
  components: Component[]
  gradeBands: { grade: string; minimum: number; maximum: number; remark: string }[]
  students: ResultStudent[]
  teacherName?: string
  expiresAt?: string
}
type ProgressRow = ClassSubject & { sheetId: string; status: string; submittedAt: string; teachers: Teacher[] }
type Invite = { id: string; teacherName: string; expiresAt: string; revokedAt: string; createdAt: string; expired: boolean }
type PreviewRow = { rowNumber: number; studentName: string; values: string[]; record: { studentId: string; status: ResultStatus; scores: Record<string, number | null> } | null; errors: string[] }

const csvCell = (value: string) => `"${value.replace(/"/g, '""')}"`

function parseCsv(text: string) {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (quoted) {
      if (character === '"' && text[index + 1] === '"') { cell += '"'; index += 1 }
      else if (character === '"') quoted = false
      else cell += character
    } else if (character === '"' && cell.length === 0) quoted = true
    else if (character === ',') { row.push(cell); cell = '' }
    else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index += 1
      row.push(cell); cell = ''
      if (row.some((value) => value.trim())) rows.push(row)
      row = []
    } else cell += character
  }
  if (quoted) throw new Error('The CSV file has an unclosed quotation mark.')
  row.push(cell)
  if (row.some((value) => value.trim())) rows.push(row)
  return rows
}

function formatStatus(status: string) {
  return status === 'submitted' ? 'Submitted' : status === 'in_progress' ? 'In progress' : 'Not started'
}

export function SmsResultInvitation({ token }: { token: string }) {
  return <SmsResults role="Teacher" token={null} showNotice={(message) => window.alert(message)} inviteToken={token} />
}

export default function SmsResults({ role, token, showNotice, inviteToken }: {
  role: Role
  token: string | null
  showNotice: (message: string) => void
  inviteToken?: string
}) {
  const isInvitation = Boolean(inviteToken)
  const [sessions, setSessions] = useState<Session[]>([])
  const [classSubjects, setClassSubjects] = useState<ClassSubject[]>([])
  const [teachers, setTeachers] = useState<Teacher[]>([])
  const [components, setComponents] = useState<Component[]>([])
  const [sessionId, setSessionId] = useState('')
  const [termId, setTermId] = useState('')
  const [className, setClassName] = useState('')
  const [section, setSection] = useState('')
  const [subject, setSubject] = useState('')
  const [sheet, setSheet] = useState<ResultSheet | null>(null)
  const [students, setStudents] = useState<ResultStudent[]>([])
  const [loading, setLoading] = useState(false)
  const [savingIds, setSavingIds] = useState<string[]>([])
  const [pendingIds, setPendingIds] = useState<string[]>([])
  const [bulkFile, setBulkFile] = useState('')
  const [preview, setPreview] = useState<PreviewRow[]>([])
  const [progress, setProgress] = useState<ProgressRow[]>([])
  const [showProgress, setShowProgress] = useState(false)
  const [invites, setInvites] = useState<Invite[]>([])
  const [teacherId, setTeacherId] = useState('')
  const [teacherName, setTeacherName] = useState('')
  const [expiresInHours, setExpiresInHours] = useState(168)
  const [newInviteLink, setNewInviteLink] = useState('')
  const [inviteExpiresAt, setInviteExpiresAt] = useState('')
  const [periodLabel, setPeriodLabel] = useState('')
  const [audit, setAudit] = useState<{ studentId: string; actorName: string; action: string; beforeJson: string; afterJson: string; createdAt: string }[]>([])
  const [auditVisible, setAuditVisible] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const rowsRef = useRef<ResultStudent[]>([])
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const dirtyIds = useRef(new Set<string>())
  const editVersions = useRef(new Map<string, number>())
  const activeSaves = useRef(new Map<string, Promise<boolean>>())
  const scopeRef = useRef({ sessionId, termId, className, section, subject })
  const loadSequence = useRef(0)

  useEffect(() => {
    scopeRef.current = { sessionId, termId, className, section, subject }
    rowsRef.current = students
  }, [sessionId, termId, className, section, subject, students])

  const request = useCallback(async (path: string, options: RequestInit = {}) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (token) headers.Authorization = `Bearer ${token}`
    const response = await fetch(`${API_BASE}/api${path}`, { ...options, headers: { ...headers, ...(options.headers || {}) } })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || 'Request failed.')
    return body
  }, [token])

  const loadOptions = useCallback(async () => {
    const data = await request('/sms/result-entry-options')
    setSessions(data.sessions || [])
    setClassSubjects(data.classSubjects || [])
    setTeachers(data.teachers || [])
    setComponents(data.components || [])
    const currentSession = (data.sessions || []).find((item: Session) => item.current) || data.sessions?.[0]
    const currentTerm = currentSession?.terms.find((item: Session['terms'][number]) => item.current) || currentSession?.terms[0]
    setSessionId(currentSession?.id || '')
    setTermId(currentTerm?.id || '')
  }, [request])

  const loadInvitation = useCallback(async () => {
    const data = await request(`/sms/result-invitations/${encodeURIComponent(inviteToken || '')}`)
    setComponents(data.components || [])
    setStudents((data.students || []).map((student: ResultStudent) => ({ ...student, status: student.status || 'scored' })))
    setSheet(data.sheet)
    setClassName(data.scope.className)
    setSection(data.scope.section)
    setSubject(data.scope.subject)
    setSessionId(data.scope.sessionId)
    setTermId(data.scope.termId)
    setPeriodLabel(`${data.scope.term} · ${data.scope.academicYear}`)
    setTeacherName(data.teacherName || '')
    setInviteExpiresAt(data.expiresAt || '')
  }, [inviteToken, request])

  useEffect(() => {
    if (isInvitation) void loadInvitation().catch((error) => setErrorMessage(error instanceof Error ? error.message : 'This invitation is unavailable.'))
    else void loadOptions().catch((error) => setErrorMessage(error instanceof Error ? error.message : 'Could not load result-entry options.'))
  }, [isInvitation, loadInvitation, loadOptions])

  useEffect(() => () => {
    for (const timer of timers.current.values()) clearTimeout(timer)
  }, [])

  const selectedSession = sessions.find((item) => item.id === sessionId)
  const terms = selectedSession?.terms || []
  const availableMappings = classSubjects
  const classOptions = [...new Set(availableMappings.map((item) => item.className))].sort()
  const sectionOptions = [...new Set(availableMappings.filter((item) => item.className === className).map((item) => item.section))].sort()
  const subjectOptions = [...new Set(availableMappings.filter((item) => item.className === className && item.section === section).map((item) => item.subject))].sort()
  const isLocked = sheet?.status === 'submitted' || sheet?.published === true

  const loadResult = async (target?: ClassSubject) => {
    if (pendingIds.length || savingIds.length) { showNotice('Wait for pending result drafts to save before changing the sheet.'); return }
    const nextClass = target?.className || className
    const nextSection = target?.section || section
    const nextSubject = target?.subject || subject
    if (!sessionId || !termId || !nextClass || !nextSection || !nextSubject) {
      showNotice('Choose a session, term, class, section, and subject first.')
      return
    }
    const sequence = ++loadSequence.current
    setLoading(true)
    setErrorMessage('')
    try {
      const params = new URLSearchParams({ sessionId, termId, className: nextClass, section: nextSection, subject: nextSubject })
      const data: ResultData = await request(`/sms/result-entry?${params}`)
      if (sequence !== loadSequence.current) return
      setClassName(nextClass); setSection(nextSection); setSubject(nextSubject)
      setComponents(data.components || [])
      setSheet(data.sheet)
      setStudents((data.students || []).map((student) => ({ ...student, status: student.status || 'scored' })))
      setPreview([])
      dirtyIds.current.clear()
      editVersions.current.clear()
      setPendingIds([])
      if (role === 'Admin' && data.sheet?.id) await loadInvites(data.sheet.id)
      else setInvites([])
    } catch (error) {
      if (sequence === loadSequence.current) setErrorMessage(error instanceof Error ? error.message : 'Could not load this result sheet.')
    } finally {
      if (sequence === loadSequence.current) setLoading(false)
    }
  }

  const loadInvites = async (sheetId: string) => {
    const data = await request(`/sms/result-invitations?sheetId=${encodeURIComponent(sheetId)}`)
    setInvites(data.invites || [])
  }

  const saveRecords = async (records: { studentId: string; status: ResultStatus; scores: Record<string, number | null> }[]) => {
    const scope = scopeRef.current
    const path = isInvitation
      ? `/sms/result-invitations/${encodeURIComponent(inviteToken || '')}`
      : '/sms/result-entry/draft'
    const body = isInvitation ? { records } : { ...scope, records }
    return request(path, { method: 'PUT', body: JSON.stringify(body) })
  }

  const saveRow = async (studentId: string): Promise<boolean> => {
    const activeSave = activeSaves.current.get(studentId)
    if (activeSave) {
      const saved = await activeSave
      return saved && dirtyIds.current.has(studentId) ? saveRow(studentId) : saved
    }
    const student = rowsRef.current.find((item) => item.id === studentId)
    if (!student || !student.status) return false
    const version = editVersions.current.get(studentId) || 0
    setSavingIds((current) => current.includes(studentId) ? current : [...current, studentId])
    const operation = (async () => {
      try {
      const result = await saveRecords([{ studentId, status: student.status, scores: student.status === 'scored' ? student.scores : {} }])
      if (result.sheetId) setSheet((current) => ({ ...(current || {}), id: result.sheetId, status: 'in_progress' }))
      else setSheet((current) => current ? { ...current, status: 'in_progress' } : current)
      if (editVersions.current.get(studentId) === version) {
        dirtyIds.current.delete(studentId)
        setPendingIds((current) => current.filter((id) => id !== studentId))
      }
      setErrorMessage('')
      return true
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not autosave this draft.')
      return false
    } finally {
      setSavingIds((current) => current.filter((id) => id !== studentId))
    }
    })()
    activeSaves.current.set(studentId, operation)
    const saved = await operation
    if (activeSaves.current.get(studentId) === operation) activeSaves.current.delete(studentId)
    return saved && dirtyIds.current.has(studentId) ? saveRow(studentId) : saved
  }

  const updateStudent = (studentId: string, update: (student: ResultStudent) => ResultStudent) => {
    const nextRows = rowsRef.current.map((student) => student.id === studentId ? update(student) : student)
    rowsRef.current = nextRows
    setStudents(nextRows)
    dirtyIds.current.add(studentId)
    editVersions.current.set(studentId, (editVersions.current.get(studentId) || 0) + 1)
    setPendingIds((current) => current.includes(studentId) ? current : [...current, studentId])
    const previousTimer = timers.current.get(studentId)
    if (previousTimer) clearTimeout(previousTimer)
    timers.current.set(studentId, setTimeout(() => {
      timers.current.delete(studentId)
      void saveRow(studentId)
    }, 500))
  }

  const flushDrafts = async () => {
    const ids = [...dirtyIds.current]
    for (const id of ids) {
      const timer = timers.current.get(id)
      if (timer) clearTimeout(timer)
      timers.current.delete(id)
    }
    await Promise.all(ids.map((id) => saveRow(id)))
    return dirtyIds.current.size === 0
  }

  const submitResults = async () => {
    if (!sheet?.id) { showNotice('Enter or upload scores before submitting.'); return }
    if (!await flushDrafts()) return
    if (!window.confirm('Submit these results? Scores will be locked until an administrator unlocks them.')) return
    try {
      const path = isInvitation
        ? `/sms/result-invitations/${encodeURIComponent(inviteToken || '')}/submit`
        : `/sms/result-entry/${encodeURIComponent(sheet.id)}/submit`
      await request(path, { method: 'POST' })
      setSheet((current) => current ? { ...current, status: 'submitted' } : current)
      showNotice('Results submitted and locked.')
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Could not submit results.')
    }
  }

  const unlockResults = async () => {
    if (!sheet?.id || !window.confirm('Unlock this submitted result sheet? All later changes will be recorded in the audit history.')) return
    try {
      await request(`/sms/result-entry/${encodeURIComponent(sheet.id)}/unlock`, { method: 'POST' })
      setSheet((current) => current ? { ...current, status: 'in_progress' } : current)
      showNotice('Result sheet unlocked. Changes will be audited.')
    } catch (error) { setErrorMessage(error instanceof Error ? error.message : 'Could not unlock this sheet.') }
  }

  const downloadTemplate = () => {
    const headers = ['Admission number', 'Surname', 'First name', 'Status', ...components.map((item) => item.name)]
    const rows = students.map((student) => [student.admissionNumber, student.surname, student.firstName, 'scored', ...components.map(() => '')])
    const csv = `\uFEFF${[headers, ...rows].map((row) => row.map((value) => csvCell(String(value))).join(',')).join('\r\n')}`
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    link.download = `${className}-${section}-${subject}-results.csv`.replace(/[\\/:*?"<>|]/g, '-')
    link.click()
    URL.revokeObjectURL(link.href)
  }

  const previewCsv = async (file?: File) => {
    if (!file) return
    setBulkFile(file.name)
    setErrorMessage('')
    try {
      const csvRows = parseCsv(await file.text())
      if (csvRows.length < 2) throw new Error('Add at least one student row under the header.')
      const headers = csvRows[0].map((header) => header.trim().toLowerCase())
      const admissionIndex = headers.indexOf('admission number')
      const statusIndex = headers.indexOf('status')
      const componentIndexes = components.map((component) => headers.indexOf(component.name.toLowerCase()))
      if (admissionIndex < 0 || statusIndex < 0 || componentIndexes.some((index) => index < 0)) {
        throw new Error('Use the downloaded template headers, including Admission number, Status, and each score component.')
      }
      const byAdmission = new Map(students.map((student) => [student.admissionNumber.toLowerCase(), student]))
      const seen = new Set<string>()
      const rowsPreview = csvRows.slice(1).map((cells, index): PreviewRow => {
        const admission = (cells[admissionIndex] || '').trim().toLowerCase()
        const student = byAdmission.get(admission)
        const errors: string[] = []
        if (!admission || !student) errors.push('Admission number not found in this class.')
        if (admission && seen.has(admission)) errors.push('Duplicate student row.')
        if (admission) seen.add(admission)
        const rawStatus = (cells[statusIndex] || 'scored').trim().toLowerCase() || 'scored'
        if (!['scored', 'absent', 'exempt'].includes(rawStatus)) errors.push('Status must be scored, absent, or exempt.')
        const scores: Record<string, number | null> = {}
        components.forEach((component, componentIndex) => {
          const value = (cells[componentIndexes[componentIndex]] || '').trim()
          if (value === '') scores[component.name] = null
          else if (!Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > component.weight) {
            errors.push(`${component.name} must be between 0 and ${component.weight}.`)
          } else scores[component.name] = Number(value)
          if (rawStatus !== 'scored' && value !== '') errors.push('Absent or exempt rows must not contain scores.')
        })
        return {
          rowNumber: index + 2,
          studentName: student ? `${student.surname}, ${student.firstName}` : admission || 'Unknown student',
          values: [rawStatus, ...components.map((component) => String(scores[component.name] ?? ''))],
          record: student && !errors.length ? { studentId: student.id, status: rawStatus as ResultStatus, scores: rawStatus === 'scored' ? scores : {} } : null,
          errors
        }
      })
      setPreview(rowsPreview)
    } catch (error) {
      setPreview([])
      setErrorMessage(error instanceof Error ? error.message : 'Could not read the CSV file.')
    }
  }

  const savePreview = async () => {
    const validRecords = preview.flatMap((item) => item.record ? [item.record] : [])
    if (!validRecords.length) { showNotice('There are no valid rows to save.'); return }
    if (!await flushDrafts()) return
    try {
      const result = await saveRecords(validRecords)
      if (result.sheetId) setSheet((current) => ({ ...(current || {}), id: result.sheetId, status: 'in_progress' }))
      else setSheet((current) => current ? { ...current, status: 'in_progress' } : current)
      const changed = new Map(validRecords.map((record) => [record.studentId, record]))
      const next = rowsRef.current.map((student) => {
        const record = changed.get(student.id)
        return record ? { ...student, status: record.status, scores: record.scores } : student
      })
      rowsRef.current = next
      setStudents(next)
      setPreview([])
      showNotice(`${validRecords.length} valid result row${validRecords.length === 1 ? '' : 's'} saved as drafts.`)
    } catch (error) { setErrorMessage(error instanceof Error ? error.message : 'Could not save the import.') }
  }

  const loadProgress = async () => {
    if (!sessionId || !termId) { showNotice('Choose a session and term first.'); return }
    try {
      const params = new URLSearchParams({ sessionId, termId })
      const data = await request(`/sms/result-progress?${params}`)
      setProgress(data.progress || [])
      setShowProgress(true)
    } catch (error) { setErrorMessage(error instanceof Error ? error.message : 'Could not load result progress.') }
  }

  const createInvite = async () => {
    const selectedTeacher = teachers.find((teacher) => teacher.id === teacherId)
    const chosenName = selectedTeacher?.name || teacherName.trim()
    if (!chosenName) { showNotice('Choose a teacher or enter the invited teacher’s name.'); return }
    try {
      const result = await request('/sms/result-invitations', {
        method: 'POST',
        body: JSON.stringify({ sessionId, termId, className, section, subject, teacherId, teacherName: chosenName, expiresInHours })
      })
      const link = String(result.link || '')
      const loopback = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname)
      const base = /^https?:$/.test(window.location.protocol) && !loopback
        ? window.location.origin
        : /^https?:/.test(API_BASE) ? API_BASE : ''
      setNewInviteLink(/^https?:\/\//.test(link) ? link : base ? `${base}${link}` : link)
      setSheet((current) => ({ ...(current || {}), id: result.sheetId, status: current?.status || 'not_started' }))
      await loadInvites(result.sheetId)
      showNotice('Secure result-entry link created. Share it only with this teacher.')
    } catch (error) { setErrorMessage(error instanceof Error ? error.message : 'Could not create the invitation.') }
  }

  const revokeInvite = async (inviteId: string) => {
    if (!window.confirm('Revoke this result-entry link now?')) return
    try {
      await request(`/sms/result-invitations/${encodeURIComponent(inviteId)}`, { method: 'DELETE' })
      setInvites((current) => current.map((invite) => invite.id === inviteId ? { ...invite, revokedAt: new Date().toISOString() } : invite))
    } catch (error) { setErrorMessage(error instanceof Error ? error.message : 'Could not revoke the invitation.') }
  }

  const loadAudit = async () => {
    if (!sheet?.id) return
    try {
      const data = await request(`/sms/result-entry/${encodeURIComponent(sheet.id)}/audit`)
      setAudit(data.audit || [])
      setAuditVisible(true)
    } catch (error) { setErrorMessage(error instanceof Error ? error.message : 'Could not load the audit history.') }
  }

  const copyInvite = async () => {
    try { await navigator.clipboard.writeText(newInviteLink); showNotice('Invitation link copied.') }
    catch { showNotice('Copy failed. Select and copy the invitation link manually.') }
  }

  if (isInvitation && errorMessage && !students.length) {
    return <main className="sms-invitation-page"><section className="panel"><h1>Subject result entry</h1><p role="alert">{errorMessage}</p></section></main>
  }

  return (
    <section className={`panel sms-entry-panel sms-results-panel${isInvitation ? ' sms-invitation-panel' : ''}`}>
      {isInvitation ? <header className="sms-results-title"><div><p className="eyebrow">TIMPRIEST EDU · School Management System</p><h1>Subject result entry</h1><p>{teacherName || 'Invited teacher'} · {className} {section} · {subject} · {periodLabel}</p></div></header>
        : <div className="sms-results-title"><div><h2>Enter term results</h2><p>Scores save automatically as drafts. Component limits follow the school’s score settings.</p></div>{role === 'Admin' && <button className="secondary-button" type="button" onClick={() => void loadProgress()}>{showProgress ? 'Refresh progress' : 'View class progress'}</button>}</div>}

      {!isInvitation && <div className="sms-record-controls">
        <label>Session<select disabled={pendingIds.length > 0 || savingIds.length > 0} value={sessionId} onChange={(event) => {
          const nextSession = sessions.find((item) => item.id === event.target.value)
          setSessionId(event.target.value); setTermId(nextSession?.terms.find((item) => item.current)?.id || nextSession?.terms[0]?.id || '')
          setSheet(null); setStudents([])
        }}><option value="">Select session</option>{sessions.map((item) => <option value={item.id} key={item.id}>{item.name}{item.current ? ' · Current' : ''}</option>)}</select></label>
        <label>Term<select disabled={pendingIds.length > 0 || savingIds.length > 0} value={termId} onChange={(event) => { setTermId(event.target.value); setSheet(null); setStudents([]) }}><option value="">Select term</option>{terms.map((item) => <option value={item.id} key={item.id}>{item.name}{item.current ? ' · Current' : ''}</option>)}</select></label>
        <label>Class<select disabled={pendingIds.length > 0 || savingIds.length > 0} value={className} onChange={(event) => { setClassName(event.target.value); setSection(''); setSubject(''); setSheet(null); setStudents([]) }}><option value="">Select class</option>{classOptions.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>Section<select disabled={pendingIds.length > 0 || savingIds.length > 0} value={section} onChange={(event) => { setSection(event.target.value); setSubject(''); setSheet(null); setStudents([]) }}><option value="">Select section</option>{sectionOptions.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>Subject<select disabled={pendingIds.length > 0 || savingIds.length > 0} value={subject} onChange={(event) => { setSubject(event.target.value); setSheet(null); setStudents([]) }}><option value="">Select subject</option>{subjectOptions.map((item) => <option key={item}>{item}</option>)}</select></label>
        <button className="secondary-button" type="button" disabled={loading || pendingIds.length > 0 || savingIds.length > 0} onClick={() => void loadResult()}>{loading ? 'Loading...' : 'Load students'}</button>
      </div>}

      {isInvitation && <p className="sms-score-help">This link is restricted to this subject and class{inviteExpiresAt ? ` and expires ${new Date(inviteExpiresAt).toLocaleString()}` : ''}.</p>}
      {errorMessage && <p className="sms-result-error" role="alert">{errorMessage}</p>}

      {showProgress && role === 'Admin' && <section className="sms-progress-section"><h3>Submission progress</h3><div className="sms-result-table-wrap"><table className="sms-result-table"><thead><tr><th>Class</th><th>Subject</th><th>Teacher / action needed</th><th>Status</th><th></th></tr></thead><tbody>
        {progress.map((item) => <tr key={`${item.className}-${item.section}-${item.subject}`}><td>{item.className} {item.section}</td><td>{item.subject}</td><td>{item.teachers.map((teacher) => `${teacher.name}${item.status === 'submitted' ? '' : ' · owes scores'}`).join(', ') || 'No teacher assigned'}</td><td><span className={`sms-result-status status-${item.status}`}>{formatStatus(item.status)}</span></td><td><button className="secondary-button" type="button" onClick={() => { setShowProgress(false); void loadResult(item) }}>Open</button></td></tr>)}
      </tbody></table></div>{progress.length === 0 && <p>No class subjects are set up yet.</p>}</section>}

      {students.length > 0 && !showProgress && <>
        <div className="sms-result-toolbar">
          <span className={`sms-result-status status-${sheet?.published ? 'submitted' : sheet?.status || 'not_started'}`}>
            {sheet?.published ? 'Published · scores locked' : formatStatus(sheet?.status || 'not_started')}
          </span>
          {sheet?.published && <span className="sms-score-help">Unlock the term from Report Cards before making any changes.</span>}
          <div className="sms-result-actions">
            {pendingIds.length > 0 && <button className="secondary-button" type="button" disabled={savingIds.length > 0} onClick={() => void flushDrafts()}>Retry pending saves ({pendingIds.length})</button>}
            {!isInvitation && <><button className="secondary-button" type="button" disabled={isLocked} onClick={downloadTemplate}>Download CSV template</button>
              <label className="secondary-button sms-file-button">Preview CSV<input type="file" accept=".csv,text/csv" disabled={isLocked || pendingIds.length > 0 || savingIds.length > 0} onChange={(event) => void previewCsv(event.target.files?.[0])} /></label></>}
            {sheet?.status === 'submitted' && !sheet.published && role === 'Admin' && <button className="secondary-button" type="button" onClick={() => void unlockResults()}>Unlock results</button>}
            {role === 'Admin' && sheet?.id && <button className="secondary-button" type="button" onClick={() => void loadAudit()}>Change history</button>}
            <button className="primary-button" type="button" disabled={isLocked || savingIds.length > 0} onClick={() => void submitResults()}>Submit results</button>
          </div>
        </div>

        {bulkFile && <p className="sms-score-help">CSV selected: {bulkFile}. Review the preview below before saving.</p>}
        <div className="sms-result-table-wrap"><table className="sms-result-table"><thead><tr>
          <th>Student</th>{components.map((component) => <th key={component.name}>{component.name}<small> / {component.weight}</small></th>)}<th>Mark as</th><th>Total</th><th>Draft</th>
        </tr></thead><tbody>
          {students.map((student) => {
            const complete = components.every((component) => student.scores[component.name] != null)
            const total = complete ? Object.values(student.scores).reduce<number>((sum, score) => sum + (Number(score) || 0), 0) : null
            return <tr key={student.id}>
              <td><strong>{student.surname}, {student.firstName} {student.otherNames}</strong><small>{student.admissionNumber}</small></td>
              {components.map((component) => <td key={component.name}><input aria-label={`${student.firstName} ${component.name}`} type="number" min="0" max={component.weight} step="0.5"
                disabled={isLocked || student.status !== 'scored'} value={student.scores[component.name] ?? ''}
                onChange={(event) => updateStudent(student.id, (current) => ({ ...current, status: 'scored', scores: { ...current.scores, [component.name]: event.target.value === '' ? null : Number(event.target.value) } }))} /></td>)}
              <td><select disabled={isLocked} value={student.status} onChange={(event) => updateStudent(student.id, (current) => ({
                ...current, status: event.target.value as ResultStatus, scores: event.target.value === 'scored' ? current.scores : {}
              }))}><option value="scored">Scored</option><option value="absent">Absent</option><option value="exempt">Exempt</option></select></td>
              <td>{student.status === 'scored' ? total ?? '—' : student.status === 'absent' ? 'Absent' : 'Exempt'}</td>
              <td className="sms-draft-state">{savingIds.includes(student.id) ? 'Saving…' : pendingIds.includes(student.id) ? 'Pending' : 'Saved'}</td>
            </tr>
          })}
        </tbody></table></div>

        {preview.length > 0 && <section className="sms-import-preview"><h3>Import preview: {preview.filter((item) => item.record).length} valid · {preview.filter((item) => item.errors.length).length} with errors</h3>
          <div className="sms-result-table-wrap"><table className="sms-result-table"><thead><tr><th>CSV row</th><th>Student</th><th>Status</th>{components.map((component) => <th key={component.name}>{component.name}</th>)}<th>Validation</th></tr></thead>
            <tbody>{preview.map((item) => <tr key={item.rowNumber} className={item.errors.length ? 'has-error' : ''}><td>{item.rowNumber}</td><td>{item.studentName}</td>{item.values.map((value, index) => <td key={`${item.rowNumber}-${index}`}>{value || '—'}</td>)}<td>{item.errors.join(' ') || 'Ready to save'}</td></tr>)}</tbody></table></div>
          <button className="primary-button" type="button" disabled={isLocked || !preview.some((item) => item.record)} onClick={() => void savePreview()}>Save valid rows as drafts</button>
        </section>}

        {role === 'Admin' && !isInvitation && <section className="sms-invite-panel"><h3>Invite a subject teacher</h3><p>Each link grants access to this sheet only and expires automatically. Regenerating a teacher’s link revokes their earlier link.</p>
          <div className="sms-record-controls"><label>Teacher account<select value={teacherId} onChange={(event) => { setTeacherId(event.target.value); setTeacherName('') }}><option value="">External teacher / no account</option>{teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select></label>
            {!teacherId && <label>Teacher name<input value={teacherName} onChange={(event) => setTeacherName(event.target.value)} placeholder="Name on the invitation" /></label>}
            <label>Expires in hours<input type="number" min="1" max="720" value={expiresInHours} onChange={(event) => setExpiresInHours(Number(event.target.value))} /></label>
            <button className="secondary-button" type="button" disabled={isLocked} onClick={() => void createInvite()}>Generate secure link</button></div>
          {newInviteLink && <div className="sms-invite-link"><label>Share this link with the named teacher<input readOnly value={newInviteLink} onFocus={(event) => event.currentTarget.select()} /></label><button className="secondary-button" type="button" onClick={() => void copyInvite()}>Copy link</button></div>}
          {invites.length > 0 && <div className="sms-assignment-list">{invites.map((invite) => <div key={invite.id}><span><strong>{invite.teacherName}</strong><small>{invite.revokedAt ? 'Revoked' : invite.expired ? 'Expired' : `Expires ${new Date(invite.expiresAt).toLocaleString()}`}</small></span>{!invite.revokedAt && !invite.expired && <button className="secondary-button" type="button" onClick={() => void revokeInvite(invite.id)}>Revoke</button>}</div>)}</div>}
        </section>}
      </>}

      {auditVisible && <section className="sms-audit-panel"><div className="sms-results-title"><h3>Result change history</h3><button className="secondary-button" type="button" onClick={() => setAuditVisible(false)}>Close</button></div>
        <div className="sms-assignment-list">{audit.map((item, index) => <div key={`${item.createdAt}-${index}`}><span><strong>{item.actorName} · {item.action}</strong><small>{item.studentId ? students.find((student) => student.id === item.studentId)?.admissionNumber || item.studentId : 'Subject sheet'} · {new Date(item.createdAt).toLocaleString()}</small>
          {(item.beforeJson || item.afterJson) && <small>{item.beforeJson || 'No previous entry'} → {item.afterJson || 'Entry removed'}</small>}</span></div>)}</div>
      </section>}
    </section>
  )
}
