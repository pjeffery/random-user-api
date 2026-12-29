import { useState } from 'react'

export default function MyAccount({
  username,
  role,
  onUnauthorized
}: {
  username: string
  role: string
  onUnauthorized: () => void
}) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [changed, setChanged] = useState(false)

  async function changePassword() {
    if (busy) return

    setError('')

    if (password !== confirmation) {
      setError('The new passwords do not match.')
      return
    }

    setBusy(true)

    try {
      const response = await fetch('/api/v1/admin/account/password', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Portfolio-CSRF': '1'
        },
        body: JSON.stringify({ currentPassword, password })
      })

      if (response.status === 401) {
        onUnauthorized()
        return
      }

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Unable to change password')
      }

      setCurrentPassword('')
      setPassword('')
      setConfirmation('')
      setChanged(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password change failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel">
      <h2>My Account</h2>
      <p><strong>Username:</strong> {username}</p>
      <p><strong>Role:</strong> {
        role === 'platform-admin' ? 'Platform Administrator' : 'User'
      }</p>

      {changed ? (
        <div role="status">
          <p>Password changed successfully. Please sign in again.</p>
          <button onClick={onUnauthorized}>Sign in again</button>
        </div>
      ) : (
        <>
          <h3>Change password</h3>
          <p>
            Use at least 12 characters. Changing your password
            invalidates existing sign-in sessions.
          </p>

          <form onSubmit={event => {
            event.preventDefault()
            void changePassword()
          }}>
            <fieldset disabled={busy}>
              <label>
                Current password
                <input type="password"
                  autoComplete="current-password"
                  required value={currentPassword}
                  onChange={event => setCurrentPassword(event.target.value)}
                />
              </label>
              <label>
                New password
                <input type="password"
                  autoComplete="new-password"
                  required minLength={12} value={password}
                  onChange={event => setPassword(event.target.value)}
                />
              </label>
              <label>
                Confirm new password
                <input type="password"
                  autoComplete="new-password"
                  required minLength={12} value={confirmation}
                  onChange={event => setConfirmation(event.target.value)}
                />
              </label>
              <button type="submit">
                {busy ? 'Changing password…' : 'Change password'}
              </button>
            </fieldset>
          </form>

          {error && <p role="alert" className="error">{error}</p>}
        </>
      )}
    </section>
  )
}
