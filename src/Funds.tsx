import { useEffect, useState, type ReactNode } from 'react'
import { formatUnits, isAddress, maxUint256, zeroAddress, type Address } from 'viem'
import { Addresses } from 'viem/tempo'
import {
  allowances,
  balances,
  credits,
  held,
  isToken,
  limit,
  orders,
  resolve,
  rules,
  tokenPolicy,
} from './fundsData'
import type { Context as Snapshot } from './chain.ts'

const unavailable = 'Unavailable'

// Snapshot changes remount the tab. Key individual lookups by their submitted inputs.
function useRead<T>(load: () => Promise<T>) {
  const [result, setResult] = useState<T | null>()
  useEffect(() => {
    let current = true
    load().then(
      (value) => {
        if (current) setResult(value)
      },
      () => {
        if (current) setResult(null)
      },
    )
    return () => {
      current = false
    }
  }, [])
  return result
}

function Read<T>({ load, children }: { load: () => Promise<T>; children: (result: T) => ReactNode }) {
  const result = useRead(load)
  if (result == null)
    return (
      <span className="muted" role="status">
        {result === null ? unavailable : 'Reading…'}
      </span>
    )
  return children(result)
}

function link(explorer: string, address: Address) {
  return (
    <a
      className="mono"
      href={`${explorer}/address/${address}`}
      title={address}
      target="_blank"
      rel="noreferrer"
    >
      {address.slice(0, 6)}…{address.slice(-8)}
    </a>
  )
}

function amount(value?: bigint) {
  return value === undefined ? unavailable : formatUnits(value, 6)
}

function TokenForm({
  policy,
  submit,
}: {
  policy?: boolean
  submit: (token: Address, sender?: Address) => void
}) {
  const [error, setError] = useState('')
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const token = String(data.get('token')).trim()
        const sender = String(data.get('sender') ?? '').trim() || undefined
        if (!isToken(token)) return setError('Enter a valid TIP-20 address starting with 0x20c0.')
        if (sender !== undefined && !isAddress(sender)) return setError('Enter a valid sender address.')
        setError('')
        submit(token, sender)
      }}
    >
      <label className="stack">
        TIP-20 token address
        <input name="token" required defaultValue={policy ? Addresses.pathUsd : ''} placeholder="0x20c0…" />
      </label>
      {policy && (
        <label className="stack">
          Sender address (optional)
          <input name="sender" placeholder="0x…" />
        </label>
      )}
      {error && <span role="alert">{error}</span>}
      <button className="action" type="submit">
        {policy ? 'Check policies' : 'Look up balances'}
      </button>
    </form>
  )
}

function Balance({ snapshot, token }: { snapshot: Snapshot; token: Address }) {
  return (
    <div className="row">
      <Read load={() => balances(snapshot, token)}>
        {({ symbol, wallet, exchange, rewards }) => (
          <>
            <div>
              <strong>
                <bdi>{symbol?.slice(0, 24) || 'Unknown token'}</bdi>
              </strong>
              <br />
              {link(snapshot.explorer, token)}
            </div>
            <div>
              <span className="muted">Wallet</span>
              <br />
              {amount(wallet)}
              {!!rewards && <small>Legacy rewards: {amount(rewards)}</small>}
            </div>
            <div>
              <span className="muted">DEX</span>
              <br />
              {amount(exchange)}
            </div>
          </>
        )}
      </Read>
    </div>
  )
}

export function Funds(snapshot: Snapshot) {
  const { tokens, explorer } = snapshot
  const [custom, setCustom] = useState<Address>()
  return (
    <div className="stack">
      <div className="grid">
        <section className="panel stack">
          <h2>Stablecoin balances</h2>
          <p className="muted">Selected tokens only. DEX balances exclude funds locked in open orders.</p>
          {tokens.map((token) => (
            <Balance snapshot={snapshot} key={token} token={token} />
          ))}
        </section>
        <div className="stack">
          <section className="panel stack">
            <h2>Custom token</h2>
            <TokenForm submit={setCustom} />
            {custom && <Balance key={custom} snapshot={snapshot} token={custom} />}
          </section>
          <section className="panel stack">
            <h2>Storage credits</h2>
            <Read load={() => credits(snapshot)}>
              {({ exchange, protocol, channels }) => (
                <>
                  <div className="row">
                    DEX credits <strong>{exchange ?? unavailable}</strong>
                  </div>
                  <div className="row">
                    Protocol credits <strong>{protocol ?? unavailable}</strong>
                  </div>
                  <div className="row">
                    Channel credits <strong>{channels ?? unavailable}</strong>
                  </div>
                </>
              )}
            </Read>
          </section>
        </div>
      </div>
      <div className="grid">
        <section className="panel stack">
          <h2>Token allowances</h2>
          <p className="muted">
            Snapshot amounts for up to {limit} recent token and spender pairs with Approval events in this
            range. Zero means no allowance remains.
          </p>
          <Read load={() => allowances(snapshot)}>
            {(rows) =>
              rows.length ? (
                rows.map((row) => (
                  <div className="row" key={row.address + row.spender}>
                    <div>
                      Token {link(explorer, row.address)}
                      <br />
                      Spender {link(explorer, row.spender)}
                    </div>
                    <strong>{row.amount === maxUint256 ? 'Unlimited' : amount(row.amount)}</strong>
                  </div>
                ))
              ) : (
                <span>No TIP-20 approvals found in this range.</span>
              )
            }
          </Read>
        </section>
        <section className="panel stack">
          <h2>Active DEX orders</h2>
          <p className="muted">
            Checks up to {limit} recent order IDs placed or flipped in this range. Older open orders may be
            missing.
          </p>
          <Read load={() => orders(snapshot)}>
            {({ partial, active }) => (
              <>
                {partial && <span className="muted">Some events or orders were unavailable.</span>}
                {!active.length && <span>No active orders confirmed in this range.</span>}
                {active.map((order) => (
                  <div className="row" key={order.orderId}>
                    <div>
                      <strong>
                        #{order.orderId} · {order.isBid ? 'Bid' : 'Ask'}
                        {order.isFlip && ' · Flip'}
                      </strong>
                      <br />
                      {link(explorer, order.token)}
                    </div>
                    <div>
                      {amount(order.remaining)} remaining
                      <br />
                      <span className="muted">Tick {order.tick}</span>
                    </div>
                  </div>
                ))}
              </>
            )}
          </Read>
        </section>
      </div>
    </div>
  )
}

