import AccountUsage from './components/AccountUsage'
import MyAccount from './components/MyAccount'
import UsageManager from './components/UsageManager'
import PublicSettings from './components/PublicSettings'
import AdministratorManager from './AdministratorManager'
import ServiceSettings from './components/ServiceSettings'
import { useCallback, useEffect, useState } from 'react'
import './App.css'
import TokenManager from './components/TokenManager'

interface User {
  id: string
  middleName: string
  displayName: string
  age: number
  nationality: string
  phone: string
  website: string
  password: string
  synthetic: boolean
  firstName: string
  lastName: string
  username: string
  email: string
  dateOfBirth: string
  address: {
    street: string
    city: string
    state: string
    postcode: string
    country: string
  }
}

const exportFields: (keyof User)[] = [
  'id', 'firstName', 'middleName', 'lastName',
  'displayName', 'username', 'email', 'dateOfBirth',
  'age', 'nationality', 'phone', 'website',
  'password', 'address', 'synthetic'
]

function csvCell(value: unknown) {
  let text = typeof value === 'object'
    ? JSON.stringify(value)
    : String(value ?? '')

  // Prevent spreadsheet formula interpretation.
  if (/^[\\s]*[=+@-]/.test(text) || /^[\\t\\r\\n]/.test(text)) {
    text = "'" + text
  }

  return '"' + text.replaceAll('"', '""') + '"'
}

