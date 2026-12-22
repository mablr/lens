import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lookup, quorum, pqStatus } from './model.ts'
import { assets } from './chain.ts'

test('transfer checks use only the selected network’s assets', () => {
  const main = assets('Mainnet')
  const testnet = assets('Moderato')
  assert.deepEqual(main.tokens.map(main.tokenName), ['pathUSD', 'OUSD', 'USDC.e', 'frxUSD', 'USDT0'])
  assert.deepEqual(testnet.tokens.map(testnet.tokenName), [
    'pathUSD',
    'OUSD',
    'AlphaUSD',
    'BetaUSD',
    'ThetaUSD',
  ])
  assert.equal(testnet.tokenName('0x20c000000000000000000000b9537d11c60e8b50'), undefined)
  assert.equal(main.tokenName('0x20c000000000000000000000b9537d11c60e8b50'), 'USDC.e')
})

test('a transaction pins its own height; an address accepts a historical block', () => {
  assert.throws(() => lookup('0x123', ''))
  const address = '0x' + 'ab'.repeat(20)
  assert.throws(() => lookup('0x' + 'bc'.repeat(32), '123'))
  assert.throws(() => lookup(address, '-1'))
  assert.equal(lookup(address, '0').height, 0n)
  assert.equal(lookup(address, ' 55,082,925 ').height, 55082925n)
  assert.throws(() => lookup(address, '55,08,925'))
  assert.throws(() => lookup(address, '1.5'))
  assert.equal(lookup(address, '').height, undefined)
})
test('quorum selects highest weights and respects the eight-approval limit', () => {
  assert.deepEqual(quorum([1, 3, 4], 6), { weight: 8, minimum: 2 })
  assert.deepEqual(quorum(Array(9).fill(1), 9), { weight: 8, minimum: null })
  assert.equal(quorum([], 1).minimum, null)
})
test('an unidentified owner must not count as evidence that PQ is required', () => {
  const owners = [
    { kind: 'WebAuthn', weight: 2 },
    { kind: 'Unknown', weight: 1 },
    { kind: 'ML-DSA-65', weight: 1 },
  ]
  assert.equal(pqStatus(owners, 2), 'Classical quorum possible')
  assert.equal(pqStatus(owners, 3), 'Unknown signer types')
  assert.equal(pqStatus(owners, 4), 'PQ approval required')
})
