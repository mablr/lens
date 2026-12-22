import { useEffect, useState, lazy, Suspense, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, CopyButton, Identicon, vars, Spinner } from '@tempoxyz/ds'
import {
  ArrowUpRight,
  ArrowRight,
  ArrowLeft,
  ChevronsUpDown,
  CheckCircle2,
  CornerDownLeft,
  Fingerprint,
  KeyRound,
  Search,
  ShieldCheck,
  ChevronRight,
  Wallet,
  History,
  Network as NetworkIcon,
  Layers,
  Eye,
} from 'lucide-react'
import { formatUnits, zeroAddress, zeroHash, isHash } from 'viem'
import { inspect, active, configOf, type Network, type Snapshot } from './chain.ts'
import { lookup, short, quorum, pqStatus } from './model.ts'
import { Head, Blocks } from './Blocks.tsx'
import { Permissions } from './Permissions.tsx'
import './style.css'

const Agents = lazy(() => import('./Agents.tsx').then((m) => ({ default: m.Agents })))
const Funds = lazy(() => import('./Funds.tsx').then((m) => ({ default: m.Funds })))
const Policies = lazy(() => import('./Funds.tsx').then((m) => ({ default: m.Policies })))
const tabs = [
  'Overview',
  'Signers',
  'Permissions',
  'Funds',
  'Agents',
  'Policies',
  'Timeline',
  'Internals',
] as const
type Tab = (typeof tabs)[number]
type Route = { network: Network; input: string; at: string; tab: Tab }
function current(): Route {
  const p = new URLSearchParams(location.hash.slice(1))
  return {
    network: p.get('net') === 'Moderato' ? 'Moderato' : 'Mainnet',
    input: p.get('q') ?? '',
    at: p.get('at') || '',
    tab: tabs.find((t) => t === p.get('view')) ?? 'Overview',
  }
}
function link(r: Route) {
  return '#' + new URLSearchParams({ q: r.input, net: r.network, view: r.tab, ...(r.at ? { at: r.at } : {}) })
}
function go(r: Route) {
  location.hash = link(r)
}
const number = (n: bigint) => n.toLocaleString('en-US')
const date = (t: bigint) =>
  new Date(Number(t) * 1000).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }) + ' UTC'
