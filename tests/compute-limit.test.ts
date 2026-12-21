import assert from 'node:assert/strict';
import test from 'node:test';
import { getSetComputeUnitLimitInstructionDataDecoder, MAX_COMPUTE_UNIT_LIMIT } from '@solana-program/compute-budget';
import { createComputeUnitLimitIx } from '../src/utils/tokenUtils';

function limit(input?: Parameters<typeof createComputeUnitLimitIx>[0]) {
  const ix = createComputeUnitLimitIx(input);
  return getSetComputeUnitLimitInstructionDataDecoder().decode(ix.data!).units;
}

test('preserves the default and explicit compute limits', () => {
  assert.equal(limit(), 400_000);
  assert.equal(limit(250_001), 250_001);
});

test('rounds up a ten percent margin and caps the result', () => {
  assert.equal(limit({ err: null, unitsConsumed: 100_001n }), 110_002);
  assert.equal(limit({ err: null, unitsConsumed: 100_000n }), 110_000);
  assert.equal(limit({ err: null, unitsConsumed: 1_300_000n }), MAX_COMPUTE_UNIT_LIMIT);
});

test('rejects failed simulations and unusable estimates', () => {
  assert.throws(() => limit({ err: 'BlockhashNotFound', unitsConsumed: 123n }), /failed simulation/);
  assert.throws(() => limit({ err: null }), /unitsConsumed/);
  for (const unitsConsumed of [-1n, 0n, 1_400_001n]) {
    assert.throws(() => limit({ err: null, unitsConsumed }), /unitsConsumed/);
  }
});
