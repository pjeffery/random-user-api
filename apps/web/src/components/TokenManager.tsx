import { useCallback, useEffect, useState } from 'react'

interface Token {
  _id: string
  name: string
  prefix: string
  active: boolean
  createdAt: string
  expiresAt: string | null
  lastUsedAt: string | null
  requestLimit: number
  userLimit: number
  requestsUsed: number
  usersGenerated: number
}

function status(token: Token) {
  if (!token.active) return 'Revoked'
  if (token.expiresAt &&
      new Date(token.expiresAt).getTime() <= Date.now()) {
    return 'Expired'
  }
  return 'Active'
}

function formatDate(value: string | null) {
  return value
    ? new Date(value).toLocaleDateString('en-AU')
    : 'Never'
}

function Quota({
  label, used, limit
}: {
  label: string
  used: number
  limit: number
}) {
  const percent = Math.min(100, used / limit * 100)

  return (
    <div className="quota">
      <div className="quota-label">
        <span>{label}</span>
        <span>{used.toLocaleString()} / {limit.toLocaleString()}</span>
      </div>
      <div className="quota-track">
        <div
          className={percent >= 90 ? 'quota-fill warning' : 'quota-fill'}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  )
}

export default function TokenManager({
  usageOnly = false,
  ownedOnly = false,
  onUnauthorized
}: {
  usageOnly?: boolean
  ownedOnly?: boolean
  onUnauthorized: () => void
}) {
  const endpoint = ownedOnly
    ? '/api/v1/admin/account/credentials'
    : '/api/v1/admin/tokens'

  const [tokens, setTokens] = useState<Token[]>([])
  const [maxUserCredentials, setMaxUserCredentials] =
    useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [requestLimit, setRequestLimit] = useState(1000)
  const [userLimit, setUserLimit] = useState(10000)
  const [expiry, setExpiry] = useState('30')
  const [newToken, setNewToken] = useState('')
  const [copied, setCopied] = useState(false)
  const [showInactive, setShowInactive] = useState(false)
  const [revokeId, setRevokeId] = useState<string | null>(null)
  const [rotating, setRotating] = useState(false)
  const [issuedByRotation, setIssuedByRotation] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')

    try {
      const response = await fetch(endpoint)

      if (response.status === 401) {
        onUnauthorized()
        return
      }

      if (!response.ok) throw new Error('Unable to load tokens')

      const data = await response.json()
      setMaxUserCredentials(
        Number.isInteger(data.maxUserCredentials)
          ? data.maxUserCredentials : null
      )
      setTokens(Array.isArray(data) ? data : data.results ?? data.tokens ?? [])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed')
    } finally {
      setLoading(false)
    }
  }, [onUnauthorized, endpoint])

  useEffect(() => {
    const controller = new AbortController()

    async function initialise() {
      try {
        const response = await fetch(endpoint, {
          signal: controller.signal
        })

        if (controller.signal.aborted) return

        if (response.status === 401) {
          onUnauthorized()
          return
        }

        if (!response.ok) {
          throw new Error('Unable to load tokens')
        }

        const data = await response.json()

        if (!controller.signal.aborted) {
          setMaxUserCredentials(
            Number.isInteger(data.maxUserCredentials)
              ? data.maxUserCredentials : null
          )
          setTokens(Array.isArray(data) ? data : data.results ?? data.tokens ?? [])
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Request failed')
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    void initialise()

    return () => controller.abort()
  }, [onUnauthorized, endpoint])

  async function openCreate() {
    if (creating || busy || newToken || revokeId) return

    setName('')
    setCopied(false)
    setIssuedByRotation(false)
    setError('')

    if (ownedOnly) {
      setCreating(true)
      return
    }

    setBusy(true)
    setError('')

    try {
      const response = await fetch('/api/v1/admin/settings')

      if (response.status === 401) {
        onUnauthorized()
        return
      }

      if (!response.ok) {
        throw new Error('Unable to load token defaults')
      }

      const settings = await response.json()

      setRequestLimit(settings.defaultRequestLimit)
      setUserLimit(settings.defaultUserLimit)
      setExpiry(String(settings.defaultExpiryDays))
      setCreating(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Settings unavailable')
    } finally {
      setBusy(false)
    }
  }

  function closeCreate() {
    if (busy) return
    setCreating(false)
    setIssuedByRotation(false)
    setNewToken('')
    setCopied(false)
    setName('')
    setError('')
  }

  async function create() {
    if (busy || newToken) return
    setBusy(true)
    setError('')

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Portfolio-CSRF': '1' },
        body: JSON.stringify(ownedOnly ? { name } : {
          name,
          requestLimit,
          userLimit,
          expiresInDays: expiry === 'never' ? null : Number(expiry)
        })
      })

      if (response.status === 401) {
        onUnauthorized()
        return
      }

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Unable to create credential')
      }

      setNewToken(data.token)
      setCopied(false)
      setName('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed')
    } finally {
      setBusy(false)
    }
  }

  async function revoke(id: string) {
    if (busy || revokeId !== id) return
    setBusy(true)
    setError('')

    try {
      const response = await fetch(`${endpoint}/${id}`, {
        method: 'DELETE',
        headers: { 'X-Portfolio-CSRF': '1' }
      })

      if (response.status === 401) {
        onUnauthorized()
        return
      }

      if (!response.ok) throw new Error('Unable to revoke token')

      setRevokeId(null)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed')
    } finally {
      setBusy(false)
    }
  }

  async function rotate(id: string) {
    if (busy || revokeId !== id || !rotating) return

    setBusy(true)
    setError('')

    try {
      const response = await fetch(`${endpoint}/${id}/rotate`, {
        method: 'POST',
        headers: { 'X-Portfolio-CSRF': '1' }
      })

      if (response.status === 401) {
        onUnauthorized()
        return
      }

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Unable to rotate credential')
      }

      setRevokeId(null)
      setRotating(false)
      setIssuedByRotation(true)
      setNewToken(data.token)
      setCopied(false)
      setCreating(true)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rotation failed')
    } finally {
      setBusy(false)
    }
  }

  async function copyToken() {
    try {
      await navigator.clipboard.writeText(newToken)
      setCopied(true)
    } catch {
      setError('Select and copy the token manually.')
    }
  }

  const pendingRevocation = tokens.find(
    token => token._id === revokeId
  )

  const active = tokens.filter(t => status(t) === 'Active')
  const requests = tokens.reduce((sum, t) => sum + t.requestsUsed, 0)
  const generated = tokens.reduce((sum, t) => sum + t.usersGenerated, 0)

  return (
    <>
      <section className="panel">
        <div className="results-header">
          <h2>{usageOnly ? 'API usage' : 'API Credentials'}</h2>
          <div className="button-group">
            <button className="secondary"
              disabled={busy || creating || Boolean(revokeId)}
              onClick={() => void load()}>
              Refresh
            </button>
            {!usageOnly && (
              <button disabled={busy || loading || creating || Boolean(newToken) ||
                Boolean(revokeId) || (ownedOnly && (
                  maxUserCredentials === null ||
                  active.length >= maxUserCredentials
                ))}
                onClick={() => void openCreate()}>
                + Create credential
              </button>
            )}
          </div>
        </div>

        <div className="metrics">
          <div>
            <span>Active credentials</span>
            <strong>{active.length}{ownedOnly ? ` / ${maxUserCredentials ?? '—'}` : ''}</strong>
          </div>
          <div><span>Admitted API requests</span><strong>{requests.toLocaleString()}</strong></div>
          <div><span>Identity allowance consumed</span><strong>{generated.toLocaleString()}</strong></div>
        </div>

        {ownedOnly && (
          <p>
            You may have up to {maxUserCredentials ?? 'the configured number of'}
            {' '}active, unexpired credentials.
            Revoked and expired credentials do not count towards this limit.
          </p>
        )}

        {error && !creating && !revokeId && <p role="alert" className="error">{error}</p>}
      </section>

      {!usageOnly && creating && !newToken && (
        <aside
          className="administrator-drawer credential-drawer"
          role="region"
          aria-labelledby="credential-create-title"
        >
          <form className="administrator-form" onSubmit={e => {
            e.preventDefault()
            void create()
          }}>
            <header className="administrator-drawer-header">
              <h3 id="credential-create-title">Create API credential</h3>
              <button type="button"
                aria-label="Close credential drawer"
                disabled={busy} onClick={closeCreate}>×</button>
            </header>

            <fieldset disabled={busy} className="credential-fields">
            <label>
              Credential name
              <input required maxLength={100} value={name}
                placeholder="e.g. Integration testing"
                onChange={e => setName(e.target.value)} />
            </label>

            {ownedOnly ? (
              <p>
                Credential allowances and expiry are set by the platform.
                All your credentials share your daily account allowance.
              </p>
            ) : (
            <div className="controls token-controls">
              <label>
                Request allowance
                <input type="number" min="1" max="1000000"
                  required value={requestLimit}
                  onChange={e => setRequestLimit(Number(e.target.value))} />
              </label>
              <label>
                Identity allowance
                <input type="number" min="1" max="10000000"
                  required value={userLimit}
                  onChange={e => setUserLimit(Number(e.target.value))} />
              </label>
              <label>
                Expiry (days)
                <input
                  type="number"
                  min="1"
                  max="365"
                  required={expiry !== 'never'}
                  disabled={expiry === 'never'}
                  value={expiry === 'never' ? '' : expiry}
                  onChange={e => setExpiry(e.target.value)}
                />
                <span className="inline-check">
                  <input
                    type="checkbox"
                    checked={expiry === 'never'}
                    onChange={e => setExpiry(
                      e.target.checked ? 'never' : '30'
                    )}
                  />
                  Never expires
                </span>
              </label>
            </div>
            )}

            </fieldset>

            {error && <p role="alert" className="error">{error}</p>}

            <footer className="administrator-actions">
              <button type="submit" disabled={busy}>
                {busy ? 'Creating…' : 'Create credential'}
              </button>
              <button type="button"
                disabled={busy} onClick={closeCreate}>Cancel</button>
            </footer>
          </form>
        </aside>
      )}

      {!usageOnly && creating && newToken && (
        <aside
          className="administrator-drawer credential-drawer"
          role="region"
          aria-labelledby="credential-issued-title"
        >
          <div className="administrator-form">
            <header className="administrator-drawer-header">
              <h3 id="credential-issued-title">
                {issuedByRotation ? 'API credential rotated' : 'API credential created'}
              </h3>
            </header>

            <p role="status">
              {issuedByRotation
                ? 'Your replacement credential is ready. The previous secret is no longer valid.'
                : 'Your credential has been created successfully.'}
            </p>

            <p className="credential-warning">
              Copy and securely store this credential now.
              It cannot be retrieved again after closing this drawer.
            </p>

            <label>
              API credential
              <input readOnly value={newToken}
                onFocus={e => e.target.select()} />
            </label>

            {error && <p role="alert" className="error">{error}</p>}

            <footer className="administrator-actions">
              <button onClick={() => void copyToken()}>
                {copied ? 'Copied' : 'Copy credential'}
              </button>
              <button
                disabled={busy} onClick={closeCreate}>
                Done
              </button>
            </footer>
          </div>
        </aside>
      )}

      <section className="panel">
        <div className="results-header">
          <h2>{usageOnly ? 'Consumption by credential' : 'Issued credentials'}</h2>
          <label className="inline-check">
            <input type="checkbox" checked={showInactive}
              onChange={e => setShowInactive(e.target.checked)} />
            Show inactive
          </label>
        </div>

        {loading && <p>Loading tokens…</p>}

        {!loading && (showInactive ? tokens : active).length === 0 &&
          <p>No tokens to display.</p>}

        {(showInactive ? tokens : active).map(token => (
          <article className="token-card" key={token._id}>
            <div className="results-header">
              <div>
                <h3>{token.name}</h3>
                <code>{token.prefix}••••••••</code>
              </div>
              <span className={`token-status ${status(token).toLowerCase()}`}>
                {status(token)}
              </span>
            </div>

            <Quota label="Requests"
              used={token.requestsUsed} limit={token.requestLimit} />
            <Quota label="Identity allowance consumed"
              used={token.usersGenerated} limit={token.userLimit} />

            <div className="token-meta">
              <span>Created: {formatDate(token.createdAt)}</span>
              <span>Expires: {formatDate(token.expiresAt)}</span>
              <span>Last used: {formatDate(token.lastUsedAt)}</span>
            </div>

            {!usageOnly && status(token) === 'Active' && (
              <button
                className="secondary"
                disabled={busy || creating || Boolean(revokeId)}
                onClick={() => {
                  setError('')
                  setRotating(true)
                  setRevokeId(token._id)
                }}
              >
                Rotate credential
              </button>
            )}

            {!usageOnly && token.active && (
              <button
                className="secondary"
                disabled={busy || creating || Boolean(revokeId)}
                onClick={() => {
                  setError('')
                  setRotating(false)
                  setRevokeId(token._id)
                }}
              >
                Revoke credential
              </button>
            )}
          </article>
        ))}
      </section>
      {!usageOnly && pendingRevocation && (
        <aside
          className="confirmation-toast"
          role="region"
          aria-labelledby="credential-revoke-title"
        >
          <h3 id="credential-revoke-title">
            {rotating ? 'Rotate API credential?' : 'Revoke API credential?'}
          </h3>

          <p>
            <strong>{pendingRevocation.name}</strong>
            {' ('}{pendingRevocation.prefix}••••••••{')'}
          </p>

          <p>
            {rotating
              ? 'The existing secret will stop working immediately. Update your applications with the replacement secret. Expiry and consumption allowances will remain unchanged.'
              : 'Applications using this credential will lose API access. Revocation is permanent and cannot be undone.'}
          </p>

          {error && <p role="alert" className="error">{error}</p>}

          <div className="confirmation-toast-actions">
            <button
              className="toast-danger"
              disabled={busy}
              onClick={() => void (
                rotating
                  ? rotate(pendingRevocation._id)
                  : revoke(pendingRevocation._id)
              )}
            >
              {rotating
                ? (busy ? 'Rotating…' : 'Rotate credential')
                : (busy ? 'Revoking…' : 'Revoke credential')}
            </button>

            <button
              disabled={busy}
              onClick={() => {
                setRevokeId(null)
                setRotating(false)
                setError('')
              }}
            >
              Cancel
            </button>
          </div>
        </aside>
      )}
    </>
  )
}
