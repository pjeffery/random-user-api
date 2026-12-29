import { useRef, useState } from 'react'
import './PublicGenerator.css'

interface Identity {
  id: string
  firstName: string
  middleName: string
  lastName: string
  displayName: string
  username: string
  email: string
  dateOfBirth: string
  age: number
  nationality: string
  phone: string
  website: string
  password: string
  synthetic: boolean
  address: {
    street: string
    city: string
    state: string
    postcode: string
    country: string
  }
}

export default function PublicGenerator() {
  const [country, setCountry] = useState('AU')
  const [identity, setIdentity] = useState<Identity | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const pending = useRef(false)
  const [activeTab, setActiveTab] = useState('personal')

  const tabs = [
    ['personal', 'Personal'],
    ['contact', 'Contact'],
    ['address', 'Address'],
    ['account', 'Account'],
    ['technical', 'Technical']
  ]


  async function generate() {
    if (pending.current) return

    pending.current = true
    setLoading(true)
    setError('')
    setMessage('')

    try {
      const response = await fetch('/api/v1/public/generate', {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ country })
      })

      if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After'))

        const wait = Number.isFinite(seconds) && seconds > 0
          ? ` Try again in ${Math.ceil(seconds / 60)} minute(s).`
          : ' Please try again later.'

        throw new Error('Public generation limit reached.' + wait)
      }

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error ?? 'Generation unavailable')
      }

      if (data.count !== 1 || data.results?.length !== 1) {
        throw new Error('Unexpected generation response')
      }

      setIdentity(data.results[0])
      setMessage('Synthetic identity generated.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Generation failed')
    } finally {
      pending.current = false
      setLoading(false)
    }
  }

  async function copy(label: string, value: string) {
    setMessage('')

    try {
      await navigator.clipboard.writeText(value)
      setMessage(`${label} copied.`)
    } catch {
      setMessage('Clipboard unavailable. Select and copy the text manually.')
    }
  }

  const countries: Record<string, string> = {
    AU: 'Australia',
    GB: 'United Kingdom',
    US: 'United States'
  }

  const nationalities: Record<string, string> = {
    AU: 'Australian',
    GB: 'British',
    US: 'American'
  }

  const groups: Record<string, [string, string][]> = identity ? {
    personal: [
      ['Full name', identity.displayName],
      ['First name', identity.firstName],
      ['Middle name', identity.middleName],
      ['Last name', identity.lastName],
      ['Date of birth', identity.dateOfBirth],
      ['Age', String(identity.age)],
      ['Nationality', nationalities[identity.nationality] ?? identity.nationality]
    ],
    contact: [
      ['Email', identity.email],
      ['Phone', identity.phone]
    ],
    address: [
      ['Street', identity.address.street],
      ['City', identity.address.city],
      ['State', identity.address.state],
      ['Postcode', identity.address.postcode],
      ['Country', countries[identity.address.country] ?? identity.address.country]
    ],
    account: [
      ['Username', identity.username],
      ['Test password', identity.password]
    ],
    technical: [
      ['Identifier', identity.id],
      ['Website', identity.website],
      ['Synthetic', String(identity.synthetic)]
    ]
  } : {}

  const fields = groups[activeTab] ?? []

  return (
    <main className="public-generator">
      <header className="public-header">
        <div className="public-topbar">
          <span className="brand">RANDOM USER</span>
          <a href="/admin">Administrator sign in</a>
        </div>

        <h1>Random User Generator</h1>

        <p>
          Generate synthetic user identities for application
          development, demonstrations and testing.
        </p>
      </header>

      <section className="panel">
        <h2>Generate an identity</h2>

        <form className="public-controls" onSubmit={event => {
          event.preventDefault()
          void generate()
        }}>
          <label>
            Country
            <select
              value={country}
              disabled={loading}
              onChange={event => setCountry(event.target.value)}
            >
              <option value="AU">Australia</option>
              <option value="GB">United Kingdom</option>
              <option value="US">United States</option>
            </select>
          </label>

          <button type="submit" disabled={loading}>
            {loading ? 'Generating…' : 'Generate user'}
          </button>
        </form>

        <p className="public-hint">
          One identity per request. No account or API token required.
          Public usage limits apply.
        </p>

        {error && <p role="alert" className="error">{error}</p>}
      </section>

      <p className="public-feedback" role="status" aria-live="polite">
        {message}
      </p>

      {identity && (
        <section className="panel public-results">
          <div className="public-results-heading">
            <div>
              <span className="public-hint">Synthetic identity</span>
              <h2>{identity.displayName}</h2>
            </div>

            <button
              className="secondary"
              onClick={() => void copy(
                'Complete identity',
                JSON.stringify(identity, null, 2)
              )}
            >
              Copy JSON
            </button>
          </div>

          <div
            className="public-tabs"
            role="tablist"
            aria-label="Identity information"
            onKeyDown={event => {
              const index = tabs.findIndex(([id]) => id === activeTab)
              let next: number

              if (event.key === 'ArrowRight') {
                next = (index + 1) % tabs.length
              } else if (event.key === 'ArrowLeft') {
                next = (index - 1 + tabs.length) % tabs.length
              } else if (event.key === 'Home') {
                next = 0
              } else if (event.key === 'End') {
                next = tabs.length - 1
              } else {
                return
              }

              event.preventDefault()
              setActiveTab(tabs[next][0])
              document.getElementById(
                `identity-tab-${tabs[next][0]}`
              )?.focus()
            }}
          >
            {tabs.map(([id, label]) => (
              <button
                key={id}
                id={`identity-tab-${id}`}
                role="tab"
                type="button"
                aria-selected={activeTab === id}
                aria-controls="identity-tab-panel"
                tabIndex={activeTab === id ? 0 : -1}
                className={activeTab === id ? 'selected' : ''}
                onClick={() => setActiveTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <dl
            className="public-fields"
            id="identity-tab-panel"
            role="tabpanel"
            aria-labelledby={`identity-tab-${activeTab}`}
            tabIndex={0}
          >
            {fields.map(([label, value]) => (
              <div className="public-field" key={label}>
                <dt>{label}</dt>
                <dd>
                  <span>{value}</span>
                  <button
                    className="secondary public-copy"
                    aria-label={`Copy ${label}`}
                    title={`Copy ${label}`}
                    onClick={() => void copy(label, value)}
                  >
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <rect x="8" y="8" width="12" height="12" rx="2" />
                      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
                    </svg>
                  </button>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <section className="panel">
        <h2>Developer API</h2>
        <p>
          Need bulk generation, reproducible results or automated
          integration? The authenticated Random User API supports
          token-based access.
        </p>
        <a href="/api/v1/openapi.json">OpenAPI specification</a>
      </section>

      <footer>
        Developer Tools · Synthetic data only
      </footer>
    </main>
  )
}
