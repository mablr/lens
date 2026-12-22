import { ReceivePolicyReceipt, TokenRole, VirtualAddress } from 'ox/tempo'
import {
  BaseError,
  ContractFunctionRevertedError,
  getContract,
  isAddress,
  zeroAddress,
  type Address,
  type PublicClient,
} from 'viem'
import { Abis, Addresses } from 'viem/tempo'

import type { Context as Snapshot } from './chain.ts'

export function isToken(value: string): value is Address {
  return isAddress(value) && value.toLowerCase().startsWith('0x20c000000000000000000000')
}

function optional<T>(read: Promise<T>) {
  return read.catch(() => undefined)
}

function dex(client: PublicClient) {
  return getContract({ client, address: Addresses.stablecoinDex, abi: Abis.stablecoinDex })
}

export async function balances({ client, account, block }: Snapshot, address: Address) {
  const token = getContract({ client, address, abi: Abis.tip20 })
  const at = { blockNumber: block }
  const [symbol, wallet, exchange, rewards] = await Promise.all([
    optional(token.read.symbol(at)),
    optional(token.read.balanceOf([account], at)),
    optional(dex(client).read.balanceOf([account, address], at)),
    optional(token.read.getPendingRewards([account], at)),
  ])
  return { symbol, wallet, exchange, rewards }
}

export async function credits({ client, account, block }: Snapshot) {
  const storage = getContract({ client, address: Addresses.storageCredits, abi: Abis.storageCredits })
  const at = { blockNumber: block }
  const [exchange, protocol, channels] = await Promise.all([
    optional(dex(client).read.storageCredits([account], at)),
    optional(storage.read.balanceOf([account], at)),
    optional(
      client.readContract({
        address: Addresses.tip20ChannelReserve,
        abi: Abis.tip20ChannelReserve,
        functionName: 'storageCredits',
        args: [account],
        ...at,
      }),
    ),
  ])
  return { exchange, protocol, channels }
}

// Limit follow-up calls for busy accounts. The parent bounds the inclusive log range.
export const limit = 25
function range({ from, block }: Snapshot) {
  return { fromBlock: from, toBlock: block, strict: true } as const
}

export async function allowances(snapshot: Snapshot) {
  const { client, account, block } = snapshot
  const logs = await client.getContractEvents({
    abi: Abis.tip20,
    eventName: 'Approval',
    args: { owner: account },
    ...range(snapshot),
  })
  const pairs = new Map<string, { address: Address; spender: Address }>()
  for (const {
    address,
    args: { spender },
  } of logs.reverse()) {
    if (isToken(address)) pairs.set(`${address}:${spender}`, { address, spender })
    if (pairs.size === limit) break
  }
  return Promise.all(
    [...pairs.values()].map(async ({ address, spender }) => {
      const token = getContract({ client, address, abi: Abis.tip20 })
      const amount = await optional(token.read.allowance([account, spender], { blockNumber: block }))
      return { address, spender, amount }
    }),
  )
}

export async function orders(snapshot: Snapshot) {
  const { client, account, block } = snapshot
  const market = dex(client)
  const filter = {
    address: Addresses.stablecoinDex,
    abi: Abis.stablecoinDex,
    args: { maker: account },
    ...range(snapshot),
  } as const
  const [placed, flipped] = await Promise.all([
    optional(client.getContractEvents({ ...filter, eventName: 'OrderPlaced' })),
    optional(client.getContractEvents({ ...filter, eventName: 'OrderFlipped' })),
  ])
  if (!placed && !flipped) throw new Error('Order history unavailable')
  const events = [...(placed ?? []), ...(flipped ?? [])].sort(
    (a, b) => Number(b.blockNumber - a.blockNumber) || b.logIndex - a.logIndex,
  )
  const ids = new Map<bigint, Address>()
  for (const { args } of events) {
    ids.set(args.orderId, args.token)
    if (ids.size === limit) break
  }
  const results = await Promise.all(
    [...ids].map(async ([id, token]) => {
      try {
        const order = await market.read.getOrder([id], { blockNumber: block })
        if (order.remaining && order.maker.toLowerCase() === account.toLowerCase()) return { ...order, token }
      } catch (error) {
        const revert =
          error instanceof BaseError && error.walk((e) => e instanceof ContractFunctionRevertedError)
        if (!(
          revert instanceof ContractFunctionRevertedError && revert.data?.errorName === 'OrderDoesNotExist'
        ))
          return null
      }
    }),
  )
  return {
    partial: !placed || !flipped || results.includes(null),
    active: results.filter((order) => order != null),
  }
}

export async function resolve({ client, account, block }: Snapshot) {
  if (!VirtualAddress.isVirtual(account)) return account
  return client.readContract({
    abi: Abis.addressRegistry,
    address: Addresses.addressRegistry,
    functionName: 'resolveRecipient',
    args: [account],
    blockNumber: block,
  })
}

export function rules({ client, account, block }: Snapshot) {
  return client.readContract({
    abi: Abis.tip403Registry,
    address: Addresses.tip403Registry,
    functionName: 'receivePolicy',
    args: [account],
    blockNumber: block,
  })
}

export async function held(snapshot: Snapshot) {
  const { client, account, block } = snapshot
  const guard = getContract({ client, address: Addresses.receivePolicyGuard, abi: Abis.receivePolicyGuard })
  const events = await client.getContractEvents({
    address: guard.address,
    abi: guard.abi,
    eventName: 'TransferBlocked',
    args: { receiver: account },
    ...range(snapshot),
  })
  return Promise.all(
    events
      .slice(-limit)
      .reverse()
      .map(async ({ args, transactionHash }) => {
        const amount = await optional(guard.read.balanceOf([args.receipt], { blockNumber: block }))
        const payment = { ...args, amount, transactionHash }
        try {
          const { recoveryAuthority, originator } = ReceivePolicyReceipt.decode(args.receipt)
          return { ...payment, claimer: recoveryAuthority === zeroAddress ? originator : recoveryAuthority }
        } catch {
          return { ...payment, claimer: undefined }
        }
      }),
  )
}

export async function tokenPolicy(
  { client, account, block }: Snapshot,
  address: Address,
  receiver?: Address,
  sender?: Address,
) {
  const token = getContract({ client, address, abi: Abis.tip20 })
  const at = { blockNumber: block }
  const [policy, paused, roles, check] = await Promise.all([
    optional(token.read.transferPolicyId(at)),
    optional(token.read.paused(at)),
    Promise.all(
      TokenRole.roles.map(async (role) => ({
        role: TokenRole.toPreHashed[role],
        granted: await optional(token.read.hasRole([account, TokenRole.serialize(role)], at)),
      })),
    ),
    sender && receiver
      ? optional(
          client.readContract({
            abi: Abis.tip403Registry,
            address: Addresses.tip403Registry,
            functionName: 'validateReceivePolicy',
            args: [address, sender, receiver],
            ...at,
          }),
        )
      : undefined,
  ])
  return { policy, paused, roles, check }
}
