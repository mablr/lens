import { AccountConfig } from 'ox/tempo'
import { isAddress, isHash } from 'viem'

export function parseBlock(value: string) {
  const height = value.trim()
  if (!/^(?:\d{1,16}|\d{1,3}(?:,\d{3}){1,5})$/.test(height)) return
  const digits = height.replaceAll(',', '')
  if (digits.length <= 16) return BigInt(digits)
}

export function lookup(value: string, at: string) {
  const input = value.trim()
  if (!isAddress(input, { strict: false }) && !isHash(input))
    throw Error('Enter a public Tempo address or a transaction hash.')
  const height = parseBlock(at)
  if (at && (height === undefined || isHash(input)))
    throw Error('Use a block number with an address. A transaction already selects its block.')
  return { input, height }
}
export function quorum(weights: number[], threshold: number) {
  const sorted = [...weights].sort((a, b) => b - a).slice(0, AccountConfig.maxSignatures)
  let weight = 0,
    required = 0
  for (const w of sorted) {
    if (weight < threshold) required++
    weight += w
  }
  return { weight, minimum: weight >= threshold ? required : null }
}
export function pqStatus(owners: { weight: number; kind: string }[], threshold: number) {
  const classical = owners.filter((o) => ['WebAuthn', 'P-256', 'secp256k1'].includes(o.kind))
  if (
    quorum(
      classical.map((o) => o.weight),
      threshold,
    ).minimum
  )
    return 'Classical quorum possible'
  if (
    quorum(
      owners.filter((o) => !['SLH-DSA', 'ML-DSA-65'].includes(o.kind)).map((o) => o.weight),
      threshold,
    ).minimum
  )
    return 'Unknown signer types'
  return 'PQ approval required'
}
export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
export const kinds = ['secp256k1', 'P-256', 'WebAuthn', 'Configurable', 'SLH-DSA', 'ML-DSA-65']