const json = (x: unknown) => JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2)
function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="row">
      <span className="muted">{label}</span>
      <span>{children}</span>
    </div>
  )
}
function App() {
  const [route, setRoute] = useState(current)
  const [revision, reload] = useState(0)
  const [data, setData] = useState<Snapshot>()
  const [error, setError] = useState(''),
    [invalid, setInvalid] = useState('')
  const { network, input, at, tab } = route
  const pinned = Boolean(at) || isHash(input)
  const automatic = !pinned && tab === 'Overview'
  useEffect(() => {
    const onChange = () => {
      const next = current()
      if (
        next.input !== input ||
        next.network !== network ||
        (next.at !== at && next.at !== data?.block.toString())
      ) {
        setData(undefined)
        setError('')
      }
      setRoute(next)
      setInvalid('')
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [input, network, at, data])
  useEffect(() => {
    if (!input || (data && !automatic)) return
    const controller = new AbortController()
    let pending = true
    let timer: number
    async function update() {
      if (data && (document.hidden || document.querySelector('.block[open]'))) {
        timer = window.setTimeout(update, 30000)
        return
      }
      try {
        const next = await inspect(network, input, at, controller.signal)
        if (!controller.signal.aborted) {
          pending = false
          setData(next)
          setError('')
        }
      } catch (error) {
        if (controller.signal.aborted) return
        if (!data) {
          setError(error instanceof Error ? error.message : 'Check the address and network.')
          return
        }
        setError('Refresh failed. Showing the last successful snapshot.')
        timer = window.setTimeout(update, 30000)
      }
    }
    if (data) timer = window.setTimeout(update, 30000)
    else void update()
    return () => {
      // Completed snapshots retain their RPC client for detail tabs.
      if (pending) controller.abort()
      clearTimeout(timer)
    }
  }, [automatic, data, network, input, at, revision])
  function refresh() {
    setError('')
    setData(undefined)
    reload((r) => r + 1)
  }
  function search(query: string) {
    try {
      const checked = lookup(query, '')
      setInvalid('')
      if (checked.input === input && !at) refresh()
      go({ network, input: checked.input, at: '', tab: 'Overview' })
    } catch {
      setInvalid('Paste a 0x address (40 hex digits) or transaction hash (64 hex digits).')
    }
  }
  const searchForm = (
    <form
      className="search"
      onSubmit={(e) => {
        e.preventDefault()
        const field = e.currentTarget.querySelector('input')!
        search(field.value)
        if (field.validity.valid) field.blur()
      }}
    >
      <Search />
      <input
        key={input}
        aria-label="Address or transaction hash"
        placeholder="Address or transaction hash"
        required
        autoComplete="off"
        spellCheck={false}
        onChange={() => setInvalid('')}
      />
      <button title="Inspect" aria-label="Inspect">
        {input ? <CornerDownLeft /> : <ArrowRight />}
      </button>
    </form>
  )
  return (
    <div {...vars({ colorScheme: 'light' })} className={input ? 'shell' : 'shell home'}>
      <header>
        <div className="wrap bar">
          {input && (
            <>
              <a
                href={link({ network, input: '', at: '', tab: 'Overview' })}
                className="brand"
                aria-label="Lens home"
              >
                LENS
              </a>
              {searchForm}
            </>
          )}
          <div className="inline connection">
            <Head network={network} key={network} />
            <label className="network">
              {network}
              <ChevronsUpDown />
              <select
                aria-label="Network"
                value={network}
                onChange={(e) =>
                  go({ ...route, input: data?.account ?? input, at: '', network: e.target.value as Network })
                }
              >
                <option>Mainnet</option>
                <option>Moderato</option>
              </select>
            </label>
          </div>
        </div>
      </header>
      <main className="wrap">
        {!input ? (
          <section className="landing">
            <svg
              aria-hidden="true"
              viewBox="-80 -65 160 130"
              className="optics"
              fill="none"
              stroke="currentColor"
              strokeWidth="0.85"
            >
              {Array.from({ length: 36 }, (_, i) => (
                <ellipse key={i} rx="59" ry="24" transform={`rotate(${i * 5})`} />
              ))}
            </svg>
            <h1>LENS</h1>
            <p>Explore signers, permissions and balances on Tempo.</p>
            {searchForm}
            {invalid && <p role="alert">{invalid}</p>}
            <small>
              <Eye /> Read only · Never paste a private key
            </small>
          </section>
        ) : (
          <>
            {invalid && (
              <p role="alert" className="warn">
                {invalid}
              </p>
            )}
            {error && !data ? (
              <section className="panel center" role="alert">
                <h2>Couldn’t load this snapshot</h2>
                <p>{error}</p>
                <Button onClick={refresh}>Try again</Button>
                {at && (
                  <a className="bottomLink" href={link({ ...route, at: '' })}>
                    Return to latest
                  </a>
                )}
              </section>
            ) : !data ? (
              <div className="center" role="status">
                <Spinner /> Reading {network} state…
              </div>
            ) : (
              <>
                <div className="identity">
                  <Identicon address={data.account} size="48" aria-hidden />
                  <div className="identityText">
                    <div className="inline">
                      <h1 title={data.account}>
                        {data.account.slice(0, 8)}…{data.account.slice(-6)}
                      </h1>
                      <CopyButton size="small" value={data.account} aria-label="Copy address" />
                      <a
                        className="icon"
                        href={`${data.explorer}/address/${data.account}`}
                        target="_blank"
                        rel="noreferrer"
                        title="Open in Explorer"
                      >
                        <ArrowUpRight />
                      </a>
                    </div>
                    <div className="inline muted">
                      {data.model} <span>·</span> {data.fork}{' '}
                      {data.config && (
                        <span className="verified" title="Owner configuration matches the onchain commitment">
                          <CheckCircle2 />
                          Verified
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="actions">
                    <Blocks
                      data={data}
                      pinned={pinned}
                      automatic={automatic}
                      select={(height) => {
                        if (!height && !pinned) refresh()
                        else go({ ...route, input: isHash(input) ? data.account : input, at: height })
                      }}
                    />
                    <span className="inline">
                      Share
                      <CopyButton
                        size="small"
                        aria-label="Copy snapshot link"
                        title="Copy snapshot link"
                        value={
                          location.origin +
                          location.pathname +
                          link({
                            ...route,
                            input: isHash(input) ? input : data.account,
                            at: isHash(input) ? '' : String(data.block),
                          })
                        }
                      />
                    </span>
                  </div>
                </div>
                <nav>
                  {tabs.map((t) => (
                    <a
                      key={t}
                      aria-current={t === tab ? 'page' : undefined}
                      href={link({ ...route, tab: t })}
                    >
                      {t}
                    </a>
                  ))}
                </nav>
                {error && (
                  <p role="alert" className="warn">
                    {error}
                  </p>
                )}
                {data.warnings.map((w) => (
                  <p className="warn" key={w}>
                    {w}
                  </p>
                ))}
                <Suspense fallback={<div className="center">Loading {tab}…</div>}>
                  <div key={`${input}:${data.block}:${network}`}>
                    {tab === 'Overview' && <Overview d={data} />}
                    {tab === 'Signers' && <Signers d={data} />}
                    {tab === 'Permissions' && <Permissions d={data} />}
                    {tab === 'Funds' && <Funds {...data} />}
                    {tab === 'Policies' && <Policies {...data} />}
                    {tab === 'Agents' && <Agents {...data} />}
                    {tab === 'Timeline' && <Timeline d={data} />}
                    {tab === 'Internals' && <Internals d={data} />}
                  </div>
                </Suspense>
                <div className="coverage">
                  <Eye />
                  Read only · Events from blocks {number(data.from)}–{number(data.block)}. Older grants and
                  channels may be missing.
                </div>
              </>
            )}
          </>
        )}
      </main>
      <footer>
        Lens is independent and is not endorsed by Tempo. The accuracy of the information shown is not
        guaranteed.
      </footer>
    </div>
  )
}
function to(tab: Tab) {
  return link({ ...current(), tab })
}
function Overview({ d }: { d: Snapshot }) {
  const live = d.grants.filter((g) => active(g, d.time))
  const paths = [
    ...d.owners.map((o) => ({
      id: o.owner,
      type: 'Owner',
      detail: o.kind,
      meta: `Weight ${o.weight}`,
      tab: 'Signers' as const,
    })),
    ...live.map((g) => ({
      id: g.key,
      type: 'Access key',
      detail: g.kind,
      meta: g.scoped ? 'Scoped' : 'All calls',
      tab: 'Permissions' as const,
    })),
  ]
  const limit = live.flatMap((g) => g.limits).find((l) => l.remaining > 0n && d.tokenName(l.token))
  const balance = limit && d.balances.get(limit.token)
  return (
    <div className="stack">
      <div className="overview">
        <section className="panel graph">
          <div className="heading">
            <h2>Authority map</h2>
            <a href={to('Signers')}>
              Simulate quorum <ArrowRight />
            </a>
          </div>
          <div className="canvas">
            <div className="node rootNode">
              <Identicon size="32" address={d.account} aria-hidden />
              <div>
                <strong>Account</strong>
                <small className="mono">{short(d.account)}</small>
              </div>
            </div>
            <div className="branches">
              {paths.slice(0, 4).map((p) => (
                <a href={to(p.tab)} key={p.type + p.id} className="branch" title={p.id}>
                  <div className="node">
                    <span className={p.type === 'Owner' ? 'symbol' : 'symbol blue'}>
                      {p.type === 'Owner' ? <Fingerprint /> : <KeyRound />}
                    </span>
                    <div>
                      <strong>{p.type}</strong>
                      <small>{p.detail}</small>
                    </div>
                    <span className="meta">{p.meta}</span>
                  </div>
                </a>
              ))}
              {!paths.length && (
                <div className="branch">
                  <div className="node">
                    <ShieldCheck />
                    <div>
                      <strong>{d.observed ?? 'No signer identified'}</strong>
                      <small>{d.observed ? 'Observed signature' : 'In this snapshot'}</small>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="legend">
            <a href={to('Signers')}>
              <span className="dot green" />
              {d.owners.length} verified owner{d.owners.length === 1 ? '' : 's'}
            </a>
            <a href={to('Permissions')}>
              <span className="dot test" />
              {live.length} active key{live.length === 1 ? '' : 's'} found
            </a>
            {paths.length > 4 && <span>+{paths.length - 4} more</span>}
          </div>
        </section>
        <section className="panel">
          <div className="heading">
            <h2>Account state</h2>
            <Layers />
          </div>
          <Line label="Owner threshold">
            {d.config
              ? `${d.config.threshold} of ${d.owners.reduce((a, o) => a + o.weight, 0)} weight`
              : 'Unknown'}
          </Line>
          <Line label="Configuration">
            {d.config
              ? `Version ${d.config.version}`
              : d.commitment === zeroHash
                ? 'Not registered'
                : 'Unresolved'}
          </Line>
          <Line label="Direct root signing">{d.commitment !== zeroHash ? 'Retired' : 'Not confirmed'}</Line>
          <Line label="Fee preference">
            {d.feeToken === zeroAddress
              ? 'Automatic'
              : d.feeToken
                ? (d.tokenName(d.feeToken) ?? short(d.feeToken))
                : 'Unavailable'}
          </Line>
          <Line label="Nonce">{d.nonce}</Line>
          <a className="bottomLink" href={to('Internals')}>
            View onchain evidence <ArrowRight />
          </a>
        </section>
      </div>
      {limit && balance !== undefined && (
        <a className="insight" href={to('Permissions')}>
          <Wallet />
          <div>
            <strong>
              {formatUnits(limit.remaining, 6)} {d.tokenName(limit.token)} remaining on one key ·{' '}
              {formatUnits(balance, 6)} in wallet
            </strong>
            <small>A spending limit also applies to future deposits while the key is active.</small>
          </div>
          <ChevronRight />
        </a>
      )}
      <Timeline d={d} compact />
    </div>
  )
}
function Signers({ d }: { d: Snapshot }) {
  const owners = d.owners
  const [off, setOff] = useState<string[]>([]),
    [threshold, setThreshold] = useState(d.config?.threshold ?? 1)
  const enabled = owners.filter((o) => !off.includes(o.owner))
  const q = quorum(
    enabled.map((o) => o.weight),
    threshold,
  )
  return (
    <div className="stack">
      <div className="grid">
        <section className="panel">
          <div className="heading">
            <h2>Quorum simulator</h2>
          </div>
          {!owners.length ? (
            <p>No verified owner list. An address alone cannot establish the signing algorithm.</p>
          ) : (
            <>
              <p>Deselect an owner to simulate losing their key. Only eight approvals can count.</p>
              {owners.map((o) => (
                <label className="row" key={o.owner}>
                  <span className="inline">
                    <input
                      type="checkbox"
                      checked={!off.includes(o.owner)}
                      onChange={(e) =>
                        setOff(e.target.checked ? off.filter((id) => id !== o.owner) : [...off, o.owner])
                      }
                    />
                    <span>
                      {o.kind}
                      <small className="mono">{o.owner}</small>
                    </span>
                  </span>
                  Weight {o.weight}
                </label>
              ))}
              <label className="row">
                Threshold{' '}
                <input
                  aria-label="Threshold"
                  type="range"
                  min={1}
                  max={owners.reduce((n, o) => n + o.weight, 0)}
                  value={threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                />
                {threshold}
              </label>
            </>
          )}
        </section>
        <section className="panel">
          <h2>Approval paths</h2>
          {owners.length > 0 && (
            <>
              <Line label="Available weight">
                {q.weight} / {threshold}
              </Line>
              <Line label="Minimum signatures">{q.minimum ?? 'Cannot approve'}</Line>
              <Line label="Post-quantum">{q.minimum ? pqStatus(enabled, threshold) : 'No quorum'}</Line>
            </>
          )}
          <p>
            Owner rotation does not revoke existing access keys. A key may still spend independently within
            its scope.
          </p>
          <a className="bottomLink" href={to('Permissions')}>
            Inspect grants <ArrowRight />
          </a>
        </section>
      </div>
      <section className="panel">
        <h2>Where this address is a delegate</h2>
        {!d.incoming.length && (
          <p>
            No parent grants found in this event window. Owner seats and voucher signers are not indexed here.
          </p>
        )}
        {d.incoming.map(({ parent, grant }) => (
          <a
            className="row"
            key={parent}
            href={link({ ...current(), input: parent, at: String(d.block), tab: 'Permissions' })}
          >
            {parent}
            <span>{!grant ? 'Unknown' : active(grant, d.time) ? 'Active' : 'Inactive'} ↗</span>
          </a>
        ))}
      </section>
    </div>
  )
}
function Timeline({ d, compact = false }: { d: Snapshot; compact?: boolean }) {
  return (
    <section className="panel">
      <div className="heading">
        <h2>{compact ? 'Recent changes' : 'Account timeline'}</h2>
        {compact ? (
          <a href={to('Timeline')}>
            View timeline <ArrowRight />
          </a>
        ) : (
          <History />
        )}
      </div>
      {!d.logs.length && <p>No account or keychain events found in the scanned blocks.</p>}
      {d.logs.slice(0, compact ? 3 : 100).map((e) => (
        <details key={e.transactionHash + ':' + e.logIndex} className="log">
          <summary>
            <span className="inline">
              <span className="eventIcon">{configOf(e) ? <NetworkIcon /> : <KeyRound />}</span>
              {e.eventName.replace(/([a-z])([A-Z])/g, '$1 $2')}
            </span>
            <span className="mono muted">
              {number(e.blockNumber!)} <ChevronRight />
            </span>
          </summary>
          <pre>{json(e.args)}</pre>
          <div className="heading">
            <a
              href={link({
                ...current(),
                input: d.account,
                at: String(e.blockNumber! - 1n),
                tab: 'Overview',
              })}
            >
              <ArrowLeft /> Before this block
            </a>
            <a href={`${d.explorer}/tx/${e.transactionHash}`} target="_blank" rel="noreferrer">
              Transaction <ArrowUpRight />
            </a>
          </div>
        </details>
      ))}
      {!compact && (
        <>
          <p>Up to 100 latest events. Earlier configuration evidence may appear outside the key scan.</p>
          {d.from > 0n && (
            <a href={link({ ...current(), input: d.account, at: String(d.from - 1n) })}>
              Previous block window <ArrowLeft />
            </a>
          )}
        </>
      )}
    </section>
  )
}
function Internals({ d }: { d: Snapshot }) {
  return (
    <section className="panel">
      <h2>Snapshot evidence</h2>
      <Line label="Account">{d.account}</Line>
      <Line label="Block hash">{d.blockHash}</Line>
      <Line label="Timestamp">{date(d.time)}</Line>
      <Line label="Configuration commitment">{d.commitment}</Line>
      <Line label="Code">{d.code?.slice(0, 100) ?? '0x'}</Line>
      <Line label="Nonce lane">
        {d.tx?.nonceKey && BigInt(d.tx.nonceKey) === 2n ** 256n - 1n
          ? 'Expiring'
          : (d.tx?.nonceKey ?? 'Account default')}
      </Line>
      {d.config && <pre>{json(d.config)}</pre>}
      {d.tx && (
        <details>
          <summary>Transaction RPC data</summary>
          <pre>{json(d.tx)}</pre>
        </details>
      )}
    </section>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
