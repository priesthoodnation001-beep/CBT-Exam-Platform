import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { API_BASE } from './apiBase'

type Term = { id: string; name: string; startDate: string; endDate: string; resumptionDate: string; current: boolean }
type Session = { id: string; name: string; current: boolean; terms: Term[] }
type SchoolClass = { id: string; className: string; arm: string; classTeacherId: string; classTeacherName: string | null; studentCount: number }
type Subject = { id: string; name: string; compulsory: number }
type ClassSubject = { id: string; className: string; section: string; subject: string }
type Teacher = { id: string; name: string }
type Student = { id: string; surname: string; firstName: string; otherNames: string; admissionNumber: string; className: string; section: string; status: string }
type GradeBand = { grade: string; minimum: number; maximum: number; remark: string }
type ScoreComponent = { name: string; kind: 'continuous' | 'exam'; weight: number }
type Snapshot = {
  profile: { schoolName: string; motto: string; address: string; phone: string; email: string; principalName: string; logo: string; principalSignature: string; schoolStamp: string }
  sessions: Session[]
  classes: SchoolClass[]
  subjects: Subject[]
  classSubjects: ClassSubject[]
  assignments: { id: string; teacherId: string; teacherName: string; className: string; section: string; subject: string }[]
  teachers: Teacher[]
  students: Student[]
  settings: { academicYear: string; terms: string[]; currentTerm: string; scoreComponents: ScoreComponent[]; gradeBands: GradeBand[] }
  checklist: { key: string; label: string; done: boolean }[]
}

const emptyProfile: Snapshot['profile'] = { schoolName: '', motto: '', address: '', phone: '', email: '', principalName: '', logo: '', principalSignature: '', schoolStamp: '' }
async function imageData(file: File) {
  if (file.size > 350 * 1024) throw new Error('Each image must be smaller than 350 KB.')
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read the selected image.'))
    reader.onerror = () => reject(new Error('Could not read the selected image.'))
    reader.readAsDataURL(file)
  })
}

