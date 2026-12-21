import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { address, createSolanaRpc } from '@solana/kit';
import { Kamino } from '../src/Kamino';

const kamino = new Kamino('mainnet-beta', createSolanaRpc('http://127.0.0.1:8899'));
const mint = address('So11111111111111111111111111111111111111112');
const pool = address('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');

// Previous web3.js derivation with signed, big-endian ticks and the default CLMM program
// CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK.
const cases = [
  [-1200, 480, '8KfPBaWdvWQg1QRx319UcCkbwkpS2qxhYgt62VPDc1N5', 255],
  [0, 256, '6EanX89kkroq3rZNVqigLToRWD82qM6rcLh2yNvxU6iZ', 254],
  [-443636, 443636, 'XPh7j5N4BvrNJnK6ay4yEq6UNoBm667YiQaFu9QfV1b', 255],
] as const;

for (const [lower, upper, expected, bump] of cases) {
  test(`Raydium protocol position for ticks ${lower} to ${upper}`, async () => {
    const result = await kamino.getMetadataProgramAddressesRaydium(mint, pool, lower, upper);
    assert.deepEqual(result, {
      position: 'GXXjT3fK97HdbgxG9N2nfXLYfRS2hQxA9nFde4offe6k',
      positionBump: 255,
      protocolPosition: expected,
      protocolPositionBump: bump,
      positionMetadata: '6dM4TqWyWJsbx7obrdLcviBkTafD5E8av61zfU6jq57X',
      positionMetadataBump: 255,
    });
  });
}