function App() {
  const [tab, setTab] = useState('generate')

  const [authenticated, setAuthenticated] = useState(false)
  const [role, setRole] = useState<'platform-admin' | 'user' | null>(null)
  const [accountName, setAccountName] = useState('')
  const isAdmin = role === 'platform-admin'
  const [checkingSession, setCheckingSession] = useState(true)
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('')
  const [loginError, setLoginError] = useState('')

  useEffect(() => {
    fetch('/api/v1/admin/auth/session')
      .then(async response => {
        if (!response.ok) {
          setAuthenticated(false)
          return
        }

        const session = await response.json()

        if (session.role !== 'platform-admin' && session.role !== 'user') {
          setAuthenticated(false)
          return
        }

        setRole(session.role)
        setAccountName(session.username)
        setAuthenticated(true)
      })
      .catch(() => setAuthenticated(false))
      .finally(() => setCheckingSession(false))
  }, [])

  async function login() {
    setLoginError('')

    try {
      const response = await fetch('/api/v1/admin/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Portfolio-CSRF': '1' },
        body: JSON.stringify({ username, password })
      })

      setPassword('')

      if (!response.ok) {
        setLoginError('Sign in failed. Check your credentials.')
        return
      }

      const session = await response.json()

      if (session.role !== 'platform-admin' && session.role !== 'user') {
        setLoginError('Account role is unavailable.')
        return
      }

      setRole(session.role)
      setAccountName(session.username)
      setTab('generate')
      setSettingsReady(false)
      setAuthenticated(true)
    } catch {
      setPassword('')
      setLoginError('Unable to connect to the server.')
    }
  }

  async function logout() {
    try {
      const response = await fetch('/api/v1/admin/auth/logout', {
        method: 'POST',
        headers: { 'X-Portfolio-CSRF': '1' }
      })

      if (!response.ok) throw new Error('Sign out failed')

      setAuthenticated(false)
      setRole(null)
      setAccountName('')
      setTab('generate')
      setUsers([])
      setError('')
    } catch {
      setError('Unable to sign out. Please try again.')
    }
  }
  const [country, setCountry] = useState('AU')
  const [count, setCount] = useState(5)
  const [maxBatchSize, setMaxBatchSize] = useState(100)
  const [settingsReady, setSettingsReady] = useState(false)
  const [seed, setSeed] = useState('')
  const [users, setUsers] = useState<User[]>([])
  const [selectedFields, setSelectedFields] = useState<(keyof User)[]>(
    exportFields.filter(field => field !== 'password')
  )
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const onUnauthorized = useCallback(() => {
    setAuthenticated(false)
    setRole(null)
    setAccountName('')
    setTab('generate')
    setUsers([])
  }, [setAuthenticated, setUsers])

  useEffect(() => {
    if (!authenticated || tab !== 'generate') return

    const controller = new AbortController()

    async function loadDefaults() {
      try {
        const response = await fetch('/api/v1/admin/account/generation-settings', {
          signal: controller.signal
        })

        if (controller.signal.aborted) return

        if (response.status === 401) {
          onUnauthorized()
          return
        }

        if (!response.ok) {
          throw new Error('Unable to load generation settings')
        }

        const settings = await response.json()

        if (!controller.signal.aborted) {
          setCountry(settings.defaultCountry)
          setCount(settings.defaultCount)
          setMaxBatchSize(settings.maxBatchSize)
          setSettingsReady(true)
          setError('')
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setSettingsReady(false)
          setError(err instanceof Error ? err.message : 'Settings unavailable')
        }
      }
    }

    void loadDefaults()
    return () => controller.abort()
  }, [authenticated, tab, onUnauthorized])

  async function generate() {
    setLoading(true)
    setError('')

    try {
      const response = await fetch('/api/v1/admin/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Portfolio-CSRF': '1' },
        body: JSON.stringify({
          country,
          count,
          ...(seed.trim() ? { seed: Number(seed) } : {})
        })
      })

      if (response.status === 401) {
        setAuthenticated(false)
        setRole(null)
        setAccountName('')
        setTab('generate')
        setUsers([])
        return
      }

      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(data.error || `Generation failed (${response.status})`)
      }

      const data = await response.json()
      setUsers(data.results)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Generation failed')
    } finally {
      setLoading(false)
    }
  }

  function download(format: 'json' | 'csv') {
    const records = users.map(user =>
      Object.fromEntries(
        selectedFields.map(field => [field, user[field]])
      )
    )

    const content = format === 'json'
      ? JSON.stringify(records, null, 2)
      : [
          selectedFields.map(csvCell).join(','),
          ...records.map(record =>
            selectedFields.map(field => csvCell(record[field])).join(',')
          )
        ].join('\\r\\n')

    const blob = new Blob(
      [content],
      { type: format === 'json'
          ? 'application/json'
          : 'text/csv;charset=utf-8' }
    )

    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `random-users.${format}`
    link.click()
    URL.revokeObjectURL(url)
  }

  if (checkingSession) {
    return <main><p>Checking session…</p></main>
  }

  if (!authenticated) {
    return (
      <main className="login-page">
        <section className="panel login-panel">
          <span className="brand">RANDOM USER</span>
          <h1>Random User API</h1>
          <p>Sign in to your Random User API account.</p>
          <p><a href="/">Return to public generator</a></p>

          <form onSubmit={event => {
            event.preventDefault()
            void login()
          }}>
            <label>
            Username
            <input
              type="text"
              name="username"
              autoComplete="username"
              value={username}
              onChange={event => setUsername(event.target.value)}
              required
            />
          </label>
          <label>
Password
<input
                type="password"
                autoComplete="current-password"
                autoFocus
                required
                value={password}
                onChange={e => setPassword(e.target.value)}
              />
            </label>

            <button type="submit">Sign in</button>
          </form>

          {loginError && (
            <p role="alert" className="error">{loginError}</p>
          )}
        </section>
      </main>
    )
  }

  return (
    <main>
      <header>
        <div className="account-bar">
          <a href="/">Public generator</a>
          <span>{accountName} · {isAdmin ? 'Platform Administrator' : 'User'}</span>
          <button className="secondary" onClick={logout}>
            Sign out
          </button>
        </div>
        <span className="brand">RANDOM USER</span>
        <h1>Random User API</h1>
        <p>Synthetic user data for application development and testing.</p>
      </header>

      <nav className="console-nav" aria-label="Console navigation">
        {(isAdmin ? [
          ['generate', 'Generate'],
          ['tokens', 'API Credentials'],
          ['usage', 'Usage'],
          ['administrators', 'Accounts'],
          ['settings', 'Settings'],
          ['account', 'My Account'],
          ['docs', 'API Documentation']
        ] : [
          ['generate', 'Generate'],
          ['tokens', 'API Credentials'],
          ['usage', 'My Usage'],
          ['account', 'My Account'],
          ['docs', 'API Documentation']
        ]).map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? 'selected' : ''}
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => {
              if (id === 'generate' && tab !== 'generate') {
                setSettingsReady(false)
              }
              setTab(id)
            }}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === 'tokens' && (
        <TokenManager
          key={role}
          ownedOnly={!isAdmin}
          onUnauthorized={onUnauthorized}
        />
      )}

      {isAdmin && tab === 'usage' && (
        <UsageManager onUnauthorized={onUnauthorized} />
      )}

      {isAdmin && tab === 'administrators' && (
        <AdministratorManager onUnauthorized={onUnauthorized} />
      )}

      {isAdmin && tab === 'settings' && (
        <>
          <ServiceSettings onUnauthorized={onUnauthorized} />
          <PublicSettings onUnauthorized={onUnauthorized} />
        </>
      )}

      {!isAdmin && tab === 'usage' && (
        <AccountUsage onUnauthorized={onUnauthorized} />
      )}

      {tab === 'account' && role && (
        <MyAccount
          username={accountName}
          role={role}
          onUnauthorized={onUnauthorized}
        />
      )}

      {tab === 'docs' && (
        <section className="panel">
          <h2>API Documentation</h2>
          <p>Generate synthetic users through the versioned REST API.</p>
          <pre>GET /api/v1/users</pre>
          <p>Authentication: Bearer API token</p>
          <h3>Query parameters</h3>
          <table>
            <thead>
              <tr><th>Parameter</th><th>Values</th><th>Default</th></tr>
            </thead>
            <tbody>
              <tr><td>country</td><td>AU, GB, US</td><td>Configured default</td></tr>
              <tr><td>count</td><td>1 to configured maximum</td><td>Configured default</td></tr>
              <tr><td>seed</td><td>Optional integer</td><td>Random</td></tr>
            </tbody>
          </table>
          <h3>Response codes</h3>
          <p>200 — Success</p>
          <p>400 — Invalid parameters</p>
          <p>401 — Missing or invalid credentials</p>
          <p>429 — Quota exceeded</p>
        </section>
      )}

      {tab === 'generate' && (
      <>
      <section className="panel">
        <h2>Generate users</h2>

        <form onSubmit={event => {
          event.preventDefault()
          void generate()
        }}>
          <div className="controls">
            <label>
              Country
              <select value={country}
                onChange={e => setCountry(e.target.value)}>
                <option value="AU">Australia</option>
                <option value="GB">United Kingdom</option>
                <option value="US">United States</option>
              </select>
            </label>

            <label>
              Number of users
              <input type="number" min="1" max={maxBatchSize}
                required value={count}
                onChange={e => setCount(Number(e.target.value))} />
            </label>

            <label>
              Seed (optional)
              <input type="number" min="0" max="2147483647"
                placeholder="Random"
                value={seed}
                onChange={e => setSeed(e.target.value)} />
            </label>
          </div>

          <button type="submit" disabled={loading || !settingsReady}>
            {loading ? 'Generating…' : 'Generate users'}
          </button>
        </form>

        {error && <p role="alert" className="error">{error}</p>}
      </section>

      {users.length > 0 && (
        <section className="panel">
          <div className="results-header">
            <h2>{users.length} generated users</h2>
            <div className="button-group">
              <button className="secondary"
                disabled={!selectedFields.length}
                onClick={() => download('json')}>
                Download JSON
              </button>
              <button className="secondary"
                disabled={!selectedFields.length}
                onClick={() => download('csv')}>
                Download CSV
              </button>
            </div>
          </div>

          <details>
            <summary>Select export fields ({selectedFields.length})</summary>
            <div className="export-fields">
              {exportFields.map(field => (
                <label className="inline-check" key={field}>
                  <input type="checkbox"
                    checked={selectedFields.includes(field)}
                    onChange={e => setSelectedFields(previous =>
                      e.target.checked
                        ? exportFields.filter(item =>
                            item === field || previous.includes(item))
                        : previous.filter(item => item !== field)
                    )}
                  />
                  {field}
                </label>
              ))}
            </div>
          </details>

          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Username</th>
                  <th>Email</th>
                  <th>Date of birth</th>
                  <th>Address</th>
                </tr>
              </thead>
              <tbody>
                {users.map(user => (
                  <tr key={user.id}>
                    <td>{user.firstName} {user.lastName}</td>
                    <td>{user.username}</td>
                    <td>{user.email}</td>
                    <td>{user.dateOfBirth}</td>
                    <td>
                      {user.address.street}<br />
                      {user.address.city}, {user.address.state}<br />
                      {user.address.postcode}, {user.address.country}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      </>
      )}

      <footer>Developer Tools · Synthetic data only</footer>
    </main>
  )
}

export default App
