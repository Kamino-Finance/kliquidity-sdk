import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createNoopSigner, createSolanaRpc, getAddressDecoder, getProgramDerivedAddress } from '@solana/kit';
import { TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { TOKEN_2022_PROGRAM_ADDRESS, findAssociatedTokenPda } from '@solana-program/token-2022';
import { getWhirlpoolStrategyDecoder } from '../src/@codegen/kliquidity/accounts';
import { getCollateralInfoDecoder } from '../src/@codegen/kliquidity/types';
import { Kamino } from '../src/Kamino';
import { DEFAULT_PUBLIC_KEY } from '../src/constants/pubkeys';

const key = (seed: number) => getAddressDecoder().decode(new Uint8Array(32).fill(seed));

for (const active of [[0, 1, 2, 3, 4, 5], [1, 3, 5], []]) {
  test(`closeStrategy keeps reward slots in order with ${active.length} active vaults`, async () => {
    const kamino = new Kamino('mainnet-beta', createSolanaRpc('http://127.0.0.1:8899'));
    const [owner] = await getProgramDerivedAddress({ programAddress: kamino.getProgramID(), seeds: ['admin'] });
    const admin = createNoopSigner(owner);
    const baseVaultAuthority = key(1);
    const pool = key(2);
    const rewards = Array.from({ length: 6 }, (_, index) => ({
      rewardVault: active.includes(index) ? key(10 + index) : DEFAULT_PUBLIC_KEY,
      rewardMint: key(20 + index),
      decimals: active.includes(index) ? 6n : 0n,
      tokenProgram: index % 2 ? TOKEN_2022_PROGRAM_ADDRESS : TOKEN_PROGRAM_ADDRESS,
    }));
    const decoder = getWhirlpoolStrategyDecoder();
    const empty = decoder.decode(new Uint8Array(decoder.fixedSize));
    const strategy = {
      ...empty,
      adminAuthority: owner,
      globalConfig: key(3),
      baseVaultAuthority,
      pool,
      position: DEFAULT_PUBLIC_KEY,
      tokenAVault: key(4),
      tokenBVault: key(5),
      tokenAMint: key(6),
      tokenBMint: key(7),
      tokenATokenProgram: DEFAULT_PUBLIC_KEY,
      tokenBTokenProgram: TOKEN_2022_PROGRAM_ADDRESS,
      strategyDex: 1n,
      reward0Vault: rewards[0].rewardVault,
      reward0CollateralId: 0n,
      reward0Decimals: rewards[0].decimals,
      reward1Vault: rewards[1].rewardVault,
      reward1CollateralId: 1n,
      reward1Decimals: rewards[1].decimals,
      reward2Vault: rewards[2].rewardVault,
      reward2CollateralId: 2n,
      reward2Decimals: rewards[2].decimals,
      kaminoRewards: rewards.slice(3).map((reward, i) => ({ ...empty.kaminoRewards[i], ...reward })),
    };
    const collateralDecoder = getCollateralInfoDecoder();
    const collateral = collateralDecoder.decode(new Uint8Array(collateralDecoder.fixedSize));
    kamino.getCollateralInfos = async () =>
      rewards.slice(0, 3).map(({ rewardMint }) => ({ ...collateral, mint: rewardMint }));
    kamino.getAccountOwner = async (mint) => {
      const reward = rewards.find((item) => item.rewardMint === mint);
      assert.ok(reward?.decimals, 'only initialized reward mints should be queried');
      return reward.tokenProgram;
    };

    const ix = await kamino.closeStrategy(admin, { address: key(8), strategy });
    const accounts = ix.accounts!.map((account) => account.address);
    const ata = async (mint: typeof owner, tokenProgram: typeof owner) =>
      (await findAssociatedTokenPda({ mint, owner, tokenProgram }))[0];
    assert.deepEqual(accounts.slice(11, 13), [
      await ata(strategy.tokenAMint, TOKEN_PROGRAM_ADDRESS),
      await ata(strategy.tokenBMint, TOKEN_2022_PROGRAM_ADDRESS),
    ]);
    assert.deepEqual(
      accounts.slice(15, 21),
      rewards.map((r) => (r.decimals ? r.rewardVault : baseVaultAuthority))
    );
    assert.deepEqual(
      accounts.slice(21, 27),
      await Promise.all(rewards.map((r) => (r.decimals ? ata(r.rewardMint, r.tokenProgram) : baseVaultAuthority)))
    );
    assert.deepEqual(
      accounts.slice(34),
      rewards.flatMap((r) => (r.decimals ? [r.rewardMint, r.tokenProgram] : [pool, TOKEN_PROGRAM_ADDRESS]))
    );
  });
}
