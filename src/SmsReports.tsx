import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { API_BASE } from './apiBase'

type Role = 'Admin' | 'Teacher'
type GradeBand = { grade: string; minimum: number; maximum: number; remark: string }
type Term = { id: string; name: string; current: boolean; resumptionDate: string }
type Session = { id: string; name: string; current: boolean; terms: Term[] }
type SchoolClass = { className: string; section: string }
type ReportSettings = {
  priceCreditsPerStudent: number
  allowClassTeacherGeneration: boolean
  commentBands: { minimum: number; maximum: number; teacherComment: string; principalComment: string }[]
  affectiveTraits: string[]
  psychomotorTraits: string[]
}
type Student = {
  id: string; surname: string; firstName: string; otherNames: string; gender: string
  dateOfBirth: string; admissionNumber: string; className: string; section: string
  admissionDate: string; passportPhoto: string
}
type SubjectResult = {
  subject: string; status: string; total: number | null; components: { name: string; score: number | null; maximum: number }[]
  grade: string; remark: string; position: number | null
  classStats: { average: number | null; highest: number | null; lowest: number | null; studentsScored: number }
}
type Card = {
  student: Student; subjects: SubjectResult[]; total: number | null; average: number | null
  classPosition: number | null; overallGrade: string; overallRemark: string
  previousTerms: { termId: string; term: string; total: number | null; average: number | null }[]
  cumulativeAverage: number | null
  details: {
    teacherComment: string; principalComment: string; timesOpened: number; timesPresent: number
    affectiveRatings: Record<string, number>; psychomotorRatings: Record<string, number>
  }
  alreadyGenerated: boolean
}
type Profile = {
  schoolName: string; motto: string; address: string; phone: string; email: string
  principalName: string; logo: string; principalSignature: string; schoolStamp: string
}
type Computation = {
  id: string; sessionId: string; termId: string; className: string; section: string
  status: 'computed' | 'published'; overrideMissing: boolean; computedAt: string
}
type Options = {
  sessions: Session[]; classes: SchoolClass[]; profile: Profile
  reportSettings: ReportSettings; gradeBands: GradeBand[]; creditBalance: number
  computations: Computation[]
}
type MissingSubject = { subject: string; status: string; teachers: { id: string; name: string }[] }
type RequestError = Error & { body?: Record<string, unknown> }
type CardData = {
  computation: { id: string; status: 'computed' | 'published'; overrideMissing: boolean; computedAt: string; publishedAt: string }
  profile: Profile; term: { name: string; resumptionDate: string; academicYear: string }
  cards: Card[]; gradeBands: GradeBand[]
  reportSettings: ReportSettings; billing: { creditBalance: number; priceCreditsPerStudent: number }
}

const emptySettings: ReportSettings = {
  priceCreditsPerStudent: 1,
  allowClassTeacherGeneration: false,
  commentBands: [
    { minimum: 70, maximum: 100, teacherComment: 'Excellent work. Keep it up.', principalComment: 'An excellent result.' },
    { minimum: 60, maximum: 69, teacherComment: 'Very good effort. Keep improving.', principalComment: 'A very good performance.' },
    { minimum: 50, maximum: 59, teacherComment: 'Good effort. More practice will help.', principalComment: 'Good progress; aim higher.' },
    { minimum: 40, maximum: 49, teacherComment: 'Fair result. Please work harder.', principalComment: 'More effort is needed next term.' },
    { minimum: 0, maximum: 39, teacherComment: 'Needs improvement. Please seek help and practise regularly.', principalComment: 'Please work closely with your teachers.' }
  ],
  affectiveTraits: ['Punctuality', 'Neatness', 'Honesty', 'Cooperation'],
  psychomotorTraits: ['Sports', 'Handwriting', 'Drawing', 'Practical skills']
}