function useSetup(token: string | null, showNotice: (message: string) => void) {
  const [data, setData] = useState<Snapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const request = useCallback(async (path: string, options: RequestInit = {}) => {
    const response = await fetch(`${API_BASE}/api${path}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(options.headers || {}) }
    })
    const body = response.status === 204 ? {} : await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || 'Request failed.')
    return body
  }, [token])
  const reload = useCallback(async () => {
    const result = await request('/sms/setup')
    setData(result)
    return result as Snapshot
  }, [request])
  useEffect(() => {
    void reload().catch((error) => showNotice(error instanceof Error ? error.message : 'Could not load school setup.'))
  }, [reload, showNotice])
  const perform = async (action: () => Promise<void>, success: string) => {
    setBusy(true)
    try { await action(); await reload(); showNotice(success) }
    catch (error) { showNotice(error instanceof Error ? error.message : 'Could not save school setup.') }
    finally { setBusy(false) }
  }
  return { data, busy, request, reload, perform }
}

export function SetupChecklist({ token, onOpen, showNotice }: { token: string | null; onOpen: () => void; showNotice: (message: string) => void }) {
  const { data } = useSetup(token, showNotice)
  if (!data) return null
  const completed = data.checklist.filter((item) => item.done).length
  return <section className="panel sms-checklist">
    <div className="sms-setup-section-heading"><div><h2>School setup</h2><p>{completed} of {data.checklist.length} setup steps complete</p></div><button className="secondary-button" type="button" onClick={onOpen}>Continue setup</button></div>
    <div className="sms-checklist-items">{data.checklist.map((item) => <div key={item.key} className={item.done ? 'is-done' : ''}><span aria-hidden="true">{item.done ? '✓' : '○'}</span>{item.label}</div>)}</div>
  </section>
}

export default function SmsSetup({ token, showNotice }: { token: string | null; showNotice: (message: string) => void }) {
  const { data, busy, request, perform } = useSetup(token, showNotice)
  const [profile, setProfile] = useState(emptyProfile)
  const [scoreComponents, setScoreComponents] = useState<ScoreComponent[]>([])
  const [gradeBands, setGradeBands] = useState<GradeBand[]>([])
  const [newSessionName, setNewSessionName] = useState('')
  const [termSessionId, setTermSessionId] = useState('')
  const [editingTerm, setEditingTerm] = useState<Term | null>(null)

  useEffect(() => {
    if (!data) return
    setProfile({ ...emptyProfile, ...data.profile })
    setScoreComponents(data.settings.scoreComponents || [])
    setGradeBands(data.settings.gradeBands || [])
  }, [data])
  useEffect(() => {
    if (!data) return
    const selectedExists = data.sessions.some((session) => session.id === termSessionId)
    if (!selectedExists) setTermSessionId(data.sessions.find((session) => session.current)?.id || data.sessions[0]?.id || '')
  }, [data, termSessionId])

  if (!data) return <div className="panel"><p>Loading school setup...</p></div>

  const saveProfile = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void perform(async () => {
      await request('/sms/profile', { method: 'PUT', body: JSON.stringify(profile) })
    }, 'School profile saved.')
  }
  const uploadImage = async (field: 'logo' | 'principalSignature' | 'schoolStamp', file?: File) => {
    if (!file) return
    try {
      const value = await imageData(file)
      setProfile((current) => ({ ...current, [field]: value }))
    }
    catch (error) { showNotice(error instanceof Error ? error.message : 'Could not read image.') }
  }
  const createSession = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    void perform(async () => {
      const created = await request('/sms/academic-sessions', { method: 'POST', body: JSON.stringify({ name: String(values.get('name') || '').trim(), current: values.get('current') === 'on' }) })
      setTermSessionId(created.id)
      form.reset()
      setNewSessionName('')
    }, 'Academic session created.')
  }
  const saveTerm = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const body = {
      sessionId: String(values.get('sessionId') || ''),
      name: String(values.get('name') || '').trim(),
      startDate: String(values.get('startDate') || ''),
      endDate: String(values.get('endDate') || ''),
      resumptionDate: String(values.get('resumptionDate') || '')
    }
    void perform(async () => {
      if (editingTerm) await request(`/sms/academic-terms/${editingTerm.id}`, { method: 'PUT', body: JSON.stringify(body) })
      else await request('/sms/academic-terms', { method: 'POST', body: JSON.stringify({ ...body, current: false }) })
      setEditingTerm(null)
    }, editingTerm ? 'Term dates updated.' : 'Term created.')
  }
  const setCurrent = (path: string, success: string) => void perform(async () => { await request(path, { method: 'PUT' }) }, success)
  const deleteRecord = (path: string, label: string) => {
    if (!window.confirm(`Delete ${label}?`)) return
    void perform(async () => { await request(path, { method: 'DELETE' }) }, `${label} deleted.`)
  }
  const addClass = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    void perform(async () => {
      await request('/sms/classes', { method: 'POST', body: JSON.stringify({ className: values.get('className'), arm: values.get('arm'), classTeacherId: values.get('classTeacherId') }) })
      form.reset()
    }, 'Class added.')
  }
  const linkStudent = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const classId = String(values.get('classId') || '')
    void perform(async () => { await request(`/sms/classes/${classId}/students`, { method: 'POST', body: JSON.stringify({ studentId: values.get('studentId') }) }) }, 'Student linked to class.')
  }
  const addSubject = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    void perform(async () => {
      await request('/sms/subjects', { method: 'POST', body: JSON.stringify({ name: values.get('name'), compulsory: values.get('compulsory') === 'on' }) })
      form.reset()
    }, 'Subject added.')
  }
  const assignSubject = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const classId = String(values.get('classId') || '')
    void perform(async () => { await request(`/sms/classes/${classId}/subjects`, { method: 'POST', body: JSON.stringify({ subjectId: values.get('subjectId') }) }) }, 'Subject assigned to class.')
  }
  const assignTeacher = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const mapping = data.classSubjects.find((item) => item.id === values.get('classSubjectId'))
    if (!mapping) { showNotice('Choose a subject assigned to a class.'); return }
    void perform(async () => {
      await request('/sms/assignments', { method: 'POST', body: JSON.stringify({ teacherId: values.get('teacherId'), className: mapping.className, section: mapping.section, subject: mapping.subject }) })
    }, 'Teacher assignment saved.')
  }
  const removeAssignment = (assignment: Snapshot['assignments'][number]) => {
    if (!window.confirm(`Remove ${assignment.teacherName}'s ${assignment.subject} assignment for ${assignment.className} ${assignment.section}?`)) return
    void perform(async () => { await request(`/sms/assignments/${assignment.id}`, { method: 'DELETE' }) }, 'Teacher assignment removed.')
  }
  const saveGrading = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const settings = data.settings
    void perform(async () => {
      await request('/sms/settings', { method: 'PUT', body: JSON.stringify({
        academicYear: settings.academicYear, terms: settings.terms, currentTerm: settings.currentTerm,
        scoreComponents, gradeBands,
        caWeight: scoreComponents.filter((item) => item.kind === 'continuous').reduce((total, item) => total + Number(item.weight), 0),
        examWeight: scoreComponents.filter((item) => item.kind === 'exam').reduce((total, item) => total + Number(item.weight), 0)
      }) })
    }, 'Score and grading settings saved.')
  }
  const editClassTeacher = (event: FormEvent<HTMLFormElement>, item: SchoolClass) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    void perform(async () => { await request(`/sms/classes/${item.id}`, { method: 'PUT', body: JSON.stringify({ classTeacherId: values.get('classTeacherId') }) }) }, 'Class teacher updated.')
  }
  const addComponent = () => setScoreComponents((current) => [...current, { name: '', kind: 'continuous', weight: 0 }])
  const addGrade = () => setGradeBands((current) => [...current, { grade: '', minimum: 0, maximum: 0, remark: '' }])

  return <div className="sms-setup-sections">
    <form className="form-panel" onSubmit={saveProfile}>
      <h2>School profile</h2><p className="sms-setup-help">These details and images can be used on report cards.</p>
      <div className="form-grid">
        <label>School name<input required maxLength={200} value={profile.schoolName} onChange={(event) => setProfile({ ...profile, schoolName: event.target.value })} /></label>
        <label>Motto<input maxLength={200} value={profile.motto} onChange={(event) => setProfile({ ...profile, motto: event.target.value })} /></label>
        <label>Phone<input required maxLength={40} value={profile.phone} onChange={(event) => setProfile({ ...profile, phone: event.target.value })} /></label>
        <label>Email<input type="email" maxLength={200} value={profile.email} onChange={(event) => setProfile({ ...profile, email: event.target.value })} /></label>
        <label>Principal's name<input required maxLength={200} value={profile.principalName} onChange={(event) => setProfile({ ...profile, principalName: event.target.value })} /></label>
        <label className="wide-field">Address<textarea required maxLength={500} rows={2} value={profile.address} onChange={(event) => setProfile({ ...profile, address: event.target.value })} /></label>
        {([
          ['logo', 'School logo'],
          ['principalSignature', 'Principal signature'],
          ['schoolStamp', 'School stamp']
        ] as const).map(([field, label]) => <div className="sms-image-field" key={field}><label>{label} (JPEG, PNG or WebP, max 350 KB)<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void uploadImage(field, event.target.files?.[0])} /></label>{profile[field] && <span className="sms-image-preview"><img src={profile[field]} alt={`${label} preview`} /><button className="text-button" type="button" onClick={() => setProfile({ ...profile, [field]: '' })}>Remove</button></span>}</div>)}
      </div>
      <div className="form-actions"><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save school profile'}</button></div>
    </form>

    <section className="panel">
      <h2>Academic sessions and terms</h2><p className="sms-setup-help">Set one current session and term. Sessions with attendance or scores cannot be deleted.</p>
      <form className="sms-inline-form" onSubmit={createSession}>
        <label>New session<input name="name" required pattern="\d{4}/\d{4}" placeholder="2026/2027" value={newSessionName} onChange={(event) => setNewSessionName(event.target.value)} /></label>
        <label className="sms-checkbox"><input type="checkbox" name="current" /> Make current session</label>
        <button className="primary-button" disabled={busy}>Add session</button>
      </form>
      <form className="sms-inline-form sms-term-form" onSubmit={saveTerm}>
        <label>Session<select name="sessionId" required value={editingTerm?.id ? data.sessions.find((session) => session.terms.some((term) => term.id === editingTerm.id))?.id || termSessionId : termSessionId} onChange={(event) => setTermSessionId(event.target.value)}>{data.sessions.map((session) => <option key={session.id} value={session.id}>{session.name}{session.current ? ' (current)' : ''}</option>)}</select></label>
        <label>Term name<input name="name" required maxLength={50} defaultValue={editingTerm?.name || ''} key={editingTerm?.id || 'new-term'} /></label>
        <label>Start date<input name="startDate" type="date" required defaultValue={editingTerm?.startDate || ''} key={`${editingTerm?.id || 'new'}-start`} /></label>
        <label>End date<input name="endDate" type="date" required defaultValue={editingTerm?.endDate || ''} key={`${editingTerm?.id || 'new'}-end`} /></label>
        <label>Next term resumption<input name="resumptionDate" type="date" defaultValue={editingTerm?.resumptionDate || ''} key={`${editingTerm?.id || 'new'}-resume`} /></label>
        <button className="primary-button" disabled={busy}>{editingTerm ? 'Save term dates' : 'Add term'}</button>
        {editingTerm && <button className="secondary-button" type="button" onClick={() => setEditingTerm(null)}>Cancel edit</button>}
      </form>
      <div className="sms-setup-records">{data.sessions.map((session) => <article key={session.id}>
        <div className="sms-setup-section-heading"><strong>{session.name} {session.current && <span className="sms-current-badge">Current</span>}</strong><div>{!session.current && <button className="text-button" type="button" onClick={() => setCurrent(`/sms/academic-sessions/${session.id}/current`, 'Current session changed.')}>Make current</button>}<button className="text-button sms-danger-link" type="button" onClick={() => deleteRecord(`/sms/academic-sessions/${session.id}`, `session ${session.name}`)}>Delete</button></div></div>
        {session.terms.map((term) => <div className="sms-term-row" key={term.id}><span><strong>{term.name}</strong><small>{term.startDate} – {term.endDate}{term.resumptionDate ? ` · Resumes ${term.resumptionDate}` : ''}</small></span><div>{term.current ? <span className="sms-current-badge">Current</span> : <button className="text-button" type="button" onClick={() => setCurrent(`/sms/academic-terms/${term.id}/current`, 'Current term changed.')}>Make current</button>}<button className="text-button" type="button" onClick={() => { setEditingTerm(term); setTermSessionId(session.id) }}>Edit dates</button><button className="text-button sms-danger-link" type="button" onClick={() => deleteRecord(`/sms/academic-terms/${term.id}`, `term ${term.name}`)}>Delete</button></div></div>)}
      </article>)}</div>
    </section>

    <section className="panel">
      <h2>Classes, arms and students</h2><p className="sms-setup-help">A class without an arm uses the General section for student and score records.</p>
      <form className="sms-inline-form" onSubmit={addClass}>
        <label>Class name<input name="className" required maxLength={80} placeholder="JSS 1" /></label>
        <label>Arm (optional)<input name="arm" maxLength={50} placeholder="A" /></label>
        <label>Class teacher<select name="classTeacherId" required defaultValue=""><option value="" disabled>Choose teacher</option>{data.teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select></label>
        <button className="primary-button" disabled={busy}>Add class</button>
      </form>
      <form className="sms-inline-form" onSubmit={linkStudent}>
        <label>Link active student<select name="studentId" required defaultValue=""><option value="" disabled>Choose student</option>{data.students.filter((student) => student.status === 'active').map((student) => <option key={student.id} value={student.id}>{student.surname}, {student.firstName} {student.otherNames} · {student.admissionNumber}</option>)}</select></label>
        <label>Class and arm<select name="classId" required defaultValue=""><option value="" disabled>Choose class</option>{data.classes.map((item) => <option key={item.id} value={item.id}>{item.className}{item.arm ? ` ${item.arm}` : ''}</option>)}</select></label>
        <button className="secondary-button" disabled={busy}>Link student</button>
      </form>
      <div className="sms-setup-records">{data.classes.map((item) => <article key={item.id}>
        <div className="sms-setup-section-heading"><strong>{item.className}{item.arm ? ` ${item.arm}` : ''} <small>{item.studentCount} active students</small></strong></div>
        <form className="sms-inline-form sms-teacher-inline" onSubmit={(event) => editClassTeacher(event, item)}>
          <label>Class teacher<select name="classTeacherId" defaultValue={item.classTeacherId}><option value="">Unassigned</option>{data.teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select></label>
          <button className="text-button" disabled={busy}>Save teacher</button>
        </form>
      </article>)}</div>
    </section>

    <section className="panel">
      <h2>Subjects and teacher assignments</h2><p className="sms-setup-help">Assign each subject to a class before assigning its teacher.</p>
      <div className="sms-setup-two-col">
        <form className="sms-inline-form" onSubmit={addSubject}>
          <label>Subject name<input name="name" required maxLength={100} placeholder="Mathematics" /></label>
          <label className="sms-checkbox"><input type="checkbox" name="compulsory" defaultChecked /> Compulsory subject</label>
          <button className="primary-button" disabled={busy}>Add subject</button>
        </form>
        <form className="sms-inline-form" onSubmit={assignSubject}>
          <label>Class and arm<select name="classId" required defaultValue=""><option value="" disabled>Choose class</option>{data.classes.map((item) => <option key={item.id} value={item.id}>{item.className}{item.arm ? ` ${item.arm}` : ''}</option>)}</select></label>
          <label>Subject<select name="subjectId" required defaultValue=""><option value="" disabled>Choose subject</option>{data.subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name} · {subject.compulsory ? 'Compulsory' : 'Optional'}</option>)}</select></label>
          <button className="secondary-button" disabled={busy}>Assign to class</button>
        </form>
      </div>
      <div className="sms-subject-tags">{data.subjects.map((subject) => <span key={subject.id}>{subject.name} · {subject.compulsory ? 'Compulsory' : 'Optional'}</span>)}</div>
      <form className="sms-inline-form" onSubmit={assignTeacher}>
        <label>Class subject<select name="classSubjectId" required defaultValue=""><option value="" disabled>Choose class subject</option>{data.classSubjects.map((item) => <option key={item.id} value={item.id}>{item.className} {item.section} · {item.subject}</option>)}</select></label>
        <label>Teacher<select name="teacherId" required defaultValue=""><option value="" disabled>Choose teacher</option>{data.teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.name}</option>)}</select></label>
        <button className="primary-button" disabled={busy}>Assign teacher</button>
      </form>
      <div className="sms-assignment-list">{data.assignments.map((item) => <div key={item.id}><span><strong>{item.teacherName}</strong><small>{item.className} {item.section} · {item.subject}</small></span><button className="text-button sms-danger-link" type="button" disabled={busy} onClick={() => removeAssignment(item)}>Remove</button></div>)}</div>
    </section>

    <form className="form-panel" onSubmit={saveGrading}>
      <h2>Score breakdown and grading scale</h2><p className="sms-setup-help">Weights must total 100. Grade ranges must cover every score from 0 to 100 without overlaps or gaps.</p>
      <div className="sms-editor-list">{scoreComponents.map((item, index) => <div className="sms-editor-row" key={`component-${index}`}>
        <label>Component<input required maxLength={40} value={item.name} onChange={(event) => setScoreComponents((current) => current.map((entry, i) => i === index ? { ...entry, name: event.target.value } : entry))} /></label>
        <label>Type<select value={item.kind} onChange={(event) => setScoreComponents((current) => current.map((entry, i) => i === index ? { ...entry, kind: event.target.value as ScoreComponent['kind'] } : entry))}><option value="continuous">Continuous assessment</option><option value="exam">Exam</option></select></label>
        <label>Weight (%)<input type="number" min="0" max="100" required value={item.weight} onChange={(event) => setScoreComponents((current) => current.map((entry, i) => i === index ? { ...entry, weight: Number(event.target.value) } : entry))} /></label>
        <button className="text-button sms-danger-link" type="button" onClick={() => setScoreComponents((current) => current.filter((_, i) => i !== index))}>Remove</button>
      </div>)}</div>
      <button className="secondary-button" type="button" onClick={addComponent}>Add score component</button>
      <div className="sms-grade-list">{gradeBands.map((band, index) => <div className="sms-editor-row" key={`grade-${index}`}>
        <label>Grade<input required maxLength={10} value={band.grade} onChange={(event) => setGradeBands((current) => current.map((entry, i) => i === index ? { ...entry, grade: event.target.value } : entry))} /></label>
        <label>Minimum score<input type="number" min="0" max="100" required value={band.minimum} onChange={(event) => setGradeBands((current) => current.map((entry, i) => i === index ? { ...entry, minimum: Number(event.target.value) } : entry))} /></label>
        <label>Maximum score<input type="number" min="0" max="100" required value={band.maximum} onChange={(event) => setGradeBands((current) => current.map((entry, i) => i === index ? { ...entry, maximum: Number(event.target.value) } : entry))} /></label>
        <label>Remark<input required maxLength={100} value={band.remark} onChange={(event) => setGradeBands((current) => current.map((entry, i) => i === index ? { ...entry, remark: event.target.value } : entry))} /></label>
        <button className="text-button sms-danger-link" type="button" onClick={() => setGradeBands((current) => current.filter((_, i) => i !== index))}>Remove</button>
      </div>)}</div>
      <button className="secondary-button" type="button" onClick={addGrade}>Add grade</button>
      <div className="form-actions"><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save score and grading settings'}</button></div>
    </form>
  </div>
}
