import { useEffect, useState } from 'react'

interface Allowance {
  used: number
  limit: number
  remaining: number
}

interface AccountQuota {
  day: string
  nextReset: string
  requests: Allowance
  identities: Allowance
}

export default function AccountUsage({
  onUnauthorized
}: {
  onUnauthorized: () => void
}) {
  const [quota, setQuota] = useState<AccountQuota | null>(null)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      setLoading(true)
      setError('')

      try {
        const response = await fetch('/api/v1/admin/account/usage', {
          signal: controller.signal
        })

        if (controller.signal.aborted) return

        if (response.status === 401) {
          onUnauthorized()
          return
        }

        if (!response.ok) throw new Error('Unable to load account usage')

        const data = await response.json()

        if (!controller.signal.aborted) setQuota(data)
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Usage unavailable')
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    void load()
    return () => controller.abort()
  }, [onUnauthorized, refresh])

  return (
    <section className="panel">
      <div className="results-header">
        <h2>My Usage</h2>
        <button disabled={loading}
          onClick={() => setRefresh(value => value + 1)}>
          Refresh
        </button>
      </div>

      <p>
        Your daily allowance is shared across API credentials
        and authenticated generation.
      </p>

      {error && <p role="alert" className="error">{error}</p>}
      {loading && <p>Loading usage…</p>}

      {quota && (
        <>
          {([
            ['Requests', quota.requests],
            ['Identity allowance', quota.identities]
          ] as const).map(([label, allowance]) => (
            <div className="quota" key={label}>
              <div className="quota-label">
                <span>{label}</span>
                <span>
                  {allowance.used.toLocaleString('en-AU')} /{' '}
                  {allowance.limit.toLocaleString('en-AU')}
                </span>
              </div>
              <div className="quota-track">
                <div className="quota-fill" style={{
                  width: `${Math.min(100, allowance.used / allowance.limit * 100)}%`
                }} />
              </div>
              <p>{allowance.remaining.toLocaleString('en-AU')} remaining</p>
            </div>
          ))}
          <p>
            Next reset: {new Date(quota.nextReset).toLocaleString('en-AU')}
          </p>
          <p>Allowances reset daily at midnight UTC.</p>
        </>
      )}
    </section>
  )
}
