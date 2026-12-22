import { useState } from 'react'
import { CopyButton, Button } from '@tempoxyz/ds'
import { formatUnits, getAddress, isAddress, isHash, parseUnits, toFunctionSelector, zeroAddress } from 'viem'
import { Abis, Addresses } from 'viem/tempo'
import { grant, active, olderGrants, type Grant, type Snapshot } from './chain.ts'
import { short } from './model.ts'

function TransferCheck({ g, d }: { g: Grant; d: Snapshot }) {
  const [index, setIndex] = useState(0)
  const [recipient, setRecipient] = useState('')
  const [amount, setAmount] = useState('')
  const token = d.tokens[index]
  const scope = g.scopes.find((s) => s.target.toLowerCase() === token.toLowerCase())
  const rule = scope?.selectorRules.find((r) => r.selector === '0xa9059cbb')
  const allowed =
    !g.scoped ||
    scope?.selectorRules.length === 0 ||
    (rule &&
      (!rule.recipients.length || rule.recipients.some((r) => r.toLowerCase() === recipient.toLowerCase())))
  const balance = d.balances.get(token)
  const budget = g.limits.find((l) => l.token.toLowerCase() === token.toLowerCase())?.remaining
  const value = /^\d{1,72}(\.\d{1,6})?$/.test(amount) ? parseUnits(amount, 6) : 0n
  return (
    <details>
      <summary>Check a transfer</summary>
      <p>
        Local check for a direct transfer before fees. No transaction is sent. Check recipient rules
        separately in Policies.
      </p>
      <div className="stack">
        <div className="inline">
          <select
            className="action"
            aria-label="Transfer token"
            value={index}
            onChange={(e) => setIndex(Number(e.target.value))}
          >
            {d.tokens.map((t, i) => (
              <option value={i} key={t}>
                {d.tokenName(t)}
              </option>
            ))}
          </select>
          <input
            aria-label="Amount"
            placeholder="Amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <input
          aria-label="Recipient"
          placeholder="Recipient address"
          value={recipient}
          onChange={(e) => setRecipient(e.target.value.trim())}
        />
        {amount && value === 0n && <small>Use a positive amount with up to six decimals.</small>}
        {recipient && !isAddress(recipient) && <small>Check the recipient address.</small>}
        {value > 0n && isAddress(recipient) && (
          <div role="status">
            <div className="row">
              Call scope <strong>{allowed ? 'Allowed' : 'Blocked'}</strong>
            </div>
            <div className="row">
              Key budget{' '}
              <strong>
                {!g.info.enforceLimits
                  ? 'Unlimited'
                  : budget === undefined
                    ? 'Unknown'
                    : budget >= value
                      ? 'Within limit'
                      : 'Over limit'}
              </strong>
            </div>
            <div className="row">
              Wallet balance{' '}
              <strong>
                {balance === undefined ? 'Unknown' : balance >= value ? 'Sufficient' : 'Insufficient'}
              </strong>
            </div>
          </div>
        )}
      </div>
    </details>
  )
}

