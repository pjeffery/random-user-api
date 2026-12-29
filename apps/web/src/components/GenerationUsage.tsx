import { useEffect, useState } from 'react'

export type Channel = 'public' | 'api' | 'administrator'

interface Totals {
  admitted: number
  generated: number
  rejected: number
  failed: number
  countries: Record<'AU' | 'GB' | 'US', number>
}

interface Day extends Totals {
  date: string
  recorded: boolean
}

interface Usage {
  channel: Channel
  today: Day
  sevenDays: Totals
  days: Day[]
}

const number = new Intl.NumberFormat('en-AU')

const countries = [
  ['AU', 'Australia'],
  ['GB', 'United Kingdom'],
  ['US', 'United States']
] as const

export default function GenerationUsage({
  channel,
  onUnauthorized
}: {
  channel: Channel
  onUnauthorized: () => void
}) {
  const [usage, setUsage] = useState<Usage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshVersion, setRefreshVersion] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    fetch(`/api/v1/admin/generation-usage/${channel}`, {
      signal: controller.signal
    })
      .then(async response => {
        if (controller.signal.aborted) return

        if (response.status === 401) {
          onUnauthorized()
          return
        }

        if (!response.ok) {
          throw new Error('Generation statistics unavailable')
        }

        const data: Usage = await response.json()

        if (!controller.signal.aborted) {
          setUsage(data)
        }
      })
      .catch(err => {
        if (!controller.signal.aborted) {
          setError(
            err instanceof Error ? err.message : 'Request failed'
          )
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })

    return () => controller.abort()
  }, [channel, onUnauthorized, refreshVersion])

  const peak = Math.max(
    1,
    ...(usage?.days.map(day => day.generated) ?? [])
  )

  return (
    <section className="panel generation-usage">
      <div className="results-header">
        <h2>Generation outcomes</h2>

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

      {error && <p className="error" role="alert">{error}</p>}

      {loading && !usage && (
        <p role="status">Loading generation statistics…</p>
      )}

      {usage && (
        <>
          {error && (
            <p className="public-hint">
              Showing previously retrieved statistics.
            </p>
          )}

          <h3>Today</h3>

          {!usage.today.recorded ? (
            <p className="public-hint">
              No outcome records are available for today.
            </p>
          ) : (
            <div className="usage-metrics">
              {[
                ['Identities generated', usage.today.generated],
                ['Admitted requests', usage.today.admitted],
                ['Rejected requests', usage.today.rejected],
                ['Failed generations', usage.today.failed]
              ].map(([label, value]) => (
                <div className="usage-metric" key={label}>
                  <span>{label}</span>
                  <strong>{number.format(Number(value))}</strong>
                </div>
              ))}
            </div>
          )}

          <h3>Last seven days</h3>

          <div className="usage-metrics">
            {[
              ['Recorded identities', usage.sevenDays.generated],
              ['Admitted requests', usage.sevenDays.admitted],
              ['Rejected requests', usage.sevenDays.rejected],
              ['Failed generations', usage.sevenDays.failed]
            ].map(([label, value]) => (
              <div className="usage-metric" key={label}>
                <span>{label}</span>
                <strong>{number.format(Number(value))}</strong>
              </div>
            ))}
          </div>

          <h3>Daily generation activity</h3>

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

                {day.recorded ? (
                  <>
                    <div
                      className="usage-track"
                      role="img"
                      aria-label={`${day.generated} identities generated`}
                    >
                      <span
                        className="generated"
                        style={{
                          width: `${day.generated / peak * 100}%`
                        }}
                      />
                    </div>
                    <span className="usage-count">
                      {number.format(day.generated)}
                    </span>
                  </>
                ) : (
                  <span className="usage-no-data">
                    No records
                  </span>
                )}
              </div>
            ))}
          </div>

          <h3>Identities generated by country</h3>

          {countries.map(([code, label]) => {
            const count = usage.sevenDays.countries[code]

            return (
              <div className="usage-country" key={code}>
                <span>{label}</span>
                <progress
                  className="usage-progress"
                  aria-label={`${label} generation share`}
                  max={Math.max(1, usage.sevenDays.generated)}
                  value={count}
                />
                <strong>{number.format(count)}</strong>
              </div>
            )
          })}

          <p className="public-hint">
            Reporting periods use UTC. Identity totals count
            successful generation, not confirmed delivery.
            Request totals count requests rather than identities.
            Historical and expired records may be unavailable.
          </p>
        </>
      )}
    </section>
  )
}
