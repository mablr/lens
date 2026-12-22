import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Layers, Pin, RefreshCw } from 'lucide-react'
import { createPublicClient, http } from 'viem'
import { networks, type Network, type Snapshot } from './chain.ts'
import { parseBlock } from './model.ts'

export function Head({ network }: { network: Network }) {
  const [head, setHead] = useState<bigint | null>()
  useEffect(() => {
    const client = createPublicClient({
      transport: http(networks[network].rpcUrls.default.http[0], { retryCount: 0, timeout: 5000 }),
    })
    let stop: (() => void) | undefined
    function watch() {
      stop?.()
      if (document.hidden) return
      stop = client.watchBlockNumber({
        pollingInterval: 2000,
        emitOnBegin: true,
        onBlockNumber: setHead,
        onError: () => setHead(null),
      })
    }
    watch()
    document.addEventListener('visibilitychange', watch)
    return () => {
      stop?.()
      document.removeEventListener('visibilitychange', watch)
    }
  }, [network])
  return (
    <span className="head inline mono" title="Latest network block, checked every two seconds">
      <span className={typeof head === 'bigint' ? 'dot' : 'dot offline'} />
      {head === null
        ? 'Offline'
        : head === undefined
          ? 'Connecting…'
          : `Live #${head.toLocaleString('en-US')}`}
    </span>
  )
}

export function Blocks({
  data,
  pinned,
  automatic,
  select,
}: {
  data: Snapshot
  pinned: boolean
  automatic: boolean
  select: (height: string) => void
}) {
  const menu = useRef<HTMLDetailsElement>(null)
  const { block, time } = data
  const [error, setError] = useState('')
  useEffect(() => {
    function outside(e: PointerEvent) {
      if (menu.current && !menu.current.contains(e.target as Node)) menu.current.open = false
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [])
  function choose(height: string) {
    menu.current!.open = false
    select(height)
  }
  return (
    <div className="blockControls inline">
      <details
        className="block"
        ref={menu}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.currentTarget.open = false
            e.currentTarget.querySelector('summary')?.focus()
          }
        }}
        onToggle={(e) => {
          if (!e.currentTarget.open) {
            setError('')
            e.currentTarget.querySelector('form')?.reset()
          }
        }}
      >
        <summary>
          {pinned ? <Pin /> : <Layers />}
          {pinned ? 'Pinned' : 'Snapshot'} #{block.toLocaleString('en-US')} <ChevronDown />
        </summary>
        <div className="floating">
          <strong>{new Date(Number(time) * 1000).toUTCString()}</strong>
          <p>
            {pinned
              ? 'This snapshot stays at the selected block.'
              : automatic
                ? 'Overview refreshes every 30 seconds.'
                : 'Refresh manually to keep your work in place.'}
          </p>
          <form
            className="inline"
            onSubmit={(e) => {
              e.preventDefault()
              const height = parseBlock(e.currentTarget.heightInput.value)
              if (height === undefined) return setError('Enter a whole block number.')
              choose(String(height))
            }}
          >
            <input
              name="heightInput"
              aria-label="Block number"
              inputMode="numeric"
              required
              placeholder="Block number"
              onChange={() => setError('')}
            />
            <button className="action">Go</button>
          </form>
          {error && <p role="alert">{error}</p>}
          <div className="inline">
            <button className="action" disabled={block === 0n} onClick={() => choose(String(block - 1n))}>
              <ChevronLeft />
              Previous
            </button>
            <button className="action" onClick={() => choose(String(block + 1n))}>
              Next
              <ChevronRight />
            </button>
          </div>
          {!pinned && (
            <button className="action" onClick={() => choose(String(block))}>
              <Pin />
              Pin this block
            </button>
          )}
        </div>
      </details>
      <button
        className="action"
        title="Load latest snapshot"
        aria-label="Load latest snapshot"
        onClick={() => choose('')}
      >
        <RefreshCw />
        {pinned && 'Latest'}
      </button>
    </div>
  )
}
