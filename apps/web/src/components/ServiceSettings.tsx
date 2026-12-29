import { useEffect, useState } from 'react'

interface Settings {
  defaultCountry: string
  defaultCount: number
  maxBatchSize: number
  defaultRequestLimit: number
  defaultUserLimit: number
  defaultExpiryDays: number
  maxUserCredentials: number
}

export default function ServiceSettings({
  onUnauthorized
}: {
  onUnauthorized: () => void
}) {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch('/api/v1/admin/settings', {
          signal: controller.signal
        })

        if (controller.signal.aborted) return

        if (response.status === 401) {
          onUnauthorized()
          return
        }

        if (!response.ok) {
          throw new Error('Unable to load settings')
        }

        const data = await response.json()

        if (!controller.signal.aborted) setSettings(data)
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Request failed')
        }
      }
    }

    void load()
    return () => controller.abort()
  }, [onUnauthorized])

  async function save() {
    if (!settings) return

    setBusy(true)
    setError('')
    setMessage('')

    try {
      const response = await fetch('/api/v1/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Portfolio-CSRF': '1' },
        body: JSON.stringify(settings)
      })

      if (response.status === 401) {
        onUnauthorized()
        return
      }

      if (!response.ok) {
        throw new Error('Invalid settings. Check the configured limits.')
      }

      setSettings(await response.json())
      setMessage('Service configuration saved.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setBusy(false)
    }
  }

  function update<K extends keyof Settings>(
    key: K,
    value: Settings[K]
  ) {
    setSettings(previous =>
      previous ? { ...previous, [key]: value } : previous
    )
    setMessage('')
  }

  if (!settings) {
    return (
      <section className="panel">
        <h2>Service settings</h2>
        {error
          ? <p role="alert" className="error">{error}</p>
          : <p>Loading configuration…</p>}
      </section>
    )
  }

  return (
    <form onSubmit={event => {
      event.preventDefault()
      void save()
    }}>
      <section className="panel">
        <h2>Generation defaults</h2>
        <p className="muted">
          Configure the service-wide generation policy.
        </p>

        <div className="controls">
          <label>
            Default country
            <select value={settings.defaultCountry}
              onChange={e => update('defaultCountry', e.target.value)}>
              <option value="AU">Australia</option>
              <option value="GB">United Kingdom</option>
              <option value="US">United States</option>
            </select>
          </label>

          <label>
            Default batch size
            <input type="number" min="1"
              max={settings.maxBatchSize}
              required value={settings.defaultCount}
              onChange={e => update('defaultCount', Number(e.target.value))} />
          </label>

          <label>
            Maximum batch size
            <input type="number" min="1" max="100"
              required value={settings.maxBatchSize}
              onChange={e => update('maxBatchSize', Number(e.target.value))} />
          </label>
        </div>

        <p className="muted">
          Maximum batch size applies to API consumers
          and interactive generation.
        </p>
      </section>

      <section className="panel">
        <h2>Default API token policy</h2>
        <p className="muted">
          Defaults for newly issued API tokens.
        </p>

        <div className="controls">
          <label>
            Request allowance
            <input type="number" min="1" max="1000000"
              required value={settings.defaultRequestLimit}
              onChange={e => update('defaultRequestLimit', Number(e.target.value))} />
          </label>

          <label>
            User allowance
            <input type="number" min="1" max="10000000"
              required value={settings.defaultUserLimit}
              onChange={e => update('defaultUserLimit', Number(e.target.value))} />
          </label>

          <label>
            Expiry (days)
            <input type="number" min="1" max="365"
              required value={settings.defaultExpiryDays}
              onChange={e => update('defaultExpiryDays', Number(e.target.value))} />
          </label>
        </div>
      </section>

      <section className="panel">
        <h2>User account policy</h2>

        <div className="controls">
          <label>
            Maximum active credentials per user
            <input type="number" min="1" max="100"
              required value={settings.maxUserCredentials}
              onChange={e => update(
                'maxUserCredentials', Number(e.target.value)
              )} />
          </label>
        </div>

        <p className="muted">
          Revoked and expired credentials do not count.
          Reducing the limit does not revoke existing credentials.
        </p>

        <p className="muted">
          Ordinary accounts share the configured request and
          identity allowances across API and interactive generation.
          Account allowances reset daily at midnight UTC.
        </p>
      </section>

      <section className="panel">
        <h2>Data safety</h2>
        <p>Synthetic identities only.</p>
        <p>Email addresses use reserved example domains.</p>
        <p>No external resources are provisioned.</p>
      </section>

      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save configuration'}
      </button>

      {message && <p role="status" className="success">{message}</p>}
      {error && <p role="alert" className="error">{error}</p>}
    </form>
  )
}
