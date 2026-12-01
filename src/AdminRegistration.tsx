import { useState } from 'react'
import type { FormEvent } from 'react'
import { API_BASE } from './apiBase'
import PasswordInput from './PasswordInput'

type Props = { onBack: () => void; onComplete: (schoolSlug: string) => void; product?: 'cbt' | 'sms' }

export default function AdminRegistration({ onBack, onComplete, product = 'cbt' }: Props) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    const values = new FormData(event.currentTarget)
    try {
      const response = await fetch(`${API_BASE}/api/register-admin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          schoolName: values.get('schoolName'),
          name: values.get('name'),
          username: values.get('username'),
          password: values.get('password'),
          email: values.get('email')
        })
      })
      const body = await response.json().catch(() => ({ error: 'Could not create the school account.' }))
      if (!response.ok) { setError(body.error || 'Could not create the school account.'); setBusy(false); return }
      setBusy(false)
      onComplete(body.school.slug)
    } catch {
      setError('Could not reach the server. Check your connection and try again.')
      setBusy(false)
    }
  }

  if (product === 'sms') {
    return <div className="sms-auth sms-auth-register">
      <header className="sms-auth-header">
        <a className="sms-auth-brand" href="/sms"><img src="/logo.svg" alt="" /><span><strong>TIMPRIEST EDU</strong><small>School management</small></span></a>
      </header>
      <main className="sms-auth-main">
        <section className="sms-auth-context">
          <p>School registration · academic operations</p>
          <h1>Start your exam centre.</h1>
          <p>Create your school and its first Admin account. Teachers and Students are added from the Admin dashboard.</p>
          <div className="sms-auth-report" aria-hidden="true">
            <header><span><small>TERM REPORT</small><strong>First Term · 2026/2027</strong></span><b>A</b></header>
            <div className="sms-auth-subject"><span>Mathematics</span><strong>A</strong><i><em style={{ width: '84%' }} /></i></div>
            <div className="sms-auth-subject"><span>English Language</span><strong>B+</strong><i><em style={{ width: '73%' }} /></i></div>
            <div className="sms-auth-subject"><span>Basic Science</span><strong>A</strong><i><em style={{ width: '90%' }} /></i></div>
            <footer><small>CLASS AVERAGE</small><strong>86.4%</strong></footer>
            <span className="sms-auth-seal">✓<small>VERIFIED</small></span>
          </div>
        </section>
        <section className="sms-auth-card">
          <button className="sms-auth-back" type="button" onClick={onBack}>← Back to homepage</button>
          <span className="sms-auth-role-badge">SCHOOL ADMIN</span>
          <h2>Register your school</h2>
          <p className="sms-auth-form-intro">This account will manage your entire examination centre.</p>
          <form onSubmit={submit}>
            <label>School name<input name="schoolName" placeholder="Enter your school's name" required /></label>
            <label>Your full name<input name="name" placeholder="Enter your full name" required /></label>
            <label>School email (for payment receipts)<input name="email" type="email" placeholder="school@example.com" autoComplete="email" required /></label>
            <label>Admin username<input name="username" placeholder="Choose a username" autoComplete="username" required /></label>
            <label>Password<PasswordInput name="password" placeholder="At least 6 characters" minLength={6} autoComplete="new-password" required /></label>
            {error && <p className="sms-auth-error">{error}</p>}
            <button className="sms-auth-submit" type="submit" disabled={busy}>{busy ? 'Creating school...' : 'Create school account'}</button>
          </form>
          <p className="sms-auth-form-intro">After registering you get your school's own sign-in link to share with teachers and students.</p>
        </section>
      </main>
      <footer className="sms-auth-footer"><span>© 2026 TIMPRIEST EDU. All rights reserved.</span><span>School records stay private to your campus.</span></footer>
    </div>
  }

  return (
    <div className="login-page registration-page">
      <div className="login-art">
        <div className="brand light"><img className="brand-logo" src="/logo.svg" alt="" /><span>TIMPRIEST EDU</span></div>
        <div className="art-copy">
          <p className="eyebrow">School registration</p>
          <h1>Start your<br /><em>exam centre.</em></h1>
          <p>Create your school and its first Admin account. Teachers and Students are added from the Admin dashboard.</p>
        </div>
        <div className="art-footer"><span className="status-dot" /> Secure · Separate data for every school</div>
      </div>
      <div className="login-panel">
        <div className="login-box">
          <button className="back-link" type="button" onClick={onBack}>← Back to homepage</button>
          <p className="eyebrow">Create Admin account</p>
          <h2>Register your school</h2>
          <p className="login-subtitle">This account will manage your entire examination centre.</p>
          <form onSubmit={submit}>
            <label>School name<input name="schoolName" placeholder="Enter your school's name" required /></label>
            <label>Your full name<input name="name" placeholder="Enter your full name" required /></label>
            <label>School email (for payment receipts)<input name="email" type="email" placeholder="school@example.com" autoComplete="email" required /></label>
            <label>Admin username<input name="username" placeholder="Choose a username" autoComplete="username" required /></label>
            <label>Password<PasswordInput name="password" placeholder="At least 6 characters" minLength={6} autoComplete="new-password" required /></label>
            {error && <p className="form-error">{error}</p>}
            <button className="primary-button full" type="submit" disabled={busy}>{busy ? 'Creating school...' : 'Create school account'} <span>→</span></button>
          </form>
          <p className="login-hint">After registering you get your school's own sign-in link to share with teachers and students.</p>
        </div>
        <p className="copyright">TIMPRIEST EDU · CBT Suite</p>
      </div>
    </div>
  )
}
