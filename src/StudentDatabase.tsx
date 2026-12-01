import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { API_BASE } from './apiBase'

type Student = {
  id: string; surname: string; firstName: string; otherNames: string; gender: string;
  dateOfBirth: string; admissionNumber: string; className: string; section: string;
  admissionDate: string; passportPhoto: string; guardianName: string; guardianPhone: string;
  guardianAddress: string; status: 'active' | 'graduated' | 'transferred' | 'withdrawn'
}
type ImportRow = Partial<Student> & { error?: string }

const csvColumns = 'surname,firstName,otherNames,gender,dateOfBirth,admissionNumber,className,section,admissionDate,passportPhoto,guardianName,guardianPhone,guardianAddress,status'
const SCHOOL_SECTIONS = ['Science', 'Art', 'Commercial']

function parseCsvLine(line: string) {
  const values: string[] = []
  let value = ''
  let quoted = false
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '"' && line[i + 1] === '"' && quoted) { value += '"'; i += 1 }
    else if (line[i] === '"') quoted = !quoted
    else if (line[i] === ',' && !quoted) { values.push(value.trim()); value = '' }
    else value += line[i]
  }
  values.push(value.trim())
  return values
}

export default function StudentDatabase({ token, showNotice, initialAction }: {
  token: string | null; showNotice: (message: string) => void
  initialAction?: { id: number; type: 'add' | 'import' } | null
}) {
  const [students, setStudents] = useState<Student[]>([])
  const [search, setSearch] = useState('')
  const [className, setClassName] = useState('')
  const [gender, setGender] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<Student | null>(null)
  const [viewing, setViewing] = useState<Student | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [passportPhoto, setPassportPhoto] = useState('')
  const [admissionFormat, setAdmissionFormat] = useState('{SCHOOL}-{YEAR}-{SEQ}')
  const [importRows, setImportRows] = useState<ImportRow[]>([])
  const importInput = useRef<HTMLInputElement>(null)
  const handledAction = useRef(0)
  const pageSize = 15

  const request = useCallback(async (path: string, options: RequestInit = {}) => {
    const response = await fetch(`${API_BASE}/api${path}`, { ...options, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(options.headers || {}) } })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || 'Request failed.')
    return body
  }, [token])
  const fetchStudents = useCallback(async () => {
    const params = new URLSearchParams()
    if (search) params.set('search', search)
    if (className) params.set('className', className)
    if (gender) params.set('gender', gender)
    if (status) params.set('status', status)
    return request(`/students?${params}`)
  }, [className, gender, request, search, status])
  const load = useCallback(async () => {
    const body = await fetchStudents()
    setStudents(body.students || [])
    setAdmissionFormat(body.admissionFormat || '{SCHOOL}-{YEAR}-{SEQ}')
  }, [fetchStudents])
  useEffect(() => {
    let active = true
    void fetchStudents().then((body) => {
      if (!active) return
      setStudents(body.students || [])
      setAdmissionFormat(body.admissionFormat || '{SCHOOL}-{YEAR}-{SEQ}')
    }).catch((error) => {
      if (active) showNotice(error instanceof Error ? error.message : 'Could not load students.')
    })
    return () => { active = false }
  }, [fetchStudents, showNotice])

  useEffect(() => {
    if (!initialAction || initialAction.id === handledAction.current) return
    handledAction.current = initialAction.id
    if (initialAction.type === 'add') {
      setEditing(null)
      setPassportPhoto('')
      setShowForm(true)
    } else importInput.current?.click()
  }, [initialAction])

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    const values = new FormData(event.currentTarget)
    const body = { ...Object.fromEntries(values.entries()), passportPhoto }
    setBusy(true)
    try {
      if (editing) await request(`/students/${editing.id}`, { method: 'PUT', body: JSON.stringify(body) })
      else await request('/students', { method: 'POST', body: JSON.stringify(body) })
      setEditing(null); setShowForm(false)
      showNotice(editing ? 'Student record updated.' : 'Student record added.')
      try { await load() }
      catch (error) { showNotice(error instanceof Error ? `Saved, but the list could not refresh: ${error.message}` : 'Saved, but the list could not refresh.') }
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not save student.') }
    finally { setBusy(false) }
  }

  const downloadTemplate = () => {
    const sample = `${csvColumns}\nDoe,John,A.,Male,2012-01-15,,SSS 1,Science,2026-09-01,,Jane Doe,08000000000,School address,active\n`
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob(['\ufeff' + sample], { type: 'text/csv;charset=utf-8' }))
    link.download = 'timpriest-student-template.csv'; link.click(); URL.revokeObjectURL(link.href)
  }

  const chooseImport = async (file?: File) => {
    if (!file) return
    const lines = (await file.text()).replace(/^\ufeff/, '').split(/\r?\n/).filter((line) => line.trim())
    if (lines.length < 2) { setImportRows([{ error: 'The file has no student rows.' }]); return }
    const headers = parseCsvLine(lines[0]).map((header) => header.trim())
    const expected = csvColumns.split(',')
    const missing = expected.filter((header) => !headers.includes(header))
    if (missing.length) { setImportRows([{ error: `Missing columns: ${missing.join(', ')}` }]); return }
    const seen = new Set<string>()
    setImportRows(lines.slice(1).map((line) => {
      const cells = parseCsvLine(line)
      const row = Object.fromEntries(headers.map((header, index) => [header, cells[index]?.trim() || ''])) as ImportRow
      let error = ''
      if (!row.surname || !row.firstName || !row.gender || !row.className || !row.section) error = 'Surname, first name, gender, class and section are required.'
      else if (!['Male', 'Female', 'Other'].includes(String(row.gender))) error = 'Gender must be Male, Female or Other.'
      else if (row.admissionNumber && seen.has(String(row.admissionNumber).toUpperCase())) error = 'Duplicate admission number in this file.'
      if (row.admissionNumber) seen.add(String(row.admissionNumber).toUpperCase())
      return { ...row, error: error || undefined }
    }))
  }

  const importStudents = async () => {
    setBusy(true)
    let created = 0
    const importBatchId = crypto.randomUUID()
    const failedRows = importRows.filter((row) => row.error)
    for (const row of importRows.filter((item) => !item.error)) {
      try {
        await request('/students', { method: 'POST', body: JSON.stringify({ ...row, importSource: 'bulk', importBatchId }) })
        created += 1
      } catch (error) {
        failedRows.push({ ...row, error: error instanceof Error ? error.message : 'Could not save this student.' })
      }
    }
    setImportRows(failedRows)
    try {
      await load()
      showNotice(`${created} student${created === 1 ? '' : 's'} imported.${failedRows.length ? ` ${failedRows.length} row${failedRows.length === 1 ? '' : 's'} need attention; see the messages below.` : ''}`)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Students were imported, but the list could not be refreshed.')
    } finally {
      setBusy(false)
    }
  }

  const exportList = () => {
    const columns = ['Surname', 'First name', 'Other names', 'Gender', 'Date of birth', 'Admission number', 'Class', 'Section', 'Admission date', 'Passport photo', 'Guardian name', 'Guardian phone', 'Guardian address', 'Status']
    const xmlEscape = (value: unknown) => String(value ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
    const xmlRow = (values: unknown[]) => `<Row>${values.map((value) => `<Cell><Data ss:Type="String">${xmlEscape(value)}</Data></Cell>`).join('')}</Row>`
    const dataRows = students.map((student) => xmlRow([
      student.surname, student.firstName, student.otherNames, student.gender, student.dateOfBirth,
      student.admissionNumber, student.className, student.section, student.admissionDate,
      student.passportPhoto.startsWith('data:image/') ? 'Photo stored' : student.passportPhoto,
      student.guardianName, student.guardianPhone, student.guardianAddress, student.status
    ])).join('')
    const workbook = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Students"><Table>${xmlRow(columns)}${dataRows}</Table></Worksheet></Workbook>`
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([workbook], { type: 'application/vnd.ms-excel;charset=utf-8' }))
    link.download = 'timpriest-student-list.xls'; link.click(); URL.revokeObjectURL(link.href)
  }

  const filteredPageCount = Math.max(1, Math.ceil(students.length / pageSize))
  const pageRows = students.slice((page - 1) * pageSize, page * pageSize)
  const classOptions = Array.from(new Set(['SSS 1', 'SSS 2', 'SSS 3', ...students.map((student) => student.className)])).sort()

  const deactivate = async (student: Student) => {
    if (!window.confirm(`Deactivate ${student.firstName} ${student.surname}? The record will be preserved.`)) return
    try { await request(`/students/${student.id}`, { method: 'PUT', body: JSON.stringify({ ...student, status: 'withdrawn' }) }); await load(); showNotice('Student deactivated without deleting the record.') }
    catch (error) { showNotice(error instanceof Error ? error.message : 'Could not deactivate student.') }
  }

  return (
    <div className="student-database">
      <div className="section-heading"><div><p className="eyebrow">School records</p><h2>Student Database</h2></div><div className="student-db-actions"><button className="secondary-button" type="button" onClick={exportList}>Export Excel</button><button className="primary-button" type="button" onClick={() => { setEditing(null); setPassportPhoto(''); setShowForm(true) }}>+ Add student</button></div></div>
      <section className="student-db-format"><label>Admission number format<input value={admissionFormat} onChange={(event) => setAdmissionFormat(event.target.value)} /></label><button className="secondary-button" type="button" onClick={async () => { try { await request('/students/admission-format', { method: 'PUT', body: JSON.stringify({ format: admissionFormat }) }); showNotice('Admission number format saved.') } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not save format.') } }}>Save format</button><small>Placeholders: {'{SCHOOL}'}, {'{YEAR}'}, {'{SEQ}'}</small></section>
      {showForm && <form className="form-panel student-record-form" onSubmit={save}>
        <h3>{editing ? 'Edit student record' : 'Add student record'}</h3>
        <div className="form-grid">
          <label>Surname<input name="surname" required defaultValue={editing?.surname || ''} /></label>
          <label>First name<input name="firstName" required defaultValue={editing?.firstName || ''} /></label>
          <label>Other names<input name="otherNames" defaultValue={editing?.otherNames || ''} /></label>
          <label>Gender<select name="gender" required defaultValue={editing?.gender || ''}><option value="" disabled>Select gender</option><option>Male</option><option>Female</option><option>Other</option></select></label>
          <label>Date of birth<input type="date" name="dateOfBirth" defaultValue={editing?.dateOfBirth || ''} /></label>
          <label>Admission number<input name="admissionNumber" defaultValue={editing?.admissionNumber || ''} placeholder="Leave blank to generate" /></label>
          <label>Class<input name="className" required list="student-class-options" defaultValue={editing?.className || ''} /><datalist id="student-class-options"><option value="SSS 1" /><option value="SSS 2" /><option value="SSS 3" /></datalist></label>
          <label>Section<input name="section" required list="student-section-options" defaultValue={editing?.section || ''} /><datalist id="student-section-options">{SCHOOL_SECTIONS.map((section) => <option key={section} value={section} />)}</datalist></label>
          <label>Admission date<input type="date" name="admissionDate" defaultValue={editing?.admissionDate || ''} /></label>
          <label>Status<select name="status" defaultValue={editing?.status || 'active'}><option value="active">Active</option><option value="graduated">Graduated</option><option value="transferred">Transferred</option><option value="withdrawn">Withdrawn</option></select></label>
          <label className="wide-field">Passport photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
            const file = event.target.files?.[0]
            if (!file) return
            if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) { showNotice('Choose a JPEG, PNG, or WebP passport photo.'); event.target.value = ''; return }
            if (file.size > 300 * 1024) { showNotice('Choose a passport photo smaller than 300 KB.'); event.target.value = ''; return }
            const reader = new FileReader()
            reader.onload = () => setPassportPhoto(typeof reader.result === 'string' ? reader.result : '')
            reader.onerror = () => showNotice('Could not read the selected passport photo.')
            reader.readAsDataURL(file)
          }} />{passportPhoto && <span className="student-photo-preview"><img src={passportPhoto} alt="Selected student passport" /><button type="button" className="secondary-button" onClick={() => setPassportPhoto('')}>Remove photo</button></span>}</label>
          <label>Guardian name<input name="guardianName" defaultValue={editing?.guardianName || ''} /></label>
          <label>Guardian phone<input name="guardianPhone" defaultValue={editing?.guardianPhone || ''} /></label>
          <label className="wide-field">Guardian address<textarea name="guardianAddress" defaultValue={editing?.guardianAddress || ''} /></label>
        </div><div className="form-actions"><button type="button" className="secondary-button" onClick={() => { setShowForm(false); setEditing(null) }}>Cancel</button><button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save student'}</button></div>
      </form>}
      <section className="student-db-import"><div><strong>Bulk import</strong><small>Download the CSV template, complete one row per student, then preview and import.</small></div><button className="secondary-button" type="button" onClick={downloadTemplate}>Download CSV template</button><label className="csv-file-button">Choose CSV<input ref={importInput} type="file" accept=".csv,text/csv" onChange={(event) => { void chooseImport(event.target.files?.[0]); event.target.value = '' }} /></label>
        {importRows.length > 0 && <><div className="csv-preview">{importRows.map((row, index) => <div className="csv-row" key={index}><span>{row.surname || ''} {row.firstName || ''}</span><strong>{row.admissionNumber || 'Auto number'}</strong><span>{row.section || ''}</span><small className={row.error ? 'csv-error' : 'csv-ok'}>{row.error || 'Ready'}</small></div>)}</div><button className="primary-button" type="button" disabled={busy || !importRows.some((row) => !row.error)} onClick={importStudents}>{busy ? 'Importing...' : 'Import valid rows'}</button></>}
      </section>
      <section className="student-db-filters"><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} placeholder="Search name or admission number" /><select value={className} onChange={(event) => { setClassName(event.target.value); setPage(1) }}><option value="">All classes</option>{classOptions.map((item) => <option key={item}>{item}</option>)}</select><select value={gender} onChange={(event) => { setGender(event.target.value); setPage(1) }}><option value="">All genders</option><option>Male</option><option>Female</option><option>Other</option></select><select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1) }}><option value="">All statuses</option><option value="active">Active</option><option value="graduated">Graduated</option><option value="transferred">Transferred</option><option value="withdrawn">Withdrawn</option></select></section>
      <div className="table-panel student-db-table"><div className="student-db-row student-db-head"><span>Student</span><span>Admission no.</span><span>Class / section</span><span>Status</span><span>Actions</span></div>{pageRows.length === 0 ? <p className="account-empty">No student records found.</p> : pageRows.map((student) => <div className="student-db-row" key={student.id}><strong>{student.surname}, {student.firstName} {student.otherNames}</strong><span>{student.admissionNumber}</span><span>{student.className} · {student.section}</span><span className={`role-pill ${student.status}`}>{student.status}</span><div className="student-db-actions-inline"><button type="button" onClick={() => setViewing(student)}>View</button><button type="button" onClick={() => { setEditing(student); setPassportPhoto(student.passportPhoto); setShowForm(true) }}>Edit</button><button type="button" onClick={() => void deactivate(student)}>Deactivate</button></div></div>)}</div>
      <div className="student-db-pagination"><button type="button" className="secondary-button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} of {filteredPageCount}</span><button type="button" className="secondary-button" disabled={page >= filteredPageCount} onClick={() => setPage((value) => value + 1)}>Next</button></div>
      {viewing && <div className="student-detail-backdrop" role="presentation" onClick={() => setViewing(null)}><section className="student-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="student-detail-title" onClick={(event) => event.stopPropagation()}><button type="button" className="student-detail-close" aria-label="Close student details" onClick={() => setViewing(null)}>×</button>{viewing.passportPhoto.startsWith('data:image/') && <img className="student-detail-photo" src={viewing.passportPhoto} alt={`${viewing.firstName} ${viewing.surname}`} />}<p className="eyebrow">Student record</p><h2 id="student-detail-title">{viewing.surname}, {viewing.firstName} {viewing.otherNames}</h2><dl>{[['Admission number', viewing.admissionNumber], ['Gender', viewing.gender], ['Date of birth', viewing.dateOfBirth], ['Class', viewing.className], ['Section', viewing.section], ['Admission date', viewing.admissionDate], ['Status', viewing.status], ['Guardian', viewing.guardianName], ['Guardian phone', viewing.guardianPhone], ['Guardian address', viewing.guardianAddress]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>)}</dl></section></div>}
    </div>
  )
}