function GrantCard({ g, d }: { g: Grant; d: Snapshot }) {
  const status = g.info.isRevoked
    ? 'Revoked'
    : g.info.keyId === zeroAddress
      ? 'Not registered'
      : active(g, d.time)
        ? 'Active'
        : 'Expired'
  const expiry =
    g.info.expiry > 8640000000000n ? 'No expiry' : new Date(Number(g.info.expiry) * 1000).toUTCString()
  return (
    <section className="panel">
      <div className="heading">
        <h2>{g.kind} access key</h2>
        <span className="pill">{status}</span>
      </div>
      <div className="inline">
        <a
          className="mono"
          href={'#' + new URLSearchParams({ net: d.network, q: g.key, at: String(d.block) })}
        >
          {g.key}
        </a>
        <CopyButton size="small" value={g.key} />
      </div>
      {active(g, d.time) && (
        <>
          <p>
            {expiry} · {g.info.enforceLimits ? 'Token limits enforced' : 'No spending limit'}
          </p>
          {g.partial && <p className="warn">Some token limits could not be checked.</p>}
          {g.limits.map((l) => (
            <div className="row" key={l.token}>
              <span title={l.token}>{d.tokenName(l.token) ?? short(l.token)} remaining</span>
              <span>
                {formatUnits(l.remaining, 6)}
                {l.end > 0n && <small>Period ends {new Date(Number(l.end) * 1000).toUTCString()}</small>}
              </span>
            </div>
          ))}
          <TransferCheck d={d} g={g} />
          <h3>{!g.scoped ? 'Any contract call' : !g.scopes.length ? 'No calls allowed' : 'Allowed calls'}</h3>
          {g.scopes.map((scope) => {
            const target = scope.target.toLowerCase()
            const abi =
              target === Addresses.tip20ChannelReserve
                ? Abis.tip20ChannelReserve
                : target === Addresses.stablecoinDex
                  ? Abis.stablecoinDex
                  : target.startsWith('0x20c000000000000000000000')
                    ? Abis.tip20
                    : []
            return (
              <div className="row" key={target}>
                <div>
                  <strong>
                    {d.tokenName(scope.target) ??
                      (target === Addresses.tip20ChannelReserve
                        ? 'Channel reserve'
                        : target === Addresses.stablecoinDex
                          ? 'Stablecoin DEX'
                          : 'Contract')}
                  </strong>
                  <small title={target} className="mono">
                    {short(target)}
                  </small>
                </div>
                <div>
                  {!scope.selectorRules.length
                    ? 'Any function'
                    : scope.selectorRules.map((r) => {
                        const fn = abi.find(
                          (item) => item.type === 'function' && toFunctionSelector(item) === r.selector,
                        )
                        return (
                          <div key={r.selector}>
                            <span className="mono" title={r.selector}>
                              {fn?.name ?? r.selector}
                            </span>
                            {r.recipients.length ? (
                              <small>{r.recipients.join(', ')}</small>
                            ) : fn?.name.startsWith('transfer') ? (
                              <small>Any recipient</small>
                            ) : null}
                          </div>
                        )
                      })}
                </div>
              </div>
            )
          })}
        </>
      )}
    </section>
  )
}
export function Permissions({ d }: { d: Snapshot }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [older, setOlder] = useState<Grant[]>([])
  const [before, setBefore] = useState(d.from)
  const keys = [...d.grants, ...older]
  return (
    <div className="stack">
      <section className="panel">
        <h2>Access keys</h2>
        <p>
          Look up an older key from Wallet → Apps, or check a public authorization witness. A burned witness
          blocks pending grants, not registered keys.
        </p>
        <form
          className="inline"
          onSubmit={async (e) => {
            e.preventDefault()
            const value = e.currentTarget.query.value.trim()
            setBusy(true)
            setMessage('')
            try {
              if (isHash(value)) {
                const burned = await d.client.readContract({
                  address: Addresses.accountKeychain,
                  abi: Abis.accountKeychain,
                  functionName: 'isKeyAuthorizationWitnessBurned',
                  args: [d.account, value],
                  blockNumber: d.block,
                })
                setMessage(burned ? 'Witness burned' : 'Witness not burned')
              } else if (isAddress(value, { strict: false })) {
                const g = await grant(d, getAddress(value))
                if (g.info.keyId === zeroAddress && !g.info.isRevoked)
                  setMessage('No registered key at this block.')
                else if (keys.some((k) => k.key === g.key)) setMessage('Key already listed below.')
                else setOlder([g, ...older])
              } else setMessage('Enter a key address or 32-byte witness.')
            } catch {
              setMessage('Lookup unavailable at this block.')
            } finally {
              setBusy(false)
            }
          }}
        >
          <input
            name="query"
            aria-label="Key address or witness"
            placeholder="Public key address or witness"
            required
          />
          <Button type="submit" size="small" loading={busy}>
            Check
          </Button>
        </form>
        <p role="status">{message}</p>
        <div className="row">
          <span className="muted">Grant discovery from block {before.toLocaleString('en-US')}</span>
          <Button
            size="small"
            variant="secondary"
            disabled={busy || before === 0n}
            onClick={async () => {
              setBusy(true)
              setMessage('Looking for earlier authorizations…')
              try {
                const result = await olderGrants(d, before, keys)
                setOlder([...older, ...result.found])
                setBefore(result.before)
                setMessage(
                  `${result.found.length} additional keys found. State checked at the selected block.`,
                )
              } catch {
                setMessage('Could not finish the earlier scan. Retry or look up a key directly.')
              } finally {
                setBusy(false)
              }
            }}
          >
            Scan earlier grants
          </Button>
        </div>
        {keys.filter((g) => active(g, d.time)).length > 1 && (
          <p className="warn">Multiple grants are active at this block. Each has an independent budget.</p>
        )}
      </section>
      {keys.length === 0 && <p>No keys discovered in this window. Older keys may still be active.</p>}
      <div className="grid">
        {keys.map((g) => (
          <GrantCard key={g.key} g={g} d={d} />
        ))}
      </div>
      <p>
        Limits cover selected stablecoins and discovered tokens, not every asset. Budgets are independent of
        wallet balances.
      </p>
    </div>
  )
}
