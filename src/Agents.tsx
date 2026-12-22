import { type ReactNode, useEffect, useState } from 'react'
import { formatUnits, zeroHash } from 'viem'
import { readChannels, readSpends, type Snapshot } from './agentsData.ts'

function short(value: string) {
  return `${value.slice(0, 8)}…${value.slice(-6)}`
}

function amount(value: bigint, ticker: string) {
  return `${formatUnits(value, 6)} ${ticker}`
}

function date(seconds: bigint) {
  return new Date(Number(seconds) * 1000).toUTCString()
}

function commitment(value?: string) {
  if (!value) return 'Unavailable'
  return value === zeroHash ? 'None' : <span className="mono">{value}</span>
}

type Page<T> = { count: number; rows: T[] }

function Panel<T>({
  title,
  empty,
  snapshot,
  read,
  children,
}: {
  title: string
  empty: string
  snapshot: Snapshot
  read: (snapshot: Snapshot) => Promise<Page<T>>
  children: (row: T, index: number) => ReactNode
}) {
  const [data, setData] = useState<Page<T> | null>()
  const { client, account, block, from } = snapshot
  useEffect(() => {
    let active = true
    read({ client, account, block, from }).then(
      (result) => {
        if (active) setData(result)
      },
      () => {
        if (active) setData(null)
      },
    )
    return () => {
      active = false
    }
  }, [read, client, account, block, from])
  return (
    <section className="panel stack">
      <h2>{title}</h2>
      <div className="muted" role="status">
        {data === undefined
          ? 'Reading events…'
          : data === null
            ? 'Could not read events. Try a shorter block range.'
            : data.count === 0
              ? empty
              : `Latest ${data.rows.length} of ${data.count.toLocaleString()} in range`}
      </div>
      {data?.rows.map(children)}
    </section>
  )
}

export function Agents(props: Snapshot & { explorer: string }) {
  const { explorer } = props
  const address = (value: string) => (
    <a className="mono" title={value} href={`${explorer}/address/${value}`}>
      {short(value)}
    </a>
  )
  const transaction = (log: { transactionHash: string; blockNumber: bigint }) => (
    <a title={log.transactionHash} href={`${explorer}/tx/${log.transactionHash}`}>
      #{log.blockNumber.toString()}
    </a>
  )
  return (
    <div className="grid">
      <Panel
        title="Payer channels"
        snapshot={props}
        read={readChannels}
        empty="No channels opened by this payer in range."
      >
        {({ log, state, ticker, status, signer, opening, current, deadline, closure }, index) => {
          const { channelId, token, payee, deposit } = log.args
          const unit = ticker || short(token)
          const changed = opening && current && opening !== current
          return (
            <details key={channelId} open={index === 0}>
              <summary>
                <span className="mono">{short(channelId)}</span> · {unit}{' '}
                <span className="pill">{status}</span>
                {changed && ' · Commitment changed'}
              </summary>
              <div className="stack">
                <div className="row">Payee {address(payee)}</div>
                {closure ? (
                  <>
                    <div className="row">
                      Settled to payee <strong>{amount(closure.args.settledToPayee, unit)}</strong>
                    </div>
                    <div className="row">Refunded to payer {amount(closure.args.refundedToPayer, unit)}</div>
                  </>
                ) : state && state.deposit > 0n ? (
                  <>
                    <div className="row">
                      Deposit <strong>{amount(state.deposit, unit)}</strong>
                    </div>
                    <div className="row">Settled {amount(state.settled, unit)}</div>
                    <div className="row">Unsettled {amount(state.deposit - state.settled, unit)}</div>
                    {deadline ? (
                      <div>
                        Close requested {date(BigInt(state.closeRequestedAt))}. Withdrawal from{' '}
                        {date(deadline)}.
                      </div>
                    ) : (
                      <div className="muted">No close requested · 15 min grace period</div>
                    )}
                  </>
                ) : (
                  <div className="muted">Settlement amounts unavailable</div>
                )}
                <div className="row">Voucher signer {address(signer)}</div>
                {changed && <strong>Signer configuration changed since opening</strong>}
                <div className="row">
                  Opened with {amount(deposit, unit)} {transaction(log)}
                </div>
                {closure && <div className="row">Closed {transaction(closure)}</div>}
                <div className="row">Token {address(token)}</div>
                <div>Opening commitment: {commitment(opening)}</div>
                <div>Snapshot commitment: {commitment(current)}</div>
                <div>
                  Channel ID: <span className="mono">{channelId}</span>
                </div>
              </div>
            </details>
          )
        }}
      </Panel>
      <Panel
        title="Agent spend"
        snapshot={props}
        read={readSpends}
        empty="No AccessKeySpend events in range."
      >
        {({ log, ticker, limit, fee }, index) => {
          const { publicKey, token, amount: deduction, remainingLimit } = log.args
          const unit = ticker || short(token)
          return (
            <details key={`${log.transactionHash}:${log.logIndex}`} open={index === 0}>
              <summary>
                <span className="mono">{short(publicKey)}</span> · {fee ? 'Net fee' : 'Deduction'}{' '}
                {amount(fee ? fee.actual : deduction, unit)}
              </summary>
              <div className="stack">
                <div className="row">AccessKeySpend {transaction(log)}</div>
                <div className="row">Access key {address(publicKey)}</div>
                <div className="row">Token {address(token)}</div>
                <div className="row">
                  {fee ? 'Reserved' : 'Event amount'} <strong>{amount(deduction, unit)}</strong>
                </div>
                {fee ? (
                  <>
                    <div className="row">Refund {amount(fee.refund, unit)}</div>
                    <div className="row">
                      Actual fee <strong>{amount(fee.actual, unit)}</strong>
                    </div>
                  </>
                ) : (
                  <div className="muted">No verified fee match for this deduction.</div>
                )}
                <div className="row">Remaining at event {amount(remainingLimit, unit)}</div>
                <div className="row">
                  Remaining at snapshot {limit ? amount(limit[0], unit) : 'Unavailable'}
                </div>
                {limit && limit[1] > 0n && <div>Period ends {date(limit[1])}</div>}
                <div className="muted">
                  Snapshot limits include other activity. Fees use only this transaction’s transfer to the fee
                  manager.
                </div>
              </div>
            </details>
          )
        }}
      </Panel>
    </div>
  )
}