function policyName(id: bigint, type: number) {
  if (id === 0n) return 'Reject all'
  if (id === 1n) return 'Allow all'
  return `${['Allowlist', 'Blocklist'][type] ?? 'Policy'} #${id}`
}

function Receiver({ snapshot }: { snapshot: Snapshot }) {
  const { explorer } = snapshot
  return (
    <div className="stack">
      <Read load={() => rules(snapshot)}>
        {([enabled, sender, senderType, token, tokenType, authority]) =>
          enabled ? (
            <>
              <div className="row">
                Sender rule <strong>{policyName(sender, senderType)}</strong>
              </div>
              <div className="row">
                Token filter <strong>{policyName(token, tokenType)}</strong>
              </div>
              <div className="row">
                Future recovery {authority === zeroAddress ? 'Originator' : link(explorer, authority)}
              </div>
            </>
          ) : (
            <span>No receive policy set.</span>
          )
        }
      </Read>
      <h2>Held payments</h2>
      <p className="muted">
        Checks the last {limit} blocked receipts for this receiver in the selected range. Recovery follows the
        authority recorded at the time, not today’s rule.
      </p>
      <Read load={() => held(snapshot)}>
        {(payments) => {
          const pending = payments.filter((payment) => payment.amount !== 0n)
          return pending.length ? (
            pending.map((payment) => (
              <div className="row" key={payment.blockedNonce}>
                <div>
                  <a href={`${explorer}/tx/${payment.transactionHash}`} target="_blank" rel="noreferrer">
                    Receipt #{payment.blockedNonce}
                  </a>
                  <br />
                  {link(explorer, payment.token)}
                </div>
                <div>
                  Held: {amount(payment.amount)}
                  <br />
                  Recovery: {payment.claimer ? link(explorer, payment.claimer) : unavailable}
                </div>
              </div>
            ))
          ) : (
            <span>No outstanding receipts found in this sample.</span>
          )
        }}
      </Read>
    </div>
  )
}

export function Policies(snapshot: Snapshot) {
  const { explorer, account } = snapshot
  const receiver = useRead(() => resolve(snapshot))
  const [{ token, sender }, setQuery] = useState<{ token: Address; sender?: Address }>({
    token: Addresses.pathUsd,
  })
  return (
    <div className="grid">
      <section className="panel stack">
        <h2>Receive rules</h2>
        {receiver ? (
          <>
            {receiver === account ? (
              <span className="muted">Direct address · not a virtual alias</span>
            ) : (
              <p>
                Virtual address resolves to {link(explorer, receiver)}. Rules and payments below are for the
                entire master account.
              </p>
            )}
            <Receiver snapshot={{ ...snapshot, account: receiver }} />
          </>
        ) : (
          <span className="muted">
            {receiver === null
              ? 'Virtual address could not be resolved. Receive data unavailable.'
              : 'Resolving recipient…'}
          </span>
        )}
      </section>
      <section className="panel stack">
        <h2>Token roles & receive check</h2>
        <p className="muted">
          Roles belong to the inspected address. Add a sender to test the recipient’s rules only. This does
          not simulate a transfer or check the issuer’s restrictions.
        </p>
        <TokenForm policy submit={(token, sender) => setQuery({ token, sender })} />
        <Read
          key={`${token}:${sender}:${sender && receiver}`}
          load={() => tokenPolicy(snapshot, token, receiver ?? undefined, sender)}
        >
          {({ policy, paused, roles, check }) => (
            <>
              <div className="row">Token {link(explorer, token)}</div>
              {sender && (
                <div className="row">
                  <span>From {link(explorer, sender)}</span>
                  <strong>
                    {!check
                      ? unavailable
                      : check[0]
                        ? 'Allowed by receive rules'
                        : `Blocked · ${['unknown', 'token filter', 'sender rule'][check[1]] ?? check[1]}`}
                  </strong>
                </div>
              )}
              <div className="row">
                Transfer policy ID <strong>{policy ?? unavailable}</strong>
              </div>
              <div className="row">
                Paused <strong>{paused === undefined ? unavailable : paused ? 'Yes' : 'No'}</strong>
              </div>
              {roles.map(({ role, granted }) => (
                <div className="row" key={role}>
                  <span className="mono">{role}</span>
                  <span className="pill">
                    {granted === undefined ? unavailable : granted ? 'Granted' : 'Not granted'}
                  </span>
                </div>
              ))}
            </>
          )}
        </Read>
      </section>
    </div>
  )
}