export default function SmsReports({ token, role, showNotice }: {
  token: string | null; role: Role; showNotice: (message: string) => void
}) {
  const [options, setOptions] = useState<Options | null>(null)
  const [sessionId, setSessionId] = useState('')
  const [termId, setTermId] = useState('')
  const [className, setClassName] = useState('')
  const [section, setSection] = useState('')
  const [cardData, setCardData] = useState<CardData | null>(null)
  const [missingSubjects, setMissingSubjects] = useState<MissingSubject[]>([])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsDraft, setSettingsDraft] = useState<ReportSettings>(emptySettings)
  const [busy, setBusy] = useState(false)
  const [savingStudent, setSavingStudent] = useState('')
  const [printIds, setPrintIds] = useState<string[]>([])
  const printTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const request = useCallback(async (path: string, init: RequestInit = {}) => {
    const response = await fetch(`${API_BASE}/api${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers || {}) }
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
      const error = new Error(body.error || 'Request failed.') as RequestError
      error.body = body
      throw error
    }
    return body
  }, [token])

  const loadOptions = useCallback(async () => {
    const data = await request('/sms/report-options') as Options
    setOptions(data)
    setSettingsDraft(data.reportSettings || emptySettings)
    const currentSession = data.sessions.find((item) => item.current) || data.sessions[0]
    const currentTerm = currentSession?.terms.find((item) => item.current) || currentSession?.terms[0]
    const firstClass = data.classes[0]
    setSessionId((current) => current || currentSession?.id || '')
    setTermId((current) => current || currentTerm?.id || '')
    setClassName((current) => current || firstClass?.className || '')
    setSection((current) => current || firstClass?.section || '')
  }, [request])

  useEffect(() => {
    void loadOptions().catch((error) => showNotice(error instanceof Error ? error.message : 'Could not load report-card setup.'))
  }, [loadOptions, showNotice])

  const selectedSession = options?.sessions.find((item) => item.id === sessionId)
  const terms = selectedSession?.terms || []
  const classes = options?.classes || []
  const classNames = [...new Set(classes.map((item) => item.className))]
  const sections = classes.filter((item) => item.className === className).map((item) => item.section)
  const selectedTerm = terms.find((item) => item.id === termId)

  const loadCards = useCallback(async (computationId: string) => {
    const data = await request(`/sms/computations/${encodeURIComponent(computationId)}/cards`) as CardData
    setCardData(data)
    setMissingSubjects([])
  }, [request])

  const loadExisting = async () => {
    if (!options) return
    const computation = options.computations.find((item) => item.sessionId === sessionId && item.termId === termId &&
      item.className === className && item.section === section)
    if (!computation) { showNotice('No computation exists for this session, term, and class yet.'); return }
    setBusy(true)
    try { await loadCards(computation.id) }
    catch (error) { showNotice(error instanceof Error ? error.message : 'Could not load saved report cards.') }
    finally { setBusy(false) }
  }

  const compute = async (overrideMissing = false) => {
    if (!sessionId || !termId || !className || !section) {
      showNotice('Choose a session, term, class, and section first.')
      return
    }
    setBusy(true)
    setMissingSubjects([])
    try {
      const result = await request('/sms/computations', {
        method: 'POST',
        body: JSON.stringify({ sessionId, termId, className, section, overrideMissing })
      }) as { computationId: string }
      await loadCards(result.computationId)
      await loadOptions()
      showNotice('Results computed. Preview is free.')
    } catch (error) {
      const requestError = error as RequestError
      if (Array.isArray(requestError.body?.missingSubjects)) setMissingSubjects(requestError.body.missingSubjects as MissingSubject[])
      showNotice(error instanceof Error ? error.message : 'Could not compute results.')
    } finally { setBusy(false) }
  }

  const updateCard = (studentId: string, update: (card: Card) => Card) => {
    setCardData((current) => current ? { ...current, cards: current.cards.map((card) =>
      card.student.id === studentId ? update(card) : card) } : current)
  }

  const saveDetails = async (card: Card) => {
    if (!cardData) return
    setSavingStudent(card.student.id)
    try {
      const details: Record<string, unknown> = {
        computationId: cardData.computation.id, studentId: card.student.id,
        teacherComment: card.details.teacherComment, timesOpened: card.details.timesOpened,
        timesPresent: card.details.timesPresent, affectiveRatings: card.details.affectiveRatings,
        psychomotorRatings: card.details.psychomotorRatings
      }
      if (role === 'Admin') details.principalComment = card.details.principalComment
      await request('/sms/report-details', { method: 'PUT', body: JSON.stringify(details) })
      showNotice(`Report details saved for ${card.student.firstName}.`)
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not save report details.') }
    finally { setSavingStudent('') }
  }

  const applyComment = (studentId: string, bandIndex: number) => {
    if (!cardData || bandIndex < 0) return
    const band = cardData.reportSettings.commentBands[bandIndex]
    updateCard(studentId, (card) => ({
      ...card, details: {
        ...card.details, teacherComment: band.teacherComment,
        ...(role === 'Admin' ? { principalComment: band.principalComment } : {})
      }
    }))
  }

  const saveSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    try {
      const result = await request('/sms/report-settings', { method: 'PUT', body: JSON.stringify(settingsDraft) }) as { settings: ReportSettings }
      setSettingsDraft(result.settings)
      await loadOptions()
      if (cardData) await loadCards(cardData.computation.id)
      showNotice('Report-card settings saved.')
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not save report-card settings.') }
    finally { setBusy(false) }
  }

  const setCommentBand = (index: number, field: keyof ReportSettings['commentBands'][number], value: string) => {
    setSettingsDraft((current) => ({
      ...current,
      commentBands: current.commentBands.map((band, bandIndex) => bandIndex === index
        ? { ...band, [field]: field === 'minimum' || field === 'maximum' ? Number(value) : value } : band)
    }))
  }
  const setTraits = (field: 'affectiveTraits' | 'psychomotorTraits', value: string) => {
    setSettingsDraft((current) => ({ ...current, [field]: value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean) }))
  }

  const publish = async () => {
    if (!cardData || !window.confirm('Publish these results and lock all subject scores for this class and term?')) return
    setBusy(true)
    try {
      await request(`/sms/computations/${cardData.computation.id}/publish`, { method: 'POST' })
      await loadCards(cardData.computation.id)
      await loadOptions()
      showNotice('Term results published and locked.')
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not publish results.') }
    finally { setBusy(false) }
  }

  const unlock = async () => {
    if (!cardData || !window.confirm('Unlock these published results? Teachers will be able to change scores, and those changes will be audited.')) return
    setBusy(true)
    try {
      await request(`/sms/computations/${cardData.computation.id}/unlock`, { method: 'POST' })
      await loadCards(cardData.computation.id)
      await loadOptions()
      showNotice('Term results unlocked. All later score changes will be recorded.')
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not unlock results.') }
    finally { setBusy(false) }
  }

  const generate = async (studentIds: string[]) => {
    if (!cardData || (role !== 'Admin' && !cardData.reportSettings.allowClassTeacherGeneration)) return
    setBusy(true)
    try {
      const quote = await request(`/sms/computations/${cardData.computation.id}/report-card-quote`, {
        method: 'POST', body: JSON.stringify({ studentIds })
      }) as { creditsRequired: number; creditBalance: number; alreadyGenerated: string[]; studentIds: string[] }
      const warning = quote.creditsRequired
        ? `This will use ${quote.creditsRequired} credit${quote.creditsRequired === 1 ? '' : 's'} (${quote.creditBalance} available). `
        : 'No additional credits will be used. '
      const already = quote.alreadyGenerated.length
        ? `${quote.alreadyGenerated.length} student report card(s) were generated previously in this term and will not be charged again. ` : ''
      if (!window.confirm(`${warning}${already}Generate PDF-ready report card${studentIds.length === 1 ? '' : 's'} now? Use “Save as PDF” in the print dialog.`)) return
      const result = await request(`/sms/computations/${cardData.computation.id}/report-cards/generate`, {
        method: 'POST', body: JSON.stringify({ studentIds: quote.studentIds })
      }) as { generated: string[]; chargedCredits: number; creditBalance: number }
      setPrintIds(result.generated)
      setCardData((current) => current ? { ...current, billing: { ...current.billing, creditBalance: result.creditBalance },
        cards: current.cards.map((card) => result.generated.includes(card.student.id) ? { ...card, alreadyGenerated: true } : card) } : current)
      await loadOptions()
      showNotice(result.chargedCredits
        ? `Report cards ready. ${result.chargedCredits} credit${result.chargedCredits === 1 ? '' : 's'} charged.`
        : 'Report cards ready. No credits were charged.')
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not generate report cards.') }
    finally { setBusy(false) }
  }

  useEffect(() => {
    if (!printIds.length) return
    printTimer.current = setTimeout(() => window.print(), 250)
    const afterPrint = () => setPrintIds([])
    window.addEventListener('afterprint', afterPrint, { once: true })
    return () => {
      if (printTimer.current) clearTimeout(printTimer.current)
      window.removeEventListener('afterprint', afterPrint)
    }
  }, [printIds])

  const currentLabel = `${options?.sessions.find((item) => item.id === sessionId)?.name || ''} · ${selectedTerm?.name || ''}`
  const canGenerate = role === 'Admin' || Boolean(cardData?.reportSettings.allowClassTeacherGeneration)

  if (!options) return <section className="panel"><p>Loading report-card setup...</p></section>

  return <section className={`panel sms-entry-panel sms-reports-panel${printIds.length ? ' sms-printing' : ''}`}>
    <div className="sms-report-controls">
      <div className="sms-report-toolbar">
        <div><h2>Computation and report cards</h2><p>Preview and edit report details for {currentLabel || 'the selected term'}.</p></div>
        {role === 'Admin' && <button className="secondary-button" type="button" onClick={() => setSettingsOpen((open) => !open)}>
          {settingsOpen ? 'Close report settings' : 'Report settings'}
        </button>}
      </div>
      {settingsOpen && role === 'Admin' && <form className="sms-report-settings" onSubmit={(event) => void saveSettings(event)}>
        <h3>Report-card settings</h3>
        <label>Credits per student, per term<input type="number" min="0" max="10000" step="1" value={settingsDraft.priceCreditsPerStudent}
          onChange={(event) => setSettingsDraft((current) => ({ ...current, priceCreditsPerStudent: Number(event.target.value) }))} /></label>
        <label className="sms-report-setting-toggle"><input type="checkbox" checked={settingsDraft.allowClassTeacherGeneration}
          onChange={(event) => setSettingsDraft((current) => ({ ...current, allowClassTeacherGeneration: event.target.checked }))} />
          Allow class teachers to generate report cards using the existing credit price and per-term charge rules</label>
        <h4>Default comments by average range</h4>
        <div className="sms-report-settings-bands">{settingsDraft.commentBands.map((band, index) => <div key={`${band.minimum}-${band.maximum}`}>
          <label>Minimum<input type="number" min="0" max="100" value={band.minimum} onChange={(event) => setCommentBand(index, 'minimum', event.target.value)} /></label>
          <label>Maximum<input type="number" min="0" max="100" value={band.maximum} onChange={(event) => setCommentBand(index, 'maximum', event.target.value)} /></label>
          <label>Teacher comment<input value={band.teacherComment} onChange={(event) => setCommentBand(index, 'teacherComment', event.target.value)} /></label>
          <label>Principal comment<input value={band.principalComment} onChange={(event) => setCommentBand(index, 'principalComment', event.target.value)} /></label>
        </div>)}</div>
        <div className="sms-report-settings-traits">
          <label>Affective traits, one per line<textarea rows={4} value={settingsDraft.affectiveTraits.join('\n')}
            onChange={(event) => setTraits('affectiveTraits', event.target.value)} /></label>
          <label>Psychomotor traits, one per line<textarea rows={4} value={settingsDraft.psychomotorTraits.join('\n')}
            onChange={(event) => setTraits('psychomotorTraits', event.target.value)} /></label>
        </div>
        <button className="primary-button" disabled={busy} type="submit">{busy ? 'Saving...' : 'Save report settings'}</button>
      </form>}

      <div className="sms-record-controls">
        <label>Session<select value={sessionId} onChange={(event) => {
          const next = options.sessions.find((item) => item.id === event.target.value)
          setSessionId(event.target.value); setTermId(next?.terms.find((item) => item.current)?.id || next?.terms[0]?.id || '')
          setCardData(null); setMissingSubjects([])
        }}><option value="">Select session</option>{options.sessions.map((session) => <option value={session.id} key={session.id}>{session.name}{session.current ? ' · Current' : ''}</option>)}</select></label>
        <label>Term<select value={termId} onChange={(event) => { setTermId(event.target.value); setCardData(null); setMissingSubjects([]) }}>
          <option value="">Select term</option>{terms.map((term) => <option value={term.id} key={term.id}>{term.name}{term.current ? ' · Current' : ''}</option>)}</select></label>
        <label>Class<select value={className} onChange={(event) => {
          const nextClass = event.target.value
          const nextSection = classes.find((item) => item.className === nextClass)?.section || ''
          setClassName(nextClass); setSection(nextSection); setCardData(null); setMissingSubjects([])
        }}><option value="">Select class</option>{classNames.map((name) => <option key={name}>{name}</option>)}</select></label>
        <label>Section<select value={section} onChange={(event) => { setSection(event.target.value); setCardData(null); setMissingSubjects([]) }}>
          <option value="">Select section</option>{sections.map((item) => <option key={item}>{item}</option>)}</select></label>
        <div className="sms-report-actions">
          <button className="secondary-button" type="button" disabled={busy} onClick={() => void loadExisting()}>Load saved computation</button>
          {role === 'Admin' && <button className="primary-button" type="button" disabled={busy} onClick={() => void compute()}>
            {busy ? 'Working...' : 'Compute results'}
          </button>}
        </div>
      </div>

      {missingSubjects.length > 0 && <div className="sms-report-missing" role="alert">
        <h3>Subjects still awaiting submission</h3><p>Normal computation is blocked until every subject is submitted.</p>
        <ul>{missingSubjects.map((item) => <li key={item.subject}><strong>{item.subject}</strong> — {item.status.replace('_', ' ')}; {item.teachers.map((teacher) => teacher.name).join(', ') || 'No teacher assigned'}</li>)}</ul>
        {role === 'Admin' && <button className="secondary-button" type="button" disabled={busy}
          onClick={() => window.confirm('Override missing subject submissions and compute with the available scores? Missing subjects will not be treated as zero.') && void compute(true)}>
          Compute with missing-subject override
        </button>}
      </div>}
    </div>

    {cardData && <div className="sms-report-content">
      <div className="sms-report-summary">
        <p><strong>{cardData.term.academicYear} · {cardData.term.name}</strong> · {className} {section}</p>
        <span className={`sms-result-status status-${cardData.computation.status}`}>{cardData.computation.status === 'published' ? 'Published · scores locked' : 'Computed · editable'}</span>
        {cardData.computation.overrideMissing && <span className="sms-report-warning">Computed with administrator override; missing results were excluded, not counted as zero.</span>}
        {(role === 'Admin' || canGenerate) && <div className="sms-report-actions">
          {cardData.computation.status === 'computed'
            ? role === 'Admin' && <button className="secondary-button" disabled={busy} type="button" onClick={() => void publish()}>Publish and lock results</button>
            : role === 'Admin' && <button className="secondary-button" disabled={busy} type="button" onClick={() => void unlock()}>Unlock published results</button>}
          {canGenerate && <button className="primary-button" disabled={busy || !cardData.cards.length} type="button" onClick={() => void generate(cardData.cards.map((card) => card.student.id))}>
            Generate all report cards
          </button>}
        </div>}
        <small>Preview is free. Final PDF generation uses {cardData.billing.priceCreditsPerStudent} credit{cardData.billing.priceCreditsPerStudent === 1 ? '' : 's'} per student per term; available balance: {cardData.billing.creditBalance}.</small>
      </div>
      {cardData.cards.map((card) => <article key={card.student.id}
        className={`sms-report-card${printIds.includes(card.student.id) ? ' print-selected' : ''}`}>
        <div className="sms-report-edit-controls">
          <div>
            <label>Quick comment by average range<select defaultValue="" onChange={(event) => {
              if (event.target.value) applyComment(card.student.id, Number(event.target.value))
            }}>
              <option value="">Choose a suggested comment</option>
              {cardData.reportSettings.commentBands.map((band, index) => <option value={index} key={`${band.minimum}-${band.maximum}`}>{band.minimum}–{band.maximum}%</option>)}
            </select></label>
          </div>
          <div className="sms-report-actions">
            <button className="secondary-button" type="button" disabled={savingStudent === card.student.id} onClick={() => void saveDetails(card)}>
              {savingStudent === card.student.id ? 'Saving...' : 'Save comments and ratings'}
            </button>
            {canGenerate && <button className="secondary-button" disabled={busy} type="button" onClick={() => void generate([card.student.id])}>
              {card.alreadyGenerated ? 'Regenerate PDF (no extra charge)' : 'Generate this student PDF'}
            </button>}
          </div>
        </div>
        <header className="sms-report-school-header">
          {cardData.profile.logo && <img src={cardData.profile.logo} alt="" />}
          <div><h2>{cardData.profile.schoolName}</h2><p>{cardData.profile.motto}</p><small>{cardData.profile.address}{cardData.profile.phone ? ` · ${cardData.profile.phone}` : ''}{cardData.profile.email ? ` · ${cardData.profile.email}` : ''}</small></div>
        </header>
        <h3 className="sms-report-title">STUDENT REPORT CARD</h3>
        <div className="sms-report-student">
          {card.student.passportPhoto && <img src={card.student.passportPhoto} alt={`${card.student.firstName} passport`} />}
          <div><strong>{card.student.surname}, {card.student.firstName} {card.student.otherNames}</strong>
            <span>Admission No: {card.student.admissionNumber}</span><span>Class: {card.student.className} {card.student.section}</span>
            <span>Gender: {card.student.gender || '—'} · Date of birth: {card.student.dateOfBirth || '—'}</span>
            <span>Academic session: {cardData.term.academicYear} · {cardData.term.name}</span></div>
        </div>
        <div className="sms-report-result-table-wrap"><table className="sms-report-result-table">
          <thead><tr><th>Subject</th><th>Components</th><th>Total</th><th>Grade</th><th>Remark</th><th>Position</th><th>Class avg / high / low</th></tr></thead>
          <tbody>{card.subjects.map((subject) => <tr key={subject.subject}>
            <td>{subject.subject}</td><td>{subject.components.map((item) => `${item.name}: ${item.score ?? '—'}/${item.maximum}`).join(' · ') || subject.status}</td>
            <td>{subject.status === 'absent' ? 'Absent' : subject.status === 'exempt' ? 'Exempt' : subject.total ?? '—'}</td>
            <td>{subject.grade || '—'}</td><td>{subject.remark || '—'}</td><td>{subject.position ?? '—'}</td>
            <td>{subject.classStats.average ?? '—'} / {subject.classStats.highest ?? '—'} / {subject.classStats.lowest ?? '—'}</td>
          </tr>)}</tbody>
        </table></div>
        <div className="sms-report-totals"><span>Term total: <strong>{card.total ?? '—'}</strong></span>
          <span>Average: <strong>{card.average ?? '—'}%</strong></span><span>Overall grade: <strong>{card.overallGrade || '—'}</strong></span>
          <span>Class position: <strong>{card.classPosition ?? '—'}</strong></span></div>
        {card.previousTerms.length > 0 && <div className="sms-report-cumulative">
          <strong>Previous terms:</strong> {card.previousTerms.map((item) => `${item.term}: total ${item.total ?? '—'}, average ${item.average ?? '—'}%`).join(' · ')}
          <span> · Cumulative average: {card.cumulativeAverage ?? '—'}%</span>
        </div>}
        <div className="sms-report-details-form">
          <label>Times school opened<input type="number" min="0" max="300" value={card.details.timesOpened} onChange={(event) =>
            updateCard(card.student.id, (current) => ({ ...current, details: { ...current.details, timesOpened: Number(event.target.value) } }))} /></label>
          <label>Times present<input type="number" min="0" max={card.details.timesOpened} value={card.details.timesPresent} onChange={(event) =>
            updateCard(card.student.id, (current) => ({ ...current, details: { ...current.details, timesPresent: Number(event.target.value) } }))} /></label>
        </div>
        <div className="sms-report-ratings">
          {[['Affective', cardData.reportSettings.affectiveTraits, 'affectiveRatings'], ['Psychomotor', cardData.reportSettings.psychomotorTraits, 'psychomotorRatings']].map(([label, traits, field]) =>
            <div key={String(label)}><h4>{String(label)} development (1–5)</h4>{(traits as string[]).map((trait) => {
              const ratings = card.details[field as 'affectiveRatings' | 'psychomotorRatings']
              return <label key={trait}>{trait}<select value={ratings[trait] || ''} onChange={(event) =>
                updateCard(card.student.id, (current) => ({ ...current, details: { ...current.details,
                  [field as string]: { ...ratings, [trait]: event.target.value ? Number(event.target.value) : null } } }))}>
                <option value="">Not rated</option>{[1, 2, 3, 4, 5].map((rating) => <option value={rating} key={rating}>{rating}</option>)}
              </select></label>
            })}</div>)}
        </div>
        <div className="sms-report-comments">
          <label>Class teacher comment<textarea rows={2} maxLength={1000} value={card.details.teacherComment} onChange={(event) =>
            updateCard(card.student.id, (current) => ({ ...current, details: { ...current.details, teacherComment: event.target.value } }))} /></label>
          {role === 'Admin' && <label>Principal comment<textarea rows={2} maxLength={1000} value={card.details.principalComment} onChange={(event) =>
            updateCard(card.student.id, (current) => ({ ...current, details: { ...current.details, principalComment: event.target.value } }))} /></label>}
        </div>
        <div className="sms-report-grade-key"><strong>Grade key:</strong> {cardData.gradeBands.map((band) => `${band.grade}: ${band.minimum}–${band.maximum} ${band.remark}`).join(' · ')}</div>
        <footer className="sms-report-signatures">
          <span>Next term resumes: <strong>{cardData.term.resumptionDate || '—'}</strong></span>
          <span className="sms-report-principal">{cardData.profile.principalSignature && <img src={cardData.profile.principalSignature} alt="" />}
            <strong>{cardData.profile.principalName || 'Principal'}</strong><small>Principal’s signature</small></span>
          {cardData.profile.schoolStamp && <img className="sms-report-stamp" src={cardData.profile.schoolStamp} alt="School stamp" />}
        </footer>
      </article>)}
      {cardData.cards.length === 0 && <p>No active students are available for this class.</p>}
    </div>}
  </section>
}
