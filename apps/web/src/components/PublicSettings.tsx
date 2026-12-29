import { useEffect, useState } from 'react'

interface Policy {
  enabled: boolean
  requestsPerMinute: number
  requestsPerDay: number
  globalDailyLimit: number
  retentionDays: number
}

interface Props {
  onUnauthorized: () => void
}

const endpoint = '/api/v1/admin/public-settings'

const limits = [
  {
    key: 'requestsPerMinute',
    label: 'Requests per client per minute',
    max: 100
  },
  {
    key: 'requestsPerDay',
    label: 'Requests per client per day',
    max: 1000
  },
  {
    key: 'globalDailyLimit',
    label: 'Global daily request limit',
    max: 10000
  },
  {
    key: 'retentionDays',
    label: 'Usage retention (days)',
    max: 90
  }
] as const

export default function PublicSettings({ onUnauthorized }: Props) {
  const [policy, setPolicy] = useState<Policy | null>(null)
  const [saved, setSaved] = useState<Policy | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch(endpoint, {
          signal: controller.signal
        })

        if (response.status === 401) {
          onUnauthorized()
          return
        }

        if (!response.ok) {
          throw new Error('Unable to load public settings')
        }

        const data: Policy = await response.json()

        if (!controller.signal.aborted) {
          setPolicy(data)
          setSaved(data)
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Settings unavailable')
        }
      }
    }

    void load()
    return () => controller.abort()
  }, [onUnauthorized])

  const changed = JSON.stringify(policy) !== JSON.stringify(saved)

  async function save() {
    if (!policy || busy || !changed) return

    setError('')
    setMessage('')

    if (policy.requestsPerMinute > policy.requestsPerDay) {
      setError('Minute limit cannot exceed daily limit.')
      return
    }

    setBusy(true)

    try {
      const response = await fetch(endpoint, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'X-Portfolio-CSRF': '1'
        },
        body: JSON.stringify(policy)
      })

      if (response.status === 401) {
        onUnauthorized()
        return
      }

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error ?? 'Unable to save settings')
      }

      setPolicy(data)
      setSaved(data)
      setConfirmDisable(false)
      setMessage('Public generation settings saved.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setBusy(false)
    }
  }

  const [confirmDisable, setConfirmDisable] = useState(false)

  function requestSave() {
    if (busy || !policy || !changed) return

    if (saved?.enabled && !policy.enabled) {
      setConfirmDisable(true)
      return
    }

    void save()
  }

  return (
    <section className="panel">
      <h2>Public generation</h2>
      <p>
        Manage anonymous single-user generation independently
        of authenticated API access.
      </p>

      {!policy && !error && <p>Loading settings…</p>}

      {policy && (
        <form onSubmit={event => {
          event.preventDefault()
          requestSave()
        }}>
          <fieldset disabled={busy || confirmDisable} className="public-policy">
            <label className="inline-check">
              <input
                type="checkbox"
                checked={policy.enabled}
                onChange={event => {
                  setPolicy({
                    ...policy,
                    enabled: event.target.checked
                  })
                  setMessage('')
                }}
              />
              Enable public generation
            </label>

            <div className="public-policy-grid">
              {limits.map(({ key, label, max }) => (
                <label key={key}>
                  {label}
                  <input
                    type="number"
                    min={1}
                    max={max}
                    step={1}
                    required
                    value={policy[key]}
                    onChange={event => {
                      setPolicy({
                        ...policy,
                        [key]: Number(event.target.value)
                      })
                      setMessage('')
                    }}
                  />
                </label>
              ))}
            </div>

            <p className="public-hint">
              Daily limits reset at midnight UTC.
              Each public request generates exactly one identity.
              Retention changes apply to new daily usage records.
            </p>

            <div className="button-group">
              <button type="submit" disabled={!changed || busy}>
                {busy ? 'Saving…' : 'Save public settings'}
              </button>

              <button
                type="button"
                className="secondary"
                disabled={!changed || busy}
                onClick={() => {
                  setPolicy(saved)
                  setError('')
                  setMessage('')
                }}
              >
                Cancel changes
              </button>
            </div>
          </fieldset>
        </form>
      )}

      {confirmDisable && (
        <aside
          className="public-confirmation-toast"
          role="region"
          aria-label="Confirm public generation disablement"
        >
          <strong>Disable public generation?</strong>

          <p>
            Anonymous visitors will no longer be able to generate
            identities. Authenticated API access and administrator
            generation will remain available.
          </p>

          {error && !confirmDisable && <p role="alert" className="error">{error}</p>}

          <div className="button-group">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setConfirmDisable(false)}
            >
              Cancel
            </button>

            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => void save()}
            >
              {busy ? 'Saving…' : 'Disable public generation'}
            </button>
          </div>
        </aside>
      )}

      {error && !confirmDisable && <p role="alert" className="error">{error}</p>}
      {message && <p role="status">{message}</p>}
    </section>
  )
}
