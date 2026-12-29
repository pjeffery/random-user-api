import { useRef, useState } from 'react'
import GenerationUsage, { type Channel } from './GenerationUsage'
import PublicUsage from './PublicUsage'
import TokenManager from './TokenManager'

const tabs: { id: Channel; label: string }[] = [
  { id: 'public', label: 'Public' },
  { id: 'api', label: 'API' },
  { id: 'administrator', label: 'Administrator' }
]

export default function UsageManager({
  onUnauthorized
}: {
  onUnauthorized: () => void
}) {
  const [channel, setChannel] = useState<Channel>('public')
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])

  return (
    <div className="usage-manager">
      <div
        className="usage-tabs"
        role="tablist"
        aria-label="Generation usage channels"
      >
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            ref={element => {
              tabRefs.current[index] = element
            }}
            type="button"
            role="tab"
            id={`usage-tab-${tab.id}`}
            aria-controls={`usage-panel-${tab.id}`}
            aria-selected={channel === tab.id}
            tabIndex={channel === tab.id ? 0 : -1}
            onClick={() => setChannel(tab.id)}
            onKeyDown={event => {
              let next: number

              switch (event.key) {
                case 'ArrowRight':
                  next = (index + 1) % tabs.length
                  break
                case 'ArrowLeft':
                  next = (index + tabs.length - 1) % tabs.length
                  break
                case 'Home':
                  next = 0
                  break
                case 'End':
                  next = tabs.length - 1
                  break
                default:
                  return
              }

              event.preventDefault()
              setChannel(tabs[next].id)
              tabRefs.current[next]?.focus()
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {tabs.map(tab => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`usage-panel-${tab.id}`}
          aria-labelledby={`usage-tab-${tab.id}`}
          hidden={channel !== tab.id}
          tabIndex={0}
        >
          {channel === tab.id && (
            <>
              <GenerationUsage
                key={channel}
                channel={channel}
                onUnauthorized={onUnauthorized}
              />

              {channel === 'public' && (
                <PublicUsage onUnauthorized={onUnauthorized} />
              )}

              {channel === 'api' && (
                <TokenManager
                  usageOnly
                  onUnauthorized={onUnauthorized}
                />
              )}
            </>
          )}
        </div>
      ))}
    </div>
  )
}
