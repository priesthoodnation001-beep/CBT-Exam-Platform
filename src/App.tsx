import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Capacitor } from '@capacitor/core'
import { NativeBiometric } from '@capgo/capacitor-native-biometric'
import Approvals from './Approvals'
import AdminRegistration from './AdminRegistration'
import AccountsPanel from './AccountsPanel'
import ArchivedQuestions from './ArchivedQuestions'
import ExamSchedule from './ExamSchedule'
import PublicHome from './PublicHome'
import SubjectQuestionWizard from './SubjectQuestionWizard'
import SchoolAppearance from './SchoolAppearance'
import TimedExamRunner from './TimedExamRunner'
import CreatorPage from './CreatorPage'
import PrepPlatform from './PrepPlatform'
import PrepAmbassador from './PrepAmbassador'
import DashboardShell from './DashboardShell'
import SupportWidget from './SupportWidget'
import { SlipSheet } from './ResultSlips'
import { RoleChooser, RoleSignIn } from './RoleSignIn'
import WelcomeLoading from './WelcomeLoading'
import useMinimumWelcomeDuration from './useMinimumWelcomeDuration'
import { schoolRolePath } from './schoolLinks'
import { API_BASE } from './apiBase'
import './App.css'
import './mobile.css'
import PasswordInput from './PasswordInput'
import SchoolManagement from './SchoolManagement'
import SmsWorkspaceShell from './SmsWorkspaceShell'
import { SmsResultInvitation } from './SmsResults'

type Role = 'Admin' | 'Teacher' | 'Student' | 'Principal'
type EntryPage = 'home' | 'login' | 'register'
type Tab = 'Overview' | 'Accounts' | 'Teachers' | 'Students' | 'Schedule' | 'Approvals' | 'Archived' | 'Questions' | 'My exams' | 'Results' | 'Billing' | 'Appearance' | 'Profile'
const roleValue = (value: string | null | undefined): Role | null => value?.toLowerCase() === 'admin' ? 'Admin' : value?.toLowerCase() === 'teacher' ? 'Teacher' : value?.toLowerCase() === 'student' ? 'Student' : value?.toLowerCase() === 'principal' ? 'Principal' : null
const appRole: Role | null = roleValue(new URLSearchParams(window.location.search).get('appRole')) || roleValue(import.meta.env.VITE_APP_ROLE)
type Account = { id: string; role: Role; name: string; username?: string; studentId?: string; classSection?: string; schoolName?: string; schoolSlug?: string }
type Exam = { id: string; title: string; classSection?: string; subject: string; date: string; time: string; duration: number; questions: number; status: 'Scheduled' | 'Draft' | 'Published'; subject_duration: number; subject_approved: number; taken?: number; shuffle?: number; studentIds?: string[] }
type Question = { id: string; examId?: string; subject: string; text: string; options: string[]; answer?: number; createdAt?: number; images?: string[] }
type Result = { id: string; exam_title: string; student_name: string; student_id: string; score: number; total: number; submitted_at: string; time_spent?: number | null; subject?: string | null; exam_date?: string | null; exam_time?: string | null; class_section?: string | null }
type SubjectSetting = { subject: string; duration: number; approved: number; approved_at?: string; status: 'pending' | 'approved' | 'rejected'; rejection_reason?: string; review_comment?: string; submitted_by?: string }
type TeacherSubject = SubjectSetting & { canEdit: boolean; questions: Question[] }
type Data = { users: Account[]; exams: Exam[]; questions: Question[]; results: Result[]; subjects: SubjectSetting[]; teacherSubjects: TeacherSubject[]; credits?: number; examsOpen?: boolean; aiReady?: boolean; aiRemaining?: number; offline?: boolean; brandColor?: string }
type School = { name: string; slug: string }

const emptyData: Data = { users: [], exams: [], questions: [], results: [], subjects: [], teacherSubjects: [] }
const TOKEN_KEY = 'timpriest-token'
const STUDENT_EXAM_ACCESS_ERROR = 'YOU ARE NOT AUTHORIZED TO ENTER THE EXAM DASHBOARD'

function readToken(): string | null {
  try { return window.localStorage.getItem(TOKEN_KEY) } catch { return null }
}

function saveToken(value: string | null) {
  try {
    if (value) window.localStorage.setItem(TOKEN_KEY, value)
    else window.localStorage.removeItem(TOKEN_KEY)
  } catch { /* storage not available */ }
}

type Route = { slug: string; role: Role | null }

// /cbt/<school>/<role> -> a school's role-specific sign-in page
// /<school>/<role>     -> legacy school links, kept working
// /admin, /teacher     -> sign-in pages that do not need a school link
function readRoute(): Route {
  const parts = window.location.pathname.split('/').filter(Boolean).map((part) => { try { return decodeURIComponent(part).toLowerCase() } catch { return part.toLowerCase() } })
  const roleOf = (word: string): Role | null => word === 'admin' ? 'Admin' : word === 'teacher' ? 'Teacher' : word === 'student' ? 'Student' : word === 'principal' ? 'Principal' : null
  const [first = '', second = '', third = ''] = parts
  if (first === 'cbt') return second ? { slug: second, role: roleOf(third) } : { slug: '', role: null }
  if (first === 'sms') return { slug: '', role: roleOf(second) || 'Admin' }
  if (!first || first === 'api' || first === 'assets') return { slug: '', role: null }
  const rootRole = roleOf(first)
  if (rootRole) return { slug: '', role: rootRole }
  return { slug: first, role: roleOf(second) }
}

function readEntryPage(): EntryPage {
  if (appRole) return 'login'
  const first = window.location.pathname.split('/').filter(Boolean)[0]?.toLowerCase()
  if (first === 'sms') return 'login'
  const route = readRoute()
  return route.slug || route.role ? 'login' : 'home'
}

function preserveAppRole(url: string) {
  if (!appRole) return url
  const target = new URL(url, window.location.origin)
  target.searchParams.set('appRole', appRole.toLowerCase())
  return `${target.pathname}${target.search}${target.hash}`
}

function showSchoolAddress(slug?: string, role?: string) {
  if (!slug || Capacitor.isNativePlatform() || window.location.pathname.split('/').filter(Boolean)[0]?.toLowerCase() === 'sms') return
  const target = role ? schoolRolePath(slug, role) : `/cbt/${encodeURIComponent(slug)}`
  const next = preserveAppRole(target)
  if (`${window.location.pathname}${window.location.search}` !== next) window.history.replaceState(null, '', next)
}

async function api<T>(path: string, token: string | null, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}/api${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) } })
  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Request failed.' }))
    if (token && response.status === 401) window.dispatchEvent(new Event('timpriest-expired'))
    if (token && response.status === 403 && error.error === STUDENT_EXAM_ACCESS_ERROR) {
      window.dispatchEvent(new CustomEvent('timpriest-expired', { detail: { message: error.error } }))
    }

    throw new Error(error.error || 'Request failed.')
  }
  return response.status === 204 ? undefined as T : response.json()
}

function greeting() {
  const hour = new Date().getHours()
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
}

