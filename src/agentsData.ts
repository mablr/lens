import {
  type Address,
  type PublicClient,
  type TransactionReceipt,
  erc20Abi,
  getAbiItem,
  isAddressEqual,
  parseEventLogs,
  zeroAddress,
  zeroHash,
} from 'viem'
import { Abis, Addresses } from 'viem/tempo'

export type Snapshot = { client: PublicClient; account: Address; block: bigint; from: bigint }

const reserve = { address: Addresses.tip20ChannelReserve, abi: Abis.tip20ChannelReserve } as const
const keychain = { address: Addresses.accountKeychain, abi: Abis.accountKeychain } as const
const spend = getAbiItem({ abi: keychain.abi, name: 'AccessKeySpend' })
const pageSize = 10

function range({ from, block }: Snapshot) {
  if (from < 0n || from > block || block - from >= 100_000n) throw new Error('Invalid log range')
  return { fromBlock: from, toBlock: block, strict: true } as const
}

function symbols({ client, block }: Snapshot) {
  const cache = new Map<Address, Promise<string | undefined>>()
  return (address: Address) => {
    const symbol =
      cache.get(address) ??
      client
        .readContract({
          address,
          abi: erc20Abi,
          functionName: 'symbol',
          blockNumber: block,
        })
        .catch(() => undefined)
    cache.set(address, symbol)
    return symbol
  }
}

export async function readChannels(snapshot: Snapshot) {
  const { client, account, block } = snapshot
  const logs = await client.getLogs({
    ...range(snapshot),
    address: reserve.address,
    event: getAbiItem({ abi: reserve.abi, name: 'ChannelOpened' }),
    args: { payer: account },
  })
  const recent = logs.slice(-pageSize).reverse()
  const channelId = recent.map((log) => log.args.channelId)
  const filter = { ...range(snapshot), address: reserve.address, args: { channelId } }
  const openings = recent.length
    ? client
        .getLogs({ ...filter, event: getAbiItem({ abi: reserve.abi, name: 'OpeningCommitmentRecorded' }) })
        .catch(() => undefined)
    : undefined
  const closures = recent.length
    ? client
        .getLogs({ ...filter, event: getAbiItem({ abi: reserve.abi, name: 'ChannelClosed' }) })
        .catch(() => undefined)
    : undefined
  const timestamp = recent.length
    ? client
        .getBlock({ blockNumber: block })
        .then((b) => b.timestamp)
        .catch(() => undefined)
    : undefined
  const symbol = symbols(snapshot)
  const rows = await Promise.all(
    recent.map(async (log) => {
      const { channelId, authorizedSigner, token } = log.args
      const signer = authorizedSigner === zeroAddress ? account : authorizedSigner
      const [state, current, ticker, recorded, closed, now] = await Promise.all([
        client
          .readContract({
            ...reserve,
            functionName: 'getChannelState',
            args: [channelId],
            blockNumber: block,
          })
          .catch(() => undefined),
        client
          .readContract({
            address: Addresses.configurableAccount,
            abi: Abis.configurableAccount,
            functionName: 'getConfigCommitment',
            args: [signer],
            blockNumber: block,
          })
          .catch(() => undefined),
        symbol(token),
        openings,
        closures,
        timestamp,
      ])
      const opening =
        recorded &&
        (recorded.find((e) => e.args.channelId === channelId && e.transactionHash === log.transactionHash)
          ?.args.commitment ??
          zeroHash)
      const closure = closed?.find((e) => e.args.channelId === channelId)
      // TIP-1034: the state slot is cleared on closure, but not on full settlement.
      const deadline = state?.closeRequestedAt ? BigInt(state.closeRequestedAt) + 900n : undefined
      const status =
        closure || state?.deposit === 0n
          ? 'Closed'
          : !state
            ? 'State unavailable'
            : deadline
              ? now !== undefined && now >= deadline
                ? 'Withdrawable'
                : 'Close requested'
              : state.settled === state.deposit
                ? 'Fully settled'
                : 'Open'
      return { log, signer, opening, current, ticker, state, closure, deadline, status }
    }),
  )
  return { count: logs.length, rows }
}

// Only the first deduction for the payer's fee token can be the gas reservation.
// Match its receipt, not a block-level delta that may include other transactions.
export function reconcileFee(
  receipt: TransactionReceipt & { feePayer?: Address; feeToken?: Address },
  account: Address,
  token: Address,
  logIndex: number,
  amount: bigint,
) {
  if (
    !receipt.feePayer ||
    !receipt.feeToken ||
    !isAddressEqual(receipt.feePayer, account) ||
    !isAddressEqual(receipt.feeToken, token)
  )
    return
  const first = parseEventLogs({
    abi: [spend],
    logs: receipt.logs.filter((l) => isAddressEqual(l.address, keychain.address)),
    args: { account, token },
    eventName: 'AccessKeySpend',
  })[0]
  if (first?.logIndex !== logIndex) return
  const transfers = parseEventLogs({
    abi: erc20Abi,
    eventName: 'Transfer',
    logs: receipt.logs.filter((l) => isAddressEqual(l.address, token)),
    args: { from: account, to: Addresses.feeManager },
  })
  const actual = transfers[0]?.args.value
  if (transfers.length !== 1 || actual > amount || transfers[0].logIndex <= logIndex) return
  return { actual, refund: amount - actual }
}

export async function readSpends(snapshot: Snapshot) {
  const { client, account, block } = snapshot
  const logs = await client.getLogs({
    ...range(snapshot),
    address: keychain.address,
    event: spend,
    args: { account },
  })
  const symbol = symbols(snapshot)
  const limits = new Map<string, Promise<readonly [bigint, bigint] | undefined>>()
  const rows = await Promise.all(
    logs
      .slice(-pageSize)
      .reverse()
      .map(async (log) => {
        const { publicKey, token, amount } = log.args
        const id = `${publicKey}:${token}`
        const remaining =
          limits.get(id) ??
          client
            .readContract({
              ...keychain,
              functionName: 'getRemainingLimitWithPeriod',
              args: [account, publicKey, token],
              blockNumber: block,
            })
            .catch(() => undefined)
        limits.set(id, remaining)
        const [ticker, limit, receipt] = await Promise.all([
          symbol(token),
          remaining,
          client.getTransactionReceipt({ hash: log.transactionHash }).catch(() => undefined),
        ])
        const fee =
          receipt?.blockHash === log.blockHash && reconcileFee(receipt, account, token, log.logIndex, amount)
        return { log, ticker, limit, fee }
      }),
  )
  return { count: logs.length, rows }
}
