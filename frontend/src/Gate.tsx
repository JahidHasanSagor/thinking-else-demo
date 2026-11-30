// Passcode screen shown before the app when the server has APP_PASSCODE set.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'

export default function Gate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'checking' | 'locked' | 'open'>('checking')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    fetch('/api/session')
      .then((r) => r.json())
      .then((s) => setState(s.required && !s.unlocked ? 'locked' : 'open'))
      .catch(() => setState('open')) // backend down: let the app show its own message
  }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!code || busy) return
    setBusy(true); setError(null)
    try {
      const r = await fetch('/api/session/unlock', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passcode: code }),
      })
      if (r.ok) setState('open')
      else { setError(r.status === 401 ? 'Wrong passcode. Try again.' : `Error ${r.status}`); setCode('') }
    } catch {
      setError('Could not reach the server.')
    }
    setBusy(false)
  }

  if (state === 'open') return <>{children}</>
  if (state === 'checking') return null
  return (
    <div className="gate">
      <form className="gate-card" onSubmit={submit}>
        <div className="gate-mark" aria-hidden>
          <svg width="18" height="20" viewBox="0 0 10 11"><rect x="1" y="5" width="8" height="6" rx="1" fill="currentColor" /><path d="M3 5V3.5a2 2 0 0 1 4 0V5" stroke="currentColor" strokeWidth="1.4" fill="none" /></svg>
        </div>
        <h1>Research Innovation Potential Assessor</h1>
        <p>This demo is private. Enter the passcode to continue.</p>
        <label htmlFor="passcode">Passcode</label>
        <input id="passcode" type="password" autoFocus autoComplete="current-password" value={code}
          onChange={(e) => setCode(e.target.value)} aria-invalid={!!error} />
        {error && <p className="gate-err" role="alert">{error}</p>}
        <button className="btn" type="submit" disabled={!code || busy}>{busy ? 'Checking…' : 'Unlock'}</button>
      </form>
    </div>
  )
}