function AppInner() {
  const [route, setRoute] = useState<Route>(() => {
    const initial = readRoute()
    return appRole ? { ...initial, role: appRole } : initial
  })
  const schoolSlug = route.slug
  const [school, setSchool] = useState<School | null>(null)
  const [schoolError, setSchoolError] = useState('')
  const [entryPage, setEntryPage] = useState<EntryPage>(readEntryPage)
  const [session, setSession] = useState<Account | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(() => Boolean(readToken()))
  const [data, setData] = useState<Data>(emptyData)
  const [loginRole, setLoginRole] = useState<Role>(route.role || appRole || 'Admin')
  const [loginError, setLoginError] = useState('')
  const [tab, setTab] = useState<Tab>(() => {
    const params = new URLSearchParams(window.location.search)
    return params.has('reference') || params.get('tab')?.toLowerCase() === 'billing' ? 'Billing' : 'Overview'
  })
  const [notice, setNotice] = useState('')
  const lastReviewStatuses = useRef<Map<string, { status: string; rejection_reason?: string; review_comment?: string }> | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [showAccountForm, setShowAccountForm] = useState(false)
  const [showExamForm, setShowExamForm] = useState(false)
  const [activeExam, setActiveExam] = useState<Exam | null>(null)
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({})
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    if (!token) return
    const ping = () => {
      fetch(`${API_BASE}/api/ping`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' })
        .then(async (result) => {
          if (result.status === 401) window.dispatchEvent(new Event('timpriest-expired'))
          if (result.status === 403) {
            const body = await result.json().catch(() => ({}))
            if (body.error === STUDENT_EXAM_ACCESS_ERROR && !activeExam) window.dispatchEvent(new CustomEvent('timpriest-expired', { detail: { message: body.error } }))
          }
        })
        .catch(() => undefined)
    }
    ping()
    const interval = window.setInterval(ping, 10000)
    return () => window.clearInterval(interval)
  }, [token, activeExam])
  const loggingOut = useRef(false)
  const examStartedAt = useRef(0) // when the student began the exam, to work out the time spent
  const [loading, setLoading] = useState(false)
  const [biometricAvailable, setBiometricAvailable] = useState(false)
  const [biometricSaved, setBiometricSaved] = useState(false)
  const [enableBiometric, setEnableBiometric] = useState(false)
  const [biometricLoading, setBiometricLoading] = useState(false)
  const showWelcome = useMinimumWelcomeDuration(restoring || Boolean(session && loading))

  const biometricServer = `timpriest-edu-${loginRole.toLowerCase()}`

  useEffect(() => { if (route.role) setLoginRole(route.role) }, [route.role])

  useEffect(() => {
    const onPop = () => {
      setRoute(readRoute())
      setEntryPage(readEntryPage())
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  function goTo(next: Route) {
    setRoute(next); setEntryPage('login'); setLoginError('')
    if (!Capacitor.isNativePlatform()) window.history.pushState(null, '', preserveAppRole(next.slug && next.role ? schoolRolePath(next.slug, next.role) : '/' + [next.slug, next.role?.toLowerCase()].filter(Boolean).map((part) => encodeURIComponent(part as string)).join('/')))
  }

  function goToProduct(product: 'cbt' | 'sms') {
    setRoute(product === 'sms' ? { slug: '', role: 'Admin' } : { slug: '', role: null })
    setEntryPage('login')
    setLoginError('')
    if (!Capacitor.isNativePlatform()) window.history.pushState(null, '', preserveAppRole(`/${product}`))
  }

  function goHome() {
    setRoute({ slug: '', role: null })
    setEntryPage('home')
    setLoginError('')
    if (!Capacitor.isNativePlatform()) window.history.pushState(null, '', preserveAppRole('/'))
  }

  useEffect(() => {
    setSchool(null); setSchoolError('')
    if (!schoolSlug) return
    api<School>(`/schools/${encodeURIComponent(schoolSlug)}`, null)
      .then((found) => {
        setSchool(found)
        if (found.slug && found.slug !== schoolSlug) { // the school's link was shortened or renamed: follow it
          setRoute((current) => ({ ...current, slug: found.slug }))
          if (!Capacitor.isNativePlatform()) {
            const currentRole = readRoute().role
            window.history.replaceState(null, '', preserveAppRole(currentRole ? schoolRolePath(found.slug, currentRole) : `/cbt/${encodeURIComponent(found.slug)}`))
          }
        }
      })
      .catch(() => setSchoolError('This school link was not found. Check the address and try again.'))
  }, [schoolSlug])

  useEffect(() => {
    const stored = readToken()
    if (!stored) return
    let active = true
    void (async () => {
      try {
        const result = await api<{ user: Account }>('/me', stored)
        if (!active) return
        setSession(result.user)
        const loaded = result.user.role === 'Principal' ? emptyData : await api<Data>('/data', stored)
        if (!active) return
        setToken(stored); setSession(result.user); setData(loaded)
        showSchoolAddress(result.user.schoolSlug, result.user.role)
      } catch (error) {
        saveToken(null)
        setSession(null)
        if (error instanceof Error && error.message === STUDENT_EXAM_ACCESS_ERROR) {
          setRoute((current) => ({ ...current, role: 'Student' }))
          setEntryPage('login')
          setLoginError(STUDENT_EXAM_ACCESS_ERROR)
        }
      } finally { if (active) setRestoring(false) }
    })()
    return () => { active = false }
  }, [])

  useEffect(() => {
    const expire = (event: Event) => {
      const message = event instanceof CustomEvent && typeof event.detail?.message === 'string' ? event.detail.message : ''
      if (message === STUDENT_EXAM_ACCESS_ERROR && activeExam && !submitted) return
      saveToken(null); setToken(null); setSession(null); setData(emptyData); setActiveExam(null)
      if (message === STUDENT_EXAM_ACCESS_ERROR) {
        setRoute((current) => ({ ...current, role: 'Student' }))
        setEntryPage('login')
        setLoginError(STUDENT_EXAM_ACCESS_ERROR)
      }
    }
    window.addEventListener('timpriest-expired', expire)
    return () => window.removeEventListener('timpriest-expired', expire)
  }, [activeExam, submitted])

  useEffect(() => {
    if (!session?.schoolSlug) return
    setRoute((current) => (current.slug === session.schoolSlug && current.role === session.role ? current : { slug: session.schoolSlug as string, role: session.role }))
    showSchoolAddress(session.schoolSlug, session.role)
  }, [session])

  useEffect(() => {
    let active = true
    async function checkBiometric() {
      if (!Capacitor.isNativePlatform()) { setBiometricAvailable(false); setBiometricSaved(false); return }
      try {
        const availability = await NativeBiometric.isAvailable({ useFallback: false })
        const saved = await NativeBiometric.isCredentialsSaved({ server: biometricServer })
        if (active) { setBiometricAvailable(availability.isAvailable); setBiometricSaved(availability.isAvailable && saved.isSaved) }
      } catch { if (active) { setBiometricAvailable(false); setBiometricSaved(false) } }
    }
    void checkBiometric()
    return () => { active = false }
  }, [biometricServer])

  const refresh = async (activeToken = token) => {
    if (!activeToken) return
    if (session?.role === 'Principal') { setData(emptyData); return }
    setData(await api<Data>('/data', activeToken))
  }
  const saveSchoolColor = async (color: string) => {
    const result = await api<{ brandColor: string }>('/school/appearance', token, { method: 'PUT', body: JSON.stringify({ color }) })
    setData((current) => ({ ...current, brandColor: result.brandColor }))
    showNotice('School color saved and applied across the school dashboards.')
  }
  useEffect(() => {
    if (!token || activeExam || session?.role === 'Principal') return
    const syncData = async () => {
      try { setData(await api<Data>('/data', token)) }
      catch (error) { console.error('Automatic dashboard data refresh failed.', error) }
    }
    const interval = window.setInterval(() => void syncData(), 15000)
    return () => window.clearInterval(interval)
  }, [token, activeExam, session?.role])
  const showNotice = useCallback((message: string) => { setNotice(message); window.setTimeout(() => setNotice(''), 3000) }, [])
  useEffect(() => {
    if (session?.role !== 'Teacher') { lastReviewStatuses.current = null; return }
    const statuses = new Map(data.subjects.map((subject) => [subject.subject, { status: subject.status, rejection_reason: subject.rejection_reason, review_comment: subject.review_comment }]))
    if (!lastReviewStatuses.current) { lastReviewStatuses.current = statuses; return }
    const updates: string[] = []
    for (const subject of data.subjects) {
      const previous = lastReviewStatuses.current.get(subject.subject)
      const statusChanged = previous && previous.status !== subject.status
      const rejectionCommentChanged = previous && subject.status === 'rejected' && previous.rejection_reason !== subject.rejection_reason
      const approvalCommentChanged = previous && subject.status === 'approved' && previous.review_comment !== subject.review_comment
      if (previous && (statusChanged || rejectionCommentChanged || approvalCommentChanged) && (subject.status === 'approved' || subject.status === 'rejected')) {
        updates.push(subject.status === 'approved'
          ? `${subject.subject} questions have been approved.${subject.review_comment ? ` Admin comment: ${subject.review_comment}` : ''}`
          : `${subject.subject} was returned for corrections${subject.rejection_reason ? `: ${subject.rejection_reason}` : '.'}`)
        if (subject.status === 'rejected') setTab('Questions')
      }
    }
    lastReviewStatuses.current = statuses
    if (updates.length) showNotice(updates.join(' '))
  }, [data.subjects, session?.role, showNotice])
  // The server saves the moment the student starts, so their full time always counts from that moment.
  const beginExam = async (exam: Exam) => {
    if (data.examsOpen === false) { showNotice('Exams are unavailable because this school has run out of credits. Please tell your school admin.'); return }
    try {
      const result = await api<{ startedAt: number; endsAt: number; serverNow: number; expired: boolean }>(`/exams/${exam.id}/start`, token, { method: 'POST' })
      if (result.expired) {
        // The student's own time already ran out (for example they left and came back): submit what they have, which is nothing.
        try { await api('/submissions', token, { method: 'POST', body: JSON.stringify({ examId: exam.id, answers: {} }) }) } catch { /* already submitted */ }
        showNotice('Your time for this exam has ended, so it was submitted automatically.')
        await refresh()
        return
      }
      // Use the school server's clock for the timer, so a wrong clock on the computer cannot give extra or less time.
      examStartedAt.current = result.startedAt - (result.serverNow - Date.now())
      setActiveExam(exam)
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not start the exam.')
    }
  }

  function startSession(result: { token: string; user: Account }) {
    saveToken(result.token)
    setToken(result.token); setSession(result.user)
    setTab('Overview')
    setMenuOpen(false)
    showSchoolAddress(result.user.schoolSlug, result.user.role)
  }

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setLoading(true); setLoginError('')
    const values = new FormData(event.currentTarget)
    try {
      const identifier = String(values.get('identifier')).trim()
      const password = String(values.get('password') || '')
      const product = window.location.pathname.split('/').filter(Boolean)[0]?.toLowerCase() === 'sms' ? 'sms' : 'cbt'
      const result = await api<{ token: string; user: Account }>('/login', null, { method: 'POST', body: JSON.stringify({ role: loginRole, identifier, password, schoolSlug, product }) })
      if (enableBiometric && biometricAvailable) {
        try {
          await NativeBiometric.verifyIdentity({ title: 'Enable fingerprint sign-in', reason: 'Confirm your identity to enable fingerprint sign-in.' })
          await NativeBiometric.setCredentials({ username: identifier, password: password || 'student-id-login', server: biometricServer })
          setBiometricSaved(true)
        } catch { showNotice('Sign-in succeeded, but fingerprint setup was cancelled or failed.') }
      }
      startSession(result)
      if (result.user.role !== 'Principal') await refresh(result.token)
      else setData(emptyData)
    } catch (error) { setLoginError(error instanceof Error ? error.message : 'Unable to sign in.') } finally { setLoading(false) }
  }

  async function loginWithBiometric() {
    setBiometricLoading(true); setLoginError('')
    try {
      await NativeBiometric.verifyIdentity({ title: 'Sign in to TIMPRIEST EDU', reason: 'Verify your fingerprint to continue.' })
      const credentials = await NativeBiometric.getCredentials({ server: biometricServer })
      const product = window.location.pathname.split('/').filter(Boolean)[0]?.toLowerCase() === 'sms' ? 'sms' : 'cbt'
      const result = await api<{ token: string; user: Account }>('/login', null, { method: 'POST', body: JSON.stringify({ role: loginRole, identifier: credentials.username, password: credentials.password, schoolSlug, product }) })
      startSession(result)
      if (result.user.role !== 'Principal') await refresh(result.token)
      else setData(emptyData)
    } catch (error) { setLoginError(error instanceof Error ? error.message : 'Fingerprint sign-in failed. Use your regular sign-in details.') } finally { setBiometricLoading(false) }
  }

  // reloadPage: after a student's exam, the whole page reloads so the next student starts from a clean sign-in screen (desktop and browser only).
  function logout(reloadPage = false) {
    const slug = session?.schoolSlug
    const smsRoute = window.location.pathname.split('/').filter(Boolean)[0]?.toLowerCase() === 'sms'
    const goToSchool = () => {
      if (Capacitor.isNativePlatform()) return
      if (smsRoute) {
        window.location.assign(`/sms/${session?.role?.toLowerCase() || 'admin'}`)
        return
      }
      if (slug) window.location.assign(preserveAppRole(schoolRolePath(slug, session?.role || 'student')))
      else if (reloadPage) window.location.reload()
    }
    if (token) void api('/logout', token, { method: 'POST' }).catch(() => undefined).finally(goToSchool)
    else goToSchool()
    saveToken(null)
    setToken(null); setSession(null); setActiveExam(null); setSubmitted(false); setData(emptyData); setMenuOpen(false); setEntryPage('login')
    if (!Capacitor.isNativePlatform() && session?.schoolSlug && !smsRoute) window.location.assign(preserveAppRole(schoolRolePath(session.schoolSlug, session.role)))
  }

  async function addAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const values = new FormData(event.currentTarget); const role = String(values.get('role')) as Role
    try { await api('/users', token, { method: 'POST', body: JSON.stringify({ role, name: String(values.get('name')).trim(), username: String(values.get('username') || '').trim(), password: String(values.get('password') || ''), studentId: String(values.get('studentId') || '').trim().toUpperCase(), classSection: String(values.get('classSection') || '').trim() }) }); setShowAccountForm(false); await refresh(); showNotice(`${role} account created.`) } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not create account.') }
  }

  async function updateAccount(account: Account, values: { name: string; username: string; password: string; studentId: string; classSection: string }): Promise<boolean> {
    try {
      await api(`/users/${account.id}`, token, { method: 'PUT', body: JSON.stringify(values) })
      await refresh()
      showNotice(`${account.role} account updated.`)
      return true
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not update account.')
      return false
    }
  }

  async function deleteAccount(account: Account) { if (!window.confirm(`Delete ${account.name}'s ${account.role.toLowerCase()} account?`)) return; try { await api(`/users/${account.id}`, token, { method: 'DELETE' }); await refresh(); showNotice(`${account.name}'s account was deleted.`) } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not delete account.') } }

  async function addExam(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const values = new FormData(event.currentTarget); try { await api('/exams', token, { method: 'POST', body: JSON.stringify({ title: values.get('title'), subject: values.get('subject'), date: values.get('date'), time: values.get('time'), duration: values.get('duration'), questions: values.get('questions'), classSection: values.getAll('classSection').map(String).join(', '), shuffle: values.get('shuffle') === 'on', studentIds: values.getAll('studentIds').map(String) }) }); setShowExamForm(false); await refresh(); showNotice('Exam schedule published.') } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not schedule exam.') } }

  async function scheduleArchivedExam(details: { title: string; subject: string; date: string; time: string; duration: number; classSection: string; shuffle: boolean; studentIds: string[]; selectedQuestionIds: string[] }): Promise<boolean> {
    try {
      await api('/exams', token, { method: 'POST', body: JSON.stringify({ ...details, questions: details.selectedQuestionIds.length }) })
      await refresh()
      showNotice(`${details.title} scheduled with ${details.selectedQuestionIds.length} archived questions.`)
      return true
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not schedule archived questions.')
      return false
    }
  }

  async function deleteExam(exam: Exam) { if (!window.confirm(`Delete the ${exam.status.toLowerCase()} exam "${exam.title}"?`)) return; try { await api(`/exams/${exam.id}`, token, { method: 'DELETE' }); await refresh(); showNotice(`${exam.title} was deleted.`) } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not delete exam.') } }

  async function approveSubject(subject: string, comment: string): Promise<boolean> {
    try {
      await api(`/subjects/${encodeURIComponent(subject)}/approve`, token, { method: 'POST', body: JSON.stringify({ comment }) })
      await refresh()
      showNotice(`${subject} questions approved for students.`)
      return true
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not approve subject.'); return false }
  }

  async function rejectSubject(subject: string, reason: string): Promise<boolean> {
    try {
      await api(`/subjects/${encodeURIComponent(subject)}/reject`, token, { method: 'POST', body: JSON.stringify({ reason }) })
      await refresh()
      showNotice(`${subject} returned to the teacher for corrections.`)
      return true
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not reject subject.'); return false }
  }

  async function renameSubject(subject: string, name: string): Promise<boolean> {
    try {
      await api(`/subjects/${encodeURIComponent(subject)}/name`, token, { method: 'PUT', body: JSON.stringify({ name }) })
      await refresh()
      showNotice(`Subject renamed to ${name.trim()}.`)
      return true
    } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not rename subject.'); return false }
  }

  // Returns true once the server has accepted the exam. autoLogout is false when the student chose to log out themselves.
  async function submitExam(answers: Record<string, number>, autoLogout = true): Promise<boolean> {
    if (!activeExam) return false
    try {
      await api('/submissions', token, { method: 'POST', body: JSON.stringify({ examId: activeExam.id, answers, timeSpent: examStartedAt.current ? Math.round((Date.now() - examStartedAt.current) / 1000) : undefined }) })
      setSubmitted(true); showNotice('Exam submitted successfully.')
      if (autoLogout && session?.role === 'Student') window.setTimeout(() => logout(true), 5000)
      return true
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Could not submit exam.'
      if (/already submitted/i.test(text)) { setSubmitted(true); if (autoLogout && session?.role === 'Student') window.setTimeout(() => logout(true), 5000); return true }
      showNotice(text); return false
    }
  }

  // A student who logs out in the middle of an exam submits it. If sending fails they stay signed in, so no answers are lost.
  async function logoutClicked() {
    if (session?.role !== 'Student') { logout(); return }
    if (activeExam && !submitted) {
      if (loggingOut.current) return
      const total = data.questions.filter((question) => question.examId === activeExam.id || (!question.examId && question.subject === activeExam.subject)).length
      const answered = Object.keys(selectedAnswers).length
      if (!window.confirm(`Log out now? Your exam will be submitted automatically with what you have answered so far (${answered} of ${total} questions), and you cannot take it again.`)) return
      loggingOut.current = true
      const sent = await submitExam(selectedAnswers, false)
      loggingOut.current = false
      if (sent) logout(true)
      return
    }
    if (window.confirm('Log out now?')) logout()
  }

  function confirmSubmit() {
    if (window.confirm('Submit your exam now? You cannot take it again after you submit.')) void submitExam(selectedAnswers)
  }

  function renderLogin() {
    if (!route.role) return <RoleChooser schoolName={school?.name} schoolError={schoolError} onChoose={(role) => goTo({ slug: route.slug, role })} />
    const cleanLink = (value: string) => {
      const parts = value.trim().replace(/\/+$/, '').split('/').filter(Boolean)
      const cbtIndex = parts.findIndex((part) => part.toLowerCase() === 'cbt')
      return (cbtIndex >= 0 ? parts[cbtIndex + 1] : parts.at(-1))?.toLowerCase() || ''
    }
    return (
      <RoleSignIn
        role={route.role}
        schoolName={school?.name}
        needSchool={route.role === 'Student' && !route.slug}
        schoolError={schoolError}
        loading={loading}
        error={loginError}
        onSubmit={login}
        onSwitchRole={(role) => {
          if (window.location.pathname.split('/').filter(Boolean)[0]?.toLowerCase() === 'sms') {
            setRoute({ slug: '', role }); setEntryPage('login'); setLoginError('')
            if (!Capacitor.isNativePlatform()) window.history.pushState(null, '', `/sms/${role.toLowerCase()}`)
          } else goTo({ slug: route.slug, role })
        }}
        allowRoleSwitch={!appRole}
        onSchoolLink={(link) => goTo({ slug: cleanLink(link), role: 'Student' })}
        onRegister={route.role === 'Admin' && window.location.pathname.split('/').filter(Boolean)[0]?.toLowerCase() === 'sms' ? () => { setEntryPage('register'); setLoginError('') } : undefined}
        biometric={{ available: biometricAvailable, saved: biometricSaved, enable: enableBiometric, setEnable: setEnableBiometric, loading: biometricLoading, onSignIn: loginWithBiometric }}
        product={window.location.pathname.split('/').filter(Boolean)[0]?.toLowerCase() === 'sms' ? 'sms' : 'cbt'}
      />
    )
  }

  const resultInviteToken = new URLSearchParams(window.location.search).get('resultInvite')
  if (resultInviteToken) return <SmsResultInvitation token={resultInviteToken} />
  if (showWelcome) return <WelcomeLoading name={session ? (session.role === 'Teacher' ? session.name : session.schoolName || 'YOUR SCHOOL') : ''} />
  if (!session && entryPage === 'home') return <PublicHome onSignIn={() => goToProduct('cbt')} onRegister={() => { goToProduct('cbt'); setEntryPage('register') }} onSms={() => goToProduct('sms')} onPrep={() => window.location.assign('/prep')} />
  if (!session && entryPage === 'register') {
    const smsRegistration = window.location.pathname.split('/').filter(Boolean)[0]?.toLowerCase() === 'sms'
    return <AdminRegistration
      product={smsRegistration ? 'sms' : 'cbt'}
      onBack={smsRegistration ? () => { setEntryPage('login'); setLoginError('') } : goHome}
      onComplete={(slug) => {
        if (Capacitor.isNativePlatform()) setEntryPage('login')
        else window.location.assign(smsRegistration ? '/sms/admin' : schoolRolePath(slug, 'admin'))
      }}
    />
  }
  if (!session) return renderLogin()

  const isAdmin = session.role === 'Admin'
  const isTeacher = session.role === 'Teacher'
  const isStudent = session.role === 'Student'
  const isSmsRoute = window.location.pathname.split('/').filter(Boolean)[0]?.toLowerCase() === 'sms'
  const centre = session.schoolName || 'Your school'
  if (isSmsRoute) {
    if (session.role === 'Admin' || session.role === 'Teacher' || session.role === 'Principal') {
      return <SchoolManagement token={token} role={session.role} centre={centre} userName={session.name} onLogout={() => void logoutClicked()} menuOpen={menuOpen} onMenu={setMenuOpen} brandColor={data.brandColor} showNotice={showNotice} />
    }
    return (
      <SmsWorkspaceShell role="Student" centre={centre} userName={session.name} items={[]} tab="Access" onTab={() => undefined} onLogout={() => void logoutClicked()} menuOpen={menuOpen} onMenu={setMenuOpen} brandColor={data.brandColor}>
        <section className="sms-access-card">
          {notice && <div className="toast">✓ {notice}</div>}
          <div><p>STAFF ACCESS ONLY</p><h1>School Management is a staff workspace</h1><span>Sign in with an administrator, teacher, or principal account to continue.</span></div>
          <span className="sms-access-symbol" aria-hidden="true">S</span>
        </section>
      </SmsWorkspaceShell>
    )
  }
  const navItems: Tab[] = isAdmin ? ['Overview', 'Accounts', 'Teachers', 'Students', 'Schedule', 'Approvals', 'Archived', 'Results', 'Billing', 'Appearance', 'Profile'] : isTeacher ? ['Overview', 'Questions', 'My exams', 'Profile'] : isStudent ? ['Overview', 'My exams'] : []
  const examQuestions = activeExam ? data.questions.filter((question) => question.examId === activeExam.id || (!question.examId && question.subject === activeExam.subject)) : []

  return (
    <>
    <DashboardShell examMode={Boolean(activeExam) && !submitted} role={session.role} centre={centre} userName={session.name} detail={isStudent ? session.classSection : undefined} items={navItems} tab={tab} onTab={(item) => setTab(item as Tab)} onLogout={() => void logoutClicked()} menuOpen={menuOpen} onMenu={setMenuOpen} brandColor={data.brandColor}>
      <section className={tab === 'Results' ? 'content-wrap results-print-scope' : 'content-wrap'}>
        {notice && <div className="toast">✓ {notice}</div>}
        {activeExam
          ? <TimedExamRunner exam={activeExam} questions={examQuestions} selectedAnswers={selectedAnswers} setSelectedAnswers={setSelectedAnswers} submitted={submitted} submit={confirmSubmit} startedAt={examStartedAt.current} onTimeUp={() => submitExam(selectedAnswers, true)} exit={() => { setActiveExam(null); setSubmitted(false); setSelectedAnswers({}) }} />
          : <>
            <div className="intro">
              <div>
                <p className="eyebrow">{isAdmin ? 'Administrator console' : isTeacher ? 'Teacher workspace' : 'Student portal'}</p>
                <h1>{isAdmin ? `${greeting()}, ${session.name.split(' ')[0]}.` : `Welcome back, ${session.name.split(' ')[0]}.`}</h1>
                <p className="intro-copy">{isAdmin ? 'Manage your people, exams, schedules, and published results.' : isTeacher ? 'Prepare subject questions one step at a time.' : 'Your exam schedule is ready when you are.'}</p>
              </div>
              {isAdmin && <button className="primary-button" onClick={() => { setTab('Schedule'); setShowExamForm(true) }}>+ Create exam</button>}
              {isTeacher && <button className="primary-button" onClick={() => setTab('Questions')}>+ Set questions</button>}
              {isStudent && <button className="primary-button" onClick={() => { const next = data.exams.find((exam) => exam.status === 'Scheduled' && !exam.taken); setTab('My exams'); if (next) beginExam(next); else showNotice('No exam is available to start right now.') }}>Enter exam →</button>}
            </div>
            {isTeacher && data.subjects.length > 0 && <button className="teacher-review-summary" type="button" onClick={() => setTab('Questions')}>
              <strong>Subject review progress</strong>
              <span>{data.subjects.filter((item) => item.status === 'pending').length} pending</span>
              <span>{data.subjects.filter((item) => item.status === 'approved').length} approved</span>
              <span>{data.subjects.filter((item) => item.status === 'rejected').length} returned for corrections</span>
              <small>Open questions to review updates and make corrections →</small>
            </button>}
            {tab === 'Overview' && <Overview session={session} data={data} centre={centre} setTab={setTab} setActiveExam={beginExam} token={token} showNotice={showNotice} />}
            {['Accounts', 'Teachers', 'Students'].includes(tab) && isAdmin && <AccountsPanel accounts={data.users} token={token} selectedRole={tab === 'Teachers' ? 'Teacher' : tab === 'Students' ? 'Student' : null} onSelectRole={(role) => setTab(role === 'Teacher' ? 'Teachers' : 'Students')} showForm={showAccountForm} setShowForm={setShowAccountForm} addAccount={addAccount} updateAccount={updateAccount} deleteAccount={deleteAccount} refresh={refresh} showNotice={showNotice} />}
            {tab === 'Schedule' && isAdmin && <ExamSchedule exams={data.exams} students={data.users.filter((account) => account.role === 'Student').map((account) => ({ id: account.id, name: account.name, studentId: account.studentId || '', classSection: account.classSection || '' }))} classes={Array.from(new Set(data.users.filter((account) => account.role === 'Student' && account.classSection).map((account) => account.classSection as string)))} showForm={showExamForm} setShowForm={setShowExamForm} addExam={addExam} deleteExam={deleteExam} />}
            {tab === 'Questions' && isTeacher && <SubjectQuestionWizard questions={data.questions} exams={data.exams} submissions={data.teacherSubjects} token={token} refresh={refresh} showNotice={showNotice} aiReady={data.aiReady} aiRemaining={data.aiRemaining} />}
            {tab === 'My exams' && <ExamList exams={data.exams} student={isStudent} centre={centre} start={(exam) => { beginExam(exam); setSelectedAnswers({}); setSubmitted(false) }} />}
            {tab === 'Approvals' && isAdmin && <Approvals subjects={data.subjects} questions={data.questions} approve={approveSubject} reject={rejectSubject} rename={renameSubject} />}
            {tab === 'Archived' && isAdmin && <ArchivedQuestions questions={data.questions} exams={data.exams} students={data.users.filter((account) => account.role === 'Student').map((account) => ({ id: account.id, name: account.name, studentId: account.studentId || '', classSection: account.classSection || '' }))} classes={Array.from(new Set(data.users.filter((account) => account.role === 'Student' && account.classSection).map((account) => account.classSection as string)))} onSchedule={scheduleArchivedExam} showNotice={showNotice} />}
            {tab === 'Results' && isAdmin && <Results results={data.results} schoolName={centre} />}
            {tab === 'Billing' && isAdmin && (data.offline ? <OfflineBilling token={token} showNotice={showNotice} refresh={refresh} /> : <Billing token={token} showNotice={showNotice} refresh={refresh} />)}
            {tab === 'Appearance' && isAdmin && <SchoolAppearance color={data.brandColor || '#216445'} onSave={saveSchoolColor} />}
            {tab === 'Profile' && !isStudent && <Profile session={session} token={token} showNotice={showNotice} />}
          </>}
      </section>
    </DashboardShell>
    {isAdmin && <SupportWidget token={token} showNotice={showNotice} />}
    </>
  )
}

function Profile({ session, token, showNotice }: { session: Account; token: string | null; showNotice: (message: string) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const currentPassword = String(values.get('currentPassword') || '')
    const newPassword = String(values.get('newPassword') || '')
    if (newPassword !== String(values.get('confirmPassword') || '')) { setError('The new passwords do not match.'); return }
    setBusy(true); setError('')
    try {
      await api('/change-password', token, { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) })
      form.reset()
      showNotice('Password changed.')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not change the password.') } finally { setBusy(false) }
  }

  return (
    <>
      <div className="section-heading"><div><p className="eyebrow">Your account</p><h2>Profile</h2></div></div>
      <div className="profile-panel">
        <div className="profile-details">
          <strong>{session.name}</strong>
          <span>{session.role} · {session.username}</span>
          <span>{session.schoolName}</span>
        </div>
        <h3>Change password</h3>
        <p>Use at least 6 characters.</p>
        <form className="profile-form" onSubmit={submit}>
          <label>Current password<PasswordInput name="currentPassword" autoComplete="current-password" required /></label>
          <label>New password<PasswordInput name="newPassword" minLength={6} autoComplete="new-password" required /></label>
          <label>Confirm new password<PasswordInput name="confirmPassword" minLength={6} autoComplete="new-password" required /></label>
          {error && <p className="form-error">{error}</p>}
          <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving...' : 'Change password'}</button>
        </form>
      </div>
    </>
  )
}

type BillingInfo = { credits: number; pricePerCredit: number; minCredits: number; maxCredits: number; paymentsReady: boolean; hasEmail: boolean; ledger: { change: number; reason: string; created_at: string }[] }

function Billing({ token, showNotice, refresh }: { token: string | null; showNotice: (message: string) => void; refresh: () => Promise<void> | void }) {
  const [info, setInfo] = useState<BillingInfo | null>(null)
  const [credits, setCredits] = useState(100)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function load() {
    try { setInfo(await api<BillingInfo>('/billing', token)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not load billing.') }
  }

  useEffect(() => {
    void (async () => {
      const reference = new URLSearchParams(window.location.search).get('reference')
      if (reference) {
        try {
          const result = await api<{ status: string }>(`/billing/verify/${encodeURIComponent(reference)}`, token)
          showNotice(result.status === 'success' ? 'Payment received. Your credits have been added.' : 'Payment not confirmed yet. Tap Refresh in a moment.')
        } catch { showNotice('Could not confirm the payment yet. Tap Refresh in a moment.') }
        window.history.replaceState(null, '', window.location.pathname)
        await refresh()
      }
      await load()
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function buy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true); setError('')
    try {
      const result = await api<{ authorizationUrl: string }>('/billing/checkout', token, { method: 'POST', body: JSON.stringify({ credits, ...(email ? { email } : {}) }) })
      if (Capacitor.isNativePlatform()) { window.open(result.authorizationUrl, '_blank'); setBusy(false) } else window.location.href = result.authorizationUrl
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not start the payment.'); setBusy(false) }
  }

  async function reload() { await refresh(); await load(); showNotice('Balance updated.') }

  if (!info) return <p>{error || 'Loading billing...'}</p>
  const total = credits * info.pricePerCredit
  return (
    <>
      <div className="section-heading"><div><p className="eyebrow">Your school</p><h2>Billing</h2></div><button className="text-button" onClick={() => void reload()}>Refresh</button></div>
      <div className="profile-panel">
        <div className="profile-details">
          <strong>{info.credits} credits left</strong>
          <span>One credit is used each time a student submits an exam.</span>
          <span>₦{info.pricePerCredit.toLocaleString()} per credit</span>
        </div>
        <h3>Buy credits</h3>
        <p>Buy {info.minCredits} to {info.maxCredits.toLocaleString()} credits. Payment is handled securely by Paystack.</p>
        <form className="profile-form" onSubmit={buy}>
          <label>Number of credits<input type="number" min={info.minCredits} max={info.maxCredits} value={credits} onChange={(event) => setCredits(Number(event.target.value))} required /></label>
          {!info.hasEmail && <label>School email (for receipts)<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>}
          <p><strong>Total: ₦{total.toLocaleString()}</strong></p>
          {!info.paymentsReady && <p className="form-error">Payments are not switched on yet.</p>}
          {error && <p className="form-error">{error}</p>}
          <button className="primary-button" type="submit" disabled={busy || !info.paymentsReady}>{busy ? 'Opening Paystack...' : 'Pay with Paystack'}</button>
        </form>
        {info.ledger.length > 0 && <>
          <h3>Credit history</h3>
          {info.ledger.map((entry, index) => <p key={index}>{entry.change > 0 ? '+' : ''}{entry.change} · {entry.reason} · {new Date(entry.created_at).toLocaleDateString()}</p>)}
        </>}
      </div>
    </>
  )
}

type OfflineInfo = { credits: number; pricePerCredit: number; minCredits: number; maxCredits: number; linked: boolean; onlineSlug: string; lastSync: string; pending: { reference: string; credits: number }[]; ledger: { change: number; reason: string; created_at: string }[] }

function OfflineBilling({ token, showNotice, refresh }: { token: string | null; showNotice: (message: string) => void; refresh: () => Promise<void> | void }) {
  const [info, setInfo] = useState<OfflineInfo | null>(null)
  const [credits, setCredits] = useState(100)
  const [slug, setSlug] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function load() {
    try { setInfo(await api<OfflineInfo>('/offline/status', token)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not load billing.') }
  }

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), 20000) // pick up credits that arrive in the background
    return () => window.clearInterval(timer)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  async function post<T>(path: string, body: object): Promise<T> {
    return api<T>(path, token, { method: 'POST', body: JSON.stringify(body) })
  }

  async function run(action: () => Promise<void>) {
    setBusy(true); setError('')
    try { await action() } catch (failure) { setError(failure instanceof Error ? failure.message : 'Something went wrong.'); await load() } finally { setBusy(false) }
  }

  const link = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void run(async () => { await post('/offline/link', { slug, username, password }); setPassword(''); await load(); showNotice('Online account linked.') }) }
  const buy = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void run(async () => { const result = await post<{ authorizationUrl: string }>('/offline/checkout', { credits }); window.open(result.authorizationUrl, '_blank'); await load(); showNotice('Finish the payment in your browser, then come back and tap "I have paid, update my credits".') }) }
  const syncNow = () => void run(async () => { const result = await post<{ sent: number; received: number; conflicts: number }>('/offline/sync', {}); await refresh(); await load(); showNotice(`Sync finished. Sent ${result.sent}, received ${result.received}.${result.conflicts ? ` ${result.conflicts} duplicate account(s) were skipped.` : ''}`) })
  const unlink = () => void run(async () => { await post('/offline/unlink', {}); await load() })

  if (!info) return <p>{error || 'Loading billing...'}</p>
  const total = credits * info.pricePerCredit
  return (
    <>
      <div className="section-heading"><div><p className="eyebrow">This school computer</p><h2>Billing</h2></div></div>
      <div className="profile-panel">
        <div className="profile-details">
          <strong>{info.credits} credits left</strong>
          <span>One credit is used each time a student submits an exam. Exams stop at 0 credits.</span>
          <span>₦{info.pricePerCredit.toLocaleString()} per credit</span>
        </div>
        {error && <p className="form-error">{error}</p>}
        {!info.linked ? (
          <>
            <h3>Link your online account</h3>
            <p>Buying credits needs internet once. Sign in with the school admin account you registered on the online website. Exams keep working offline.</p>
            <form className="profile-form" onSubmit={link}>
              <label>Online school link name<input value={slug} onChange={(event) => setSlug(event.target.value)} placeholder="e.g. northbridge-school" required /></label>
              <label>Online admin username<input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="off" required /></label>
              <label>Online admin password<PasswordInput value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="off" required /></label>
              <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Linking...' : 'Link online account'}</button>
            </form>
          </>
        ) : (
          <>
            <h3>Credits and sync</h3>
            <p>Linked to <strong>{info.onlineSlug}</strong>. Your credits are the same on the website and on this computer. Every exam used here, and every purchase made on the website, appears on both after a sync. This computer syncs by itself every couple of minutes while it has internet, and you can sync right now. It also brings accounts, questions, exams and approvals up to date and sends exam results to the website. {info.lastSync ? `Last synced ${new Date(info.lastSync).toLocaleString()}.` : 'Not synced yet.'}</p>
            <button className="primary-button" type="button" onClick={syncNow} disabled={busy}>{busy ? 'Please wait...' : 'Sync now'}</button>
            <h3>Buy credits</h3>
            <p>This computer must be connected to the internet while you pay. Buy {info.minCredits} to {info.maxCredits.toLocaleString()} credits.</p>
            <form className="profile-form" onSubmit={buy}>
              <label>Number of credits<input type="number" min={info.minCredits} max={info.maxCredits} value={credits} onChange={(event) => setCredits(Number(event.target.value))} required /></label>
              <p><strong>Total: ₦{total.toLocaleString()}</strong></p>
              <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Please wait...' : 'Pay with Paystack'}</button>
            </form>
            <button className="secondary-button" type="button" onClick={syncNow} disabled={busy}>I have paid, update my credits</button>
            <p><button className="text-button" type="button" onClick={unlink} disabled={busy}>Unlink online account</button></p>
          </>
        )}
        {info.ledger.length > 0 && <>
          <h3>Credit history</h3>
          {info.ledger.map((entry, index) => <p key={index}>{entry.change > 0 ? '+' : ''}{entry.change} · {entry.reason} · {new Date(entry.created_at).toLocaleDateString()}</p>)}
        </>}
      </div>
    </>
  )
}

function Overview({ session, data, centre, setTab, setActiveExam, token = null, showNotice = () => undefined }: { session: Account; data: Data; centre: string; setTab: (tab: Tab) => void; setActiveExam: (exam: Exam) => void; token?: string | null; showNotice?: (message: string) => void }) {
  const pad = (count: number) => String(count).padStart(2, '0')
  const open = data.exams.filter((exam) => exam.status === 'Scheduled' && !exam.taken)
  const stats = session.role === 'Admin'
    ? [[pad(data.exams.length), 'Scheduled exams', 'Your school'], [pad(data.users.filter((item) => item.role === 'Student').length), 'Students', 'Active accounts'], [pad(data.users.filter((item) => item.role === 'Teacher').length), 'Teachers', 'Active accounts']]
    : session.role === 'Teacher'
      ? [[pad(data.exams.length), 'Assessments', 'School schedule'], [pad(data.questions.length), 'Questions saved', 'Question bank'], [pad(data.subjects.length), 'Subjects', 'Your school']]
      : [[pad(open.length), 'Upcoming exams', 'Ready to take'], [pad(data.exams.filter((exam) => exam.taken).length), 'Submitted', 'Completed exams'], ['--', 'Results', 'Managed by Admin']]
  return (
    <>
      {session.role === 'Admin' && <ConnectedNow token={token} showNotice={showNotice} />}
      <div className="stats-grid">{stats.map(([value, label, note]) => <article className="stat-card" key={label}><span className="stat-value">{value}</span><span className="stat-label">{label}</span><span className="stat-note">{note}</span></article>)}</div>
      <div className="section-heading"><div><p className="eyebrow">At a glance</p><h2>{session.role === 'Admin' ? 'School activity' : 'Upcoming sessions'}</h2></div><button className="text-button" onClick={() => setTab(session.role === 'Admin' ? 'Schedule' : 'My exams')}>View details <span>→</span></button></div>
      <div className="dashboard-grid">
        <section className="panel">
          <div className="panel-header"><div><h3>Exam schedule</h3><p>Published sessions for your school.</p></div></div>
          {data.exams.map((exam) => <div className="session" key={exam.id}>
            <div className="date-block"><strong>{new Date(`${exam.date}T00:00:00`).getDate()}</strong><span>{new Date(`${exam.date}T00:00:00`).toLocaleString('en', { month: 'short' }).toUpperCase()}</span></div>
            <div className="session-info"><div className="session-title">{exam.title} <span className={`tag ${exam.status === 'Scheduled' ? 'live' : 'draft'}`}>{exam.taken && session.role === 'Student' ? 'Submitted' : exam.status}</span></div><p>{exam.time} · {exam.duration} minutes · {exam.questions} questions</p><small>{exam.subject} · {centre}</small></div>
            {session.role === 'Student' && exam.status === 'Scheduled' && !exam.taken && <button className="start-link" onClick={() => setActiveExam(exam)}>Start →</button>}
          </div>)}
        </section>
        <section className="panel">
          <div className="panel-header"><div><h3>Quick actions</h3><p>Common tasks for your portal.</p></div></div>
          <div className="quick-actions">
            {session.role === 'Admin' && <><button onClick={() => setTab('Accounts')}>♙ <span>Manage accounts<small>Create or delete teachers and students</small></span>→</button><button onClick={() => setTab('Results')}>▥ <span>View exam results<small>Print result sheets as PDF</small></span>→</button></>}
            {session.role === 'Teacher' && <button onClick={() => setTab('Questions')}>✦ <span>Set subject questions<small>Use Next, Previous, and Submit</small></span>→</button>}
            {session.role === 'Student' && <button onClick={() => { if (open[0]) setActiveExam(open[0]) }}>▣ <span>Start next exam<small>Results are handled by the Admin</small></span>→</button>}
          </div>
        </section>
      </div>
    </>
  )
}

function ExamList({ exams, student, centre, start }: { exams: Exam[]; student: boolean; centre: string; start: (exam: Exam) => void }) {
  return (
    <>
      <div className="section-heading"><div><p className="eyebrow">Examination schedule</p><h2>{student ? 'Your exams' : 'Assigned examinations'}</h2></div></div>
      <div className="exam-cards">
        {exams.map((exam) => <article className="exam-card" key={exam.id}>
          <div className="exam-card-date"><strong>{new Date(`${exam.date}T00:00:00`).getDate()}</strong><span>{new Date(`${exam.date}T00:00:00`).toLocaleString('en', { month: 'short' }).toUpperCase()}</span></div>
          <div><h3>{exam.title}</h3><p>{exam.subject} · {exam.time} · {exam.duration} minutes</p><small>{exam.questions} questions · {centre}</small></div>
          {student && exam.taken ? <span className="tag draft">Submitted</span> : student && exam.status === 'Scheduled' && <button className="primary-button small-button" onClick={() => start(exam)}>Start exam</button>}
        </article>)}
      </div>
    </>
  )
}

function Results({ results, schoolName }: { results: Result[]; schoolName: string }) {
  const [query, setQuery] = useState('')
  const [exam, setExam] = useState('All')
  const [printing, setPrinting] = useState<Result[] | null>(null)
  const exams = Array.from(new Set(results.map((result) => result.exam_title))).sort()
  const words = query.trim().toLowerCase()
  const shown = results.filter((result) => (exam === 'All' || result.exam_title === exam) && (!words || `${result.student_name} ${result.student_id}`.toLowerCase().includes(words)))
  const slipCount = new Set(shown.map((result) => `${result.student_id || result.student_name}|${result.exam_date || result.id}`)).size

  // print the result slips: only the slips are shown on the page while the print window is open
  useEffect(() => {
    if (!printing) return
    document.body.classList.add('printing-slips')
    const finish = () => { document.body.classList.remove('printing-slips'); setPrinting(null) }
    window.addEventListener('afterprint', finish, { once: true })
    const start = window.setTimeout(() => window.print(), 250)
    const safety = window.setTimeout(finish, 180000)
    return () => { window.clearTimeout(start); window.clearTimeout(safety); window.removeEventListener('afterprint', finish); document.body.classList.remove('printing-slips') }
  }, [printing])

  return (
    <>
      <div className="section-heading"><div><p className="eyebrow">Administrator reports</p><h2>Exam results</h2></div><div className="results-actions"><button className="secondary-button" onClick={() => window.print()}>Print table</button><button className="primary-button" disabled={!shown.length} onClick={() => setPrinting(shown)}>Print result slips ({slipCount})</button></div></div>
      {results.length > 0 && (
        <div className="results-filter">
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search a student's name or ID" />
          <select value={exam} onChange={(event) => setExam(event.target.value)}><option value="All">All exams</option>{exams.map((title) => <option key={title} value={title}>{title}</option>)}</select>
          <small>Slips are printed for the results shown below. Search a name to print one student's slip.</small>
        </div>
      )}
      <div className="table-panel results-table">
        <div className="table-head"><span>Student</span><span>Exam</span><span>Score</span><span>Submitted</span></div>
        {shown.length
          ? shown.map((result) => <div className="table-row" key={result.id}><strong>{result.student_name}<small>{result.student_id}</small></strong><span>{result.exam_title}</span><span className="score-text">{result.score} / {result.total}</span><span>{new Date(result.submitted_at).toLocaleString()}</span></div>)
          : <div className="result-empty"><span>▥</span><h3>{results.length ? 'No results match your search' : 'No submitted results yet'}</h3><p>{results.length ? 'Try a different name or choose All exams.' : 'Student submissions will appear here for review and printing.'}</p></div>}
      </div>
      {printing && <SlipSheet results={printing} schoolName={schoolName} />}
    </>
  )
}

// Small pill in the corner: green while this device can reach the server, red when it cannot.
function ConnectionBadge() {
  const [connected, setConnected] = useState(true)
  useEffect(() => {
    let stopped = false
    const check = async () => {
      const controller = new AbortController()
      const timer = window.setTimeout(() => controller.abort(), 4000)
      try {
        const response = await fetch(`${API_BASE}/api/health`, { cache: 'no-store', signal: controller.signal })
        if (!stopped) setConnected(response.ok)
      } catch { if (!stopped) setConnected(false) } finally { window.clearTimeout(timer) }
    }
    void check()
    const interval = window.setInterval(() => void check(), 5000)
    return () => { stopped = true; window.clearInterval(interval) }
  }, [])
  return (
    <div
      className={`conn-badge ${connected ? 'ok' : 'lost'}`}
      role="status"
      aria-label={connected ? 'Connected to school server' : 'Disconnected from school server. Reconnecting...'}
      title={connected ? 'Connected to school server' : 'Disconnected from school server. Keep this window open. Reconnecting...'}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1 21h4V9H1v12zM23 10c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z" /></svg>
    </div>
  )
}

type ConnectedInfo = {
  students: number
  teachers: number
  people: { id: string; name: string; role: string; classSection: string; secondsAgo: number; connected: boolean }[]
  teachersSeen: { id: string; name: string; connected: boolean; lastSeen: string | null }[]
}

// How long ago, in plain words. After a day and a half it shows the date and time.
function timeAgo(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (seconds < 90) return `${seconds}s ago`
  if (seconds < 90 * 60) return `${Math.round(seconds / 60)} min ago`
  if (seconds < 36 * 3600) return `${Math.round(seconds / 3600)} h ago`
  return new Date(iso).toLocaleString()
}

// Admin dashboard: teachers with their last-seen time (kept even after the app is closed), and students connected right now.
function ConnectedNow({ token, showNotice }: { token: string | null; showNotice: (message: string) => void }) {
  const [info, setInfo] = useState<ConnectedInfo | null>(null)
  const reload = useRef<() => Promise<void>>(async () => undefined)
  useEffect(() => {
    let stopped = false
    const load = async () => { try { const result = await api<ConnectedInfo>('/connections', token); if (!stopped) setInfo(result) } catch { /* shown again on the next check */ } }
    reload.current = load
    void load()
    const interval = window.setInterval(() => void load(), 10000)
    return () => { stopped = true; window.clearInterval(interval) }
  }, [token])
  const signOut = async (person: { id: string; name: string }) => {
    if (!window.confirm(`Sign ${person.name} out now? If they are in the middle of an exam, answers they have not submitted will be lost.`)) return
    try { await api(`/users/${person.id}/logout`, token, { method: 'POST' }); showNotice(`${person.name} was signed out.`); await reload.current() } catch (error) { showNotice(error instanceof Error ? error.message : 'Could not sign them out.') }
  }
  if (!info) return null
  return (
    <section className="panel connected-panel">
      <div className="panel-header"><div><h3>Teachers and students</h3><p>{info.teachers} teacher{info.teachers === 1 ? '' : 's'} and {info.students} student{info.students === 1 ? '' : 's'} connected right now.</p></div></div>
      <h4 className="connected-heading">Teachers</h4>
      {info.teachersSeen.length === 0
        ? <p className="connected-empty">No teacher accounts yet.</p>
        : <ul className="connected-list">{info.teachersSeen.map((teacher) => <li key={teacher.id} className={teacher.connected ? 'on' : 'off'}><span className="conn-dot" /><strong>{teacher.name}</strong><em title={teacher.lastSeen ? new Date(teacher.lastSeen).toLocaleString() : ''}>{teacher.connected ? 'Connected now' : teacher.lastSeen ? `Last seen ${timeAgo(teacher.lastSeen)}` : 'Has not signed in yet'}</em>{teacher.lastSeen && <button className="text-button signout-button" type="button" onClick={() => void signOut(teacher)}>Sign out</button>}</li>)}</ul>}
      <h4 className="connected-heading">Students</h4>
      {info.people.length === 0
        ? <p className="connected-empty">No students connected in the last few minutes.</p>
        : <ul className="connected-list">{info.people.map((person) => <li key={person.id} className={person.connected ? 'on' : 'off'}><span className="conn-dot" /><strong>{person.name}</strong><span>{person.classSection}</span><em>{person.connected ? 'Connected' : `Disconnected ${timeAgo(new Date(Date.now() - person.secondsAgo * 1000).toISOString())}`}</em><button className="text-button signout-button" type="button" onClick={() => void signOut(person)}>Sign out</button></li>)}</ul>}
    </section>
  )
}

function App() {
  if (window.location.pathname.replace(/\/+$/, '') === '/creator') return <CreatorPage /> // the owner's tools, only on the website
  if (window.location.pathname.replace(/\/+$/, '') === '/prep/ambassador') return <PrepAmbassador />
  if (window.location.pathname.replace(/\/+$/, '') === '/prep') return <PrepPlatform />
  return <><AppInner /><ConnectionBadge /></>
}

export default App
