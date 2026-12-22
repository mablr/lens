import { AccountConfig } from 'ox/tempo'
import { formatLog, encodeFunctionData, getAbiItem } from 'viem'
import {
  createPublicClient,
  http,
  getAddress,
  isHash,
  zeroHash,
  zeroAddress,
  parseEventLogs,
  toHex,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem'
import { Abis, Addresses } from 'viem/tempo'
import { tempo, tempoModerato } from 'viem/chains'
import { lookup, kinds } from './model.ts'

export const networks = { Mainnet: tempo, Moderato: tempoModerato }
export type Network = keyof typeof networks
export type Context = {
  client: PublicClient
  account: Address
  block: bigint
  from: bigint
  explorer: string
  tokens: Address[]
}
const keychain = { address: Addresses.accountKeychain, abi: Abis.accountKeychain } as const
const registry = { address: Addresses.configurableAccount, abi: Abis.configurableAccount } as const
export function assets(network: Network) {
  const names = new Map<Address, string>([
    [getAddress(Addresses.pathUsd), 'pathUSD'],
    [getAddress(Addresses.ousd), 'OUSD'],
  ])
  if (network === 'Mainnet') {
    names.set(getAddress('0x20c000000000000000000000b9537d11c60e8b50'), 'USDC.e')
    names.set(getAddress('0x20c0000000000000000000003554d28269e0f3c2'), 'frxUSD')
    names.set(getAddress('0x20c00000000000000000000014f22ca97301eb73'), 'USDT0')
  } else {
    names.set(getAddress('0x20c0000000000000000000000000000000000001'), 'AlphaUSD')
    names.set(getAddress('0x20c0000000000000000000000000000000000002'), 'BetaUSD')
    names.set(getAddress('0x20c0000000000000000000000000000000000003'), 'ThetaUSD')
  }
  return { tokens: [...names.keys()], tokenName: (address: Address) => names.get(getAddress(address)) }
}
type Tx = {
  from: Address
  blockNumber: Hex | null
  signature?: { type?: string }
  nonceKey?: Hex
  nonce: Hex
  validBefore?: Hex
  validAfter?: Hex
  keyAuthorization?: { keyId: Address; limits?: { token: Address; limit: Hex; period?: Hex }[] }
}
const transaction = (client: PublicClient, hash: Hex) =>
  client.request({ method: 'eth_getTransactionByHash', params: [hash] }) as Promise<Tx | null>
const commitmentAt = (client: PublicClient, account: Address, blockNumber: bigint) =>
  client.readContract({ ...registry, functionName: 'getConfigCommitment', args: [account], blockNumber })

async function events(c: Context, address: Address, reverse = false) {
  const topic = toHex(BigInt(c.account), { size: 32 })
  const logs = await c.client.request({
    method: 'eth_getLogs',
    params: [
      {
        address,
        topics: reverse ? [null, null, topic] : [null, topic],
        fromBlock: toHex(c.from),
        toBlock: toHex(c.block),
      },
    ],
  })
  return parseEventLogs({
    abi: [...Abis.accountKeychain, ...Abis.configurableAccount],
    logs: logs.map((l) => formatLog(l)),
  })
}
type Event = Awaited<ReturnType<typeof events>>[number]
export function configOf(e: Event) {
  if (e.eventName === 'AccountUpgraded') return AccountConfig.from({ ...e.args, version: 1n })
  if (e.eventName === 'ConfigurableAccountConfigUpdated') return AccountConfig.from(e.args)
}

// Versions increase on each change. Find the first block with the current
// commitment without scanning millions of blocks for a single event.
async function findConfig(c: Context, hash: Hex, signal: AbortSignal) {
  let low = 0n,
    high = c.from - 1n
  while (high - low >= 99999n) {
    signal.throwIfAborted()
    const mid = (high + low) / 2n
    const result = await c.client.call({
      to: registry.address,
      data: encodeCommitment(c.account),
      blockNumber: mid,
    })
    if (result.data === hash) high = mid
    else low = mid + 1n
  }
  return events({ ...c, from: low, block: high }, registry.address)
}
function encodeCommitment(account: Address) {
  return encodeFunctionData({ abi: registry.abi, functionName: 'getConfigCommitment', args: [account] })
}

export async function grant(c: Context, key: Address, extraTokens: Address[] = []) {
  const { client, account, block: blockNumber } = c
  const params = { ...keychain, blockNumber, args: [account, key] as const }
  const [info, [scoped, scopes], hash] = await Promise.all([
    client.readContract({ ...params, functionName: 'getKey' }),
    client.readContract({ ...params, functionName: 'getAllowedCalls' }),
    commitmentAt(client, key, blockNumber).catch(() => undefined),
  ])
  const candidates = new Set(
    [
      ...c.tokens,
      ...extraTokens,
      ...scopes.map((s) => s.target).filter((t) => t.toLowerCase().startsWith('0x20c0')),
    ].map((t) => getAddress(t)),
  )
  const results = info.enforceLimits
    ? await Promise.all(
        [...candidates].slice(0, 16).map((token) =>
          client
            .readContract({
              ...keychain,
              blockNumber,
              functionName: 'getRemainingLimitWithPeriod',
              args: [account, key, token],
            })
            .then(([remaining, end]) => ({ token, remaining, end }))
            .catch(() => null),
        ),
      )
    : []
  const kind = hash && hash !== zeroHash ? 'Configurable' : (kinds[info.signatureType] ?? 'Unknown')
  const limits = results.filter((result) => result !== null)
  return {
    key,
    info,
    kind,
    scoped,
    scopes,
    limits,
    hash,
    partial: info.enforceLimits && limits.length < candidates.size,
  }
}
export type Grant = Awaited<ReturnType<typeof grant>>
export const active = (g: Grant, time: bigint) =>
  !g.info.isRevoked && g.info.keyId !== zeroAddress && g.info.expiry > time

// Search older authorizations only, never historical spend receipts. Read
// permissions at the selected snapshot, not the original registration block.
export async function olderGrants(c: Context, before: bigint, known: Grant[]) {
  const ids = new Set(known.map((g) => g.key))
  const found: Grant[] = []
  for (let i = 0; i < 10 && before > 0n; i++) {
    const fromBlock = before > 100000n ? before - 100000n : 0n
    const logs = await c.client.getLogs({
      address: keychain.address,
      event: getAbiItem({ abi: keychain.abi, name: 'KeyAuthorized' }),
      args: { account: c.account },
      fromBlock,
      toBlock: before - 1n,
      strict: true,
    })
    for (const log of logs.reverse()) {
      const key = log.args.publicKey
      if (ids.has(key)) continue
      if (found.length === 16) return { before: log.blockNumber + 1n, found }
      ids.add(key)
      found.push(await grant(c, key))
    }
    before = fromBlock
  }
  return { before, found }
}

export async function inspect(network: Network, value: string, at: string, signal: AbortSignal) {
  const { input, height } = lookup(value, at)
  const chain = networks[network]
  const client: PublicClient = createPublicClient({
    transport: http(chain.rpcUrls.default.http[0], {
      batch: { batchSize: 12 },
      timeout: 15000,
      retryCount: 1,
      fetchOptions: { signal },
    }),
  })
  const tx = isHash(input) ? await transaction(client, input) : null
  if (isHash(input) && !tx?.blockNumber)
    throw Error('No confirmed transaction on this network. Check the hash or switch networks.')
  const account = getAddress(tx?.from ?? input)
  const [header, schedule] = await Promise.all([
    client.getBlock({ blockNumber: tx?.blockNumber ? BigInt(tx.blockNumber) : height }),
    client.request<{
      Method: 'tempo_forkSchedule'
      Parameters: []
      ReturnType: { schedule: { activationTime: number; name: string }[] }
    }>({ method: 'tempo_forkSchedule', params: [] }),
  ])
  const block = header.number,
    time = header.timestamp
  const fork = schedule.schedule.filter((f) => f.activationTime <= time).at(-1)?.name ?? 'Unknown'
  const from = block >= 99999n ? block - 99999n : 0n
  const { tokens, tokenName } = assets(network)
  const c: Context = {
    client,
    tokens,
    account,
    block,
    from,
    explorer: network === 'Mainnet' ? 'https://tempo.com/explorer' : chain.blockExplorers.default.url,
  }
  const params = { blockNumber: block, args: [account] as const }
  const warnings: string[] = []
  const [code, commitment, configLogs, keyLogs, reverse, balances, nonce, feeToken] = await Promise.all([
    client.getCode({ address: account, blockNumber: block }),
    Number(fork.slice(1)) >= 14 ? commitmentAt(client, account, block) : zeroHash,
    events(c, registry.address).catch(() => {
      warnings.push('Owner history unavailable')
      return []
    }),
    events(c, keychain.address).catch(() => {
      warnings.push('Key history unavailable')
      return []
    }),
    events(c, keychain.address, true).catch(() => {
      warnings.push('Reverse lookup unavailable')
      return []
    }),
    Promise.all(
      tokens.map((token) =>
        client
          .readContract({ ...params, address: token, abi: Abis.tip20, functionName: 'balanceOf' })
          .catch(() => undefined),
      ),
    ),
    client.getTransactionCount({ address: account, blockNumber: block }),
    client
      .readContract({
        ...params,
        address: Addresses.feeManager,
        abi: Abis.feeManager,
        functionName: 'userTokens',
      })
      .catch(() => undefined),
  ])
  const history: Event[] = [...configLogs]
  if (commitment !== zeroHash && !history.length && from > 0n) {
    try {
      history.push(...(await findConfig(c, commitment, signal)))
    } catch {
      warnings.push('Older owner events unavailable')
    }
  }
  const latest = history.at(-1)
  const candidate = latest && configOf(latest)
  const config = candidate && AccountConfig.getCommitment(candidate) === commitment ? candidate : undefined
  if (!config && commitment !== zeroHash)
    warnings.push('Could not verify owners against the stored commitment.')
  const upgrade = history.find((e) => e.eventName === 'AccountUpgraded')
  const source = upgrade ? await transaction(client, upgrade.transactionHash!).catch(() => null) : null
  const upgradeSigner =
    source?.from.toLowerCase() === account.toLowerCase() ? source.signature?.type : undefined
  const signer = upgradeSigner ?? tx?.signature?.type
  const observed = (
    {
      webAuthn: 'WebAuthn',
      p256: 'P-256',
      secp256k1: 'secp256k1',
      mlDsa65: 'ML-DSA-65',
      slhDsa128: 'SLH-DSA',
    } as Record<string, string>
  )[signer ?? '']
  const owners =
    config?.owners.map((o) => ({
      ...o,
      kind:
        upgradeSigner && o.owner.toLowerCase() === account.toLowerCase() && observed ? observed : 'Unknown',
    })) ?? []
  const logs = [...history, ...keyLogs].sort(
    (a, b) => Number(b.blockNumber! - a.blockNumber!) || b.logIndex! - a.logIndex!,
  )
  const ids = [...new Set(logs.flatMap((e) => ('publicKey' in e.args ? [e.args.publicKey] : [])))]
  if (ids.length > 16) warnings.push('Showing the 16 most recently observed keys.')
  const grants = (
    await Promise.all(
      ids.slice(0, 16).map(async (key) => {
        const related = logs.filter((e) => 'publicKey' in e.args && e.args.publicKey === key)
        const extra = related.flatMap((e) => ('token' in e.args ? [e.args.token] : []))
        const authorization = related.find((e) => e.eventName === 'KeyAuthorized')
        const origin = authorization
          ? await transaction(client, authorization.transactionHash!).catch(() => null)
          : null
        const inline = origin?.keyAuthorization
        if (inline?.keyId.toLowerCase() === key.toLowerCase())
          extra.push(...(inline.limits ?? []).map((l) => l.token))
        return grant(c, key, extra).catch(() => {
          warnings.push(`Key unavailable: ${key}`)
          return null
        })
      }),
    )
  ).filter((g) => g !== null)
  const parents = [
    ...new Set(
      reverse
        .reverse()
        .flatMap((e) =>
          e.eventName === 'KeyAuthorized' || e.eventName === 'AccessKeySpend' ? [e.args.account] : [],
        ),
    ),
  ]
  if (parents.length > 12) warnings.push('Showing the 12 most recently observed parent accounts.')
  const incoming = await Promise.all(
    parents.slice(0, 12).map(async (parent) => ({
      parent,
      grant: await grant({ ...c, account: parent }, account).catch(() => null),
    })),
  )
  const model =
    commitment !== zeroHash
      ? 'Configurable account'
      : code?.startsWith('0xef0100')
        ? 'Delegated EOA'
        : code
          ? 'Contract'
          : 'No registered configuration'
  return {
    ...c,
    network,
    model,
    time,
    code,
    commitment,
    config,
    owners,
    logs,
    grants,
    incoming,
    tokenName,
    balances: new Map(tokens.map((token, i) => [token, balances[i]])),
    nonce,
    feeToken,
    warnings,
    fork,
    tx,
    input,
    observed,
    blockHash: header.hash,
  }
}
export type Snapshot = Awaited<ReturnType<typeof inspect>>
