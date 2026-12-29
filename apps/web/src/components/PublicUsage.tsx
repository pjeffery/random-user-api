import { useEffect, useState } from 'react'

interface Day {
  date: string
  generated: number
  rejected: number
  countries: Record<'AU' | 'GB' | 'US', number>
}

interface Usage {
  enabled: boolean
  retentionDays: number
  nextReset: string
  today: Day & {
    limit: number
    remaining: number
  }
  sevenDays: Omit<Day, 'date'>
  days: Day[]
}

interface Props {
  onUnauthorized: () => void
}

const number = new Intl.NumberFormat('en-AU')

export default function PublicUsage({ onUnauthorized }: Props) {
  const [usage, setUsage] = useState<Usage | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const [refreshVersion, setRefreshVersion] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    fetch('/api/v1/admin/public-usage', {
      signal: controller.signal
    })
      .then(async response => {
        if (controller.signal.aborted) return

        if (response.status === 401) {
          onUnauthorized()
          return
        }

        if (!response.ok) {
          throw new Error('Unable to load public usage')
        }

        const data: Usage = await response.json()

        if (!controller.signal.aborted) {
          setUsage(data)
        }
      })
      .catch(err => {
        if (!controller.signal.aborted) {
          setError(
            err instanceof Error ? err.message : 'Usage unavailable'
          )
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })

    return () => controller.abort()
  }, [onUnauthorized, refreshVersion])

  const peak = Math.max(
    1,
    ...(usage?.days.map(day => day.generated + day.rejected) ?? [])
  )

  const percentage = usage
    ? usage.today.generated / usage.today.limit * 100
    : 0

  const countries = [
    ['AU', 'Australia'],
    ['GB', 'United Kingdom'],
    ['US', 'United States']
  ] as const

  return (
    <section className="panel public-usage">
      <div className="results-header">
        <div>
          <h2>Public generation usage</h2>
          {usage && (
            <span className="public-hint">
              Public service: {usage.enabled ? 'Enabled' : 'Disabled'}
            </span>
          )}
        </div>

        <button
          className="secondary"
          disabled={loading}
          onClick={() => {
            setLoading(true)
            setError('')
            setRefreshVersion(version => version + 1)
          }}
        >
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>

      {error && <p role="alert" className="error">{error}</p>}

      {usage && (
        <>
          <div className="usage-metrics">
            {[
              ['Admitted today', usage.today.generated],
              ['Remaining today', usage.today.remaining],
              ['Rejected today', usage.today.rejected],
              ['Admitted in last seven days', usage.sevenDays.generated]
            ].map(([label, value]) => (
              <div className="usage-metric" key={label}>
                <span>{label}</span>
                <strong>{number.format(Number(value))}</strong>
              </div>
            ))}
          </div>

          <p>
            Daily allowance: {number.format(usage.today.generated)}
            {' / '}
            {number.format(usage.today.limit)}
            {' · '}
            {percentage.toFixed(1)}% used
          </p>

          <progress
            className="usage-progress"
            aria-label="Daily public generation allowance used"
            value={Math.min(percentage, 100)}
            max={100}
          />

          <p className="public-hint">
            Next reset: {new Date(usage.nextReset).toLocaleString('en-AU')}
            {' · '}
            {usage.retentionDays}-day retention
          </p>

          <h3>Seven-day activity</h3>

          <div className="usage-legend">
            <span><i className="generated" /> Admitted</span>
            <span><i className="rejected" /> Rejected</span>
          </div>

          <div className="usage-trend">
            {usage.days.map(day => (
              <div className="usage-day" key={day.date}>
                <span className="usage-date">
                  {new Date(day.date + 'T00:00:00Z')
                    .toLocaleDateString('en-AU', {
                      day: 'numeric',
                      month: 'short',
                      timeZone: 'UTC'
                    })}
                </span>

                <div
                  className="usage-track"
                  role="img"
                  aria-label={`${day.generated} admitted, ${day.rejected} rejected`}
                >
                  <span
                    className="generated"
                    style={{ width: `${day.generated / peak * 100}%` }}
                  />
                  <span
                    className="rejected"
                    style={{ width: `${day.rejected / peak * 100}%` }}
                  />
                </div>

                <span className="usage-count">
                  {number.format(day.generated)}
                  {' / '}
                  {number.format(day.rejected)}
                </span>
              </div>
            ))}
          </div>

          <h3>Admissions by country — last seven days</h3>

          {countries.map(([code, label]) => {
            const count = usage.sevenDays.countries[code]

            return (
              <div className="usage-country" key={code}>
                <span>{label}</span>
                <progress
                  className="usage-progress"
                  aria-label={`${label} admission share`}
                  max={Math.max(1, usage.sevenDays.generated)}
                  value={count}
                />
                <strong>{number.format(count)}</strong>
              </div>
            )
          })}

          <p className="public-hint">
            Reporting periods use UTC. Rejected totals count quota
            denials. Admission totals represent quota-consuming generation
            requests.
          </p>
        </>
      )}
    </section>
  )
}
