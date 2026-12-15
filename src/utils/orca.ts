import {
  address,
  Address,
  GetAccountInfoApi,
  getAddressEncoder,
  GetMultipleAccountsApi,
  getProgramDerivedAddress,
  Rpc,
} from '@solana/kit';
import { encodeUtf8 } from './bytes';
import { ProgramDerivedAddress } from '@solana/kit';
import { ONE_BN, U64_MAX_BI, ZERO_BN } from '../constants';
import { Percentage } from './types';
import { DEFAULT_ADDRESS, IncreaseLiquidityQuoteParam } from '@orca-so/whirlpools';
import { fetchAllMaybeTickArray, type Whirlpool } from '../@codegen/whirlpools/accounts';
import { unwrapAccounts } from './codamaHelpers';
import {
  _MAX_TICK_INDEX,
  _MIN_TICK_INDEX,
  getTickArrayStartTickIndex,
  IncreaseLiquidityQuote,
  tickIndexToPrice,
  TransferFee,
} from '@orca-so/whirlpools-core';
import { increaseLiquidityQuoteA, increaseLiquidityQuoteB, increaseLiquidityQuote } from '@orca-so/whirlpools-core';
import { Whirlpool as WhirlpoolAPIResponse, WhirlpoolReward } from '../services/OrcaWhirlpoolsResponse';
import Decimal from 'decimal.js/decimal';
import { getRemoveLiquidityQuote } from './whirlpools';
import { FullBPS } from './CreationParameters';
import { fetchMaybeTickArray, getTickArrayAddress } from '@orca-so/whirlpools-client';
import { sleep } from './utils';
import { positivePrice } from './strategyPrice';

export const defaultSlippagePercentageBPS = 10;
const addressEncoder = getAddressEncoder();

const TICK_ARRAY_SIZE = 88;

const SECONDS_PER_YEAR =
  60 * // SECONDS
  60 * // MINUTES
  24 * // HOURS
  365; // DAYS

function estimateRewardApr(
  reward: WhirlpoolReward,
  rewardTokenDecimals: number,
  concentratedValue: Decimal,
  tokenPrices: Map<Address, Decimal>
) {
  const { mint } = reward;
  if (typeof reward.emissionsPerSecond !== 'string' || !Number.isFinite(Number(reward.emissionsPerSecond)))
    return undefined;
  const emissionsPerSecond = new Decimal(reward.emissionsPerSecond).div(new Decimal(10).pow(rewardTokenDecimals));
  if (emissionsPerSecond.isZero()) return 0;
  const rewardTokenPrice = tokenPrices.get(address(mint));
  if (!positivePrice(emissionsPerSecond) || !positivePrice(rewardTokenPrice)) return undefined;
  const apr = emissionsPerSecond.mul(SECONDS_PER_YEAR).mul(rewardTokenPrice).div(concentratedValue).toNumber();
  return Number.isFinite(apr) ? apr : undefined;
}

export async function getTickArray(
  programId: Address,
  whirlpoolAddress: Address,
  startTick: number
): Promise<ProgramDerivedAddress> {
  return await getProgramDerivedAddress({
    seeds: [encodeUtf8('tick_array'), addressEncoder.encode(whirlpoolAddress), encodeUtf8(startTick.toString())],
    programAddress: programId,
  });
}

export function getTokenAFromLiquidity(
  liquidity: bigint,
  sqrtPrice0X64: bigint,
  sqrtPrice1X64: bigint,
  roundUp: boolean
): bigint {
  const [sqrtPriceLowerX64, sqrtPriceUpperX64] = orderSqrtPrice(sqrtPrice0X64, sqrtPrice1X64);

  const numerator = (liquidity * (sqrtPriceUpperX64 - sqrtPriceLowerX64)) << 64n;
  const denominator = sqrtPriceUpperX64 * sqrtPriceLowerX64;
  if (roundUp) {
    return divRoundUp(numerator, denominator);
  } else {
    return numerator / denominator;
  }
}

export function getTokenBFromLiquidity(
  liquidity: bigint,
  sqrtPrice0X64: bigint,
  sqrtPrice1X64: bigint,
  roundUp: boolean
): bigint {
  const [sqrtPriceLowerX64, sqrtPriceUpperX64] = orderSqrtPrice(sqrtPrice0X64, sqrtPrice1X64);

  const result = liquidity * (sqrtPriceUpperX64 - sqrtPriceLowerX64);
  if (roundUp) {
    return shiftRightRoundUp(result);
  } else {
    return result >> 64n;
  }
}

export function getNearestValidTickIndexFromTickIndex(tickIndex: number, tickSpacing: number): number {
  return tickIndex - (tickIndex % tickSpacing);
}

export function getIncreaseLiquidityQuote(
  param: IncreaseLiquidityQuoteParam,
  pool: Whirlpool,
  tickLowerIndex: number,
  tickUpperIndex: number,
  slippageToleranceBps: number,
  transferFeeA: TransferFee | undefined,
  transferFeeB: TransferFee | undefined
): IncreaseLiquidityQuote {
  if ('liquidity' in param) {
    return increaseLiquidityQuote(
      param.liquidity,
      slippageToleranceBps,
      pool.sqrtPrice,
      tickLowerIndex,
      tickUpperIndex,
      transferFeeA,
      transferFeeB
    );
  } else if ('tokenA' in param) {
    return increaseLiquidityQuoteA(
      param.tokenA,
      slippageToleranceBps,
      pool.sqrtPrice,
      tickLowerIndex,
      tickUpperIndex,
      transferFeeA,
      transferFeeB
    );
  } else {
    return increaseLiquidityQuoteB(
      param.tokenB,
      slippageToleranceBps,
      pool.sqrtPrice,
      tickLowerIndex,
      tickUpperIndex,
      transferFeeA,
      transferFeeB
    );
  }
}

function orderSqrtPrice(sqrtPrice0X64: bigint, sqrtPrice1X64: bigint): [bigint, bigint] {
  if (sqrtPrice0X64 < sqrtPrice1X64) {
    return [sqrtPrice0X64, sqrtPrice1X64];
  } else {
    return [sqrtPrice1X64, sqrtPrice0X64];
  }
}

function shiftRightRoundUp(n: bigint): bigint {
  let result = n >> 64n;

  if (n % U64_MAX_BI > ZERO_BN) {
    result = result + ONE_BN;
  }

  return result;
}

function divRoundUp(n0: bigint, n1: bigint): bigint {
  const hasRemainder = n0 % n1 !== ZERO_BN;
  if (hasRemainder) {
    return n0 / n1 + ONE_BN;
  } else {
    return n0 / n1;
  }
}

export function adjustForSlippage(n: bigint, { numerator, denominator }: Percentage, adjustUp: boolean): bigint {
  if (adjustUp) {
    return (n * (denominator + numerator)) / denominator;
  } else {
    return (n * denominator) / (denominator + numerator);
  }
}

export type EstimatedAprs = {
  fee: number;
  rewards: number[];
};

export const ZERO_APR = {
  fee: 0,
  rewards: [0, 0, 0],
};

export function estimateAprsForPriceRange(
  pool: WhirlpoolAPIResponse,
  tokenPrices: Map<Address, Decimal>,
  fees24h: number,
  tickLowerIndex: number,
  tickUpperIndex: number,
  rewardsDecimals: Map<Address, number>
): EstimatedAprs | undefined {
  const tokenPriceA = tokenPrices.get(address(pool.tokenMintA));
  const tokenPriceB = tokenPrices.get(address(pool.tokenMintB));

  if (
    !Number.isFinite(fees24h) ||
    fees24h < 0 ||
    !positivePrice(tokenPriceA) ||
    !positivePrice(tokenPriceB) ||
    tickLowerIndex >= tickUpperIndex ||
    BigInt(pool.liquidity) <= 0n ||
    BigInt(pool.sqrtPrice) <= 0n
  ) {
    return undefined;
  }

  // Value of liquidity if the entire liquidity were concentrated between tickLower/Upper
  // Since this is virtual liquidity, concentratedValue should actually be less than totalValue
  const { minTokenA, minTokenB } = getRemoveLiquidityQuote({
    positionAddress: DEFAULT_ADDRESS,
    tickCurrentIndex: pool.tickCurrentIndex,
    sqrtPrice: BigInt(pool.sqrtPrice),
    tickLowerIndex,
    tickUpperIndex,
    liquidity: BigInt(pool.liquidity),
    slippageTolerance: { numerator: ZERO_BN, denominator: BigInt(FullBPS) },
  });
  const tokenValueA = getTokenValue(minTokenA, pool.tokenA.decimals, tokenPriceA);
  const tokenValueB = getTokenValue(minTokenB, pool.tokenB.decimals, tokenPriceB);
  const concentratedValue = tokenValueA.add(tokenValueB);

  if (!positivePrice(concentratedValue)) return undefined;
  const feesPerYear = new Decimal(fees24h).mul(365).div(new Decimal(10).pow(6)); // scale from lamports of USDC to tokens
  const feeApr = feesPerYear.div(concentratedValue).toNumber();

  if (!Number.isFinite(feeApr)) return undefined;
  const rewards: number[] = [];
  for (const reward of pool.rewards) {
    const decimals = rewardsDecimals.get(address(reward.mint));
    const apr = decimals === undefined ? 0 : estimateRewardApr(reward, decimals, concentratedValue, tokenPrices);
    if (apr === undefined) return undefined;
    rewards.push(apr);
  }
  return { fee: feeApr, rewards };
}

function getTokenValue(tokenAmount: bigint, decimals: number, tokenPrice: Decimal): Decimal {
  return tokenPrice.mul(new Decimal(tokenAmount.toString()).div(new Decimal(10).pow(decimals)));
}

export async function getLowestInitializedTickArrayTickIndex(
  rpc: Rpc<GetAccountInfoApi>,
  whirlpoolAddress: Address,
  tickSpacing: number
): Promise<number> {
  const minTick = _MIN_TICK_INDEX();
  let startTickIndex = getTickArrayStartTickIndex(minTick, tickSpacing);

  // eslint-disable-next-line
  while (true) {
    const [tickArrayAddress] = await getTickArrayAddress(whirlpoolAddress, startTickIndex);
    const tickArray = await fetchMaybeTickArray(rpc, tickArrayAddress);

    if (tickArray.exists) {
      return startTickIndex;
    }

    startTickIndex += TICK_ARRAY_SIZE * tickSpacing;
    await sleep(500);
  }
}

export async function getHighestInitializedTickArrayTickIndex(
  rpc: Rpc<GetAccountInfoApi>,
  whirlpoolAddress: Address,
  tickSpacing: number
): Promise<number> {
  const maxTick = _MAX_TICK_INDEX();
  let startTickIndex = getTickArrayStartTickIndex(maxTick, tickSpacing);

  // eslint-disable-next-line
  while (true) {
    const [tickArrayAddress] = await getTickArrayAddress(whirlpoolAddress, startTickIndex);
    const tickArray = await fetchMaybeTickArray(rpc, tickArrayAddress);

    if (tickArray.exists) {
      return startTickIndex;
    }

    startTickIndex -= TICK_ARRAY_SIZE * tickSpacing;
    await sleep(500);
  }
}

export type LiquidityDataPoint = {
  liquidity: Decimal;
  price: Decimal;
  tickIndex: number;
};
export type WhirlpoolLiquidityDistribution = {
  currentPrice: Decimal;
  currentTickIndex: number;
  datapoints: LiquidityDataPoint[];
};

export async function getLiquidityDistribution(
  rpc: Rpc<GetMultipleAccountsApi>,
  poolAddress: Address,
  poolData: WhirlpoolAPIResponse,
  tickLower: number,
  tickUpper: number,
  whirlpoolProgramId: Address
): Promise<WhirlpoolLiquidityDistribution> {
  const datapoints: LiquidityDataPoint[] = [];

  const tokenDecimalsA = poolData.tokenA.decimals;
  const tokenDecimalsB = poolData.tokenB.decimals;

  const tickArrayAddresses = await getSurroundingTickArrayAddresses(
    poolAddress,
    poolData,
    tickLower,
    tickUpper,
    whirlpoolProgramId
  );
  const tickArrays = unwrapAccounts(await fetchAllMaybeTickArray(rpc, tickArrayAddresses));

  const currentLiquidity = new Decimal(poolData.liquidity.toString());
  let relativeLiquidity = currentLiquidity;
  let minLiquidity = new Decimal(0);
  let liquidity = new Decimal(0);

  tickArrays.forEach((tickArray) => {
    if (!tickArray) {
      return;
    }

    const startIndex = tickArray.startTickIndex;
    tickArray.ticks.forEach((tick, index) => {
      const tickIndex = startIndex + index * poolData.tickSpacing;
      const price = tickIndexToPrice(tickIndex, tokenDecimalsA, tokenDecimalsB);
      const liquidityNet = new Decimal(tick.liquidityNet.toString());
      liquidity = liquidity.add(liquidityNet);
      datapoints.push({ liquidity: new Decimal(liquidity), price: new Decimal(price), tickIndex });

      minLiquidity = liquidity.lt(minLiquidity) ? liquidity : minLiquidity;

      if (tickIndex === poolData.tickCurrentIndex) {
        relativeLiquidity = relativeLiquidity.sub(liquidityNet);
      }
    });
  });

  if (!relativeLiquidity.eq(currentLiquidity)) {
    minLiquidity = minLiquidity.add(relativeLiquidity);
    datapoints.forEach((datapoint) => {
      datapoint.liquidity = datapoint.liquidity.add(relativeLiquidity);
    });
  }

  if (minLiquidity.lt(0)) {
    datapoints.forEach((datapoint) => {
      datapoint.liquidity = datapoint.liquidity.add(minLiquidity.neg());
    });
  }

  return {
    currentPrice: new Decimal(poolData.price),
    currentTickIndex: poolData.tickCurrentIndex,
    datapoints,
  };
}

async function getSurroundingTickArrayAddresses(
  poolAddress: Address,
  pool: WhirlpoolAPIResponse,
  tickLower: number,
  tickUpper: number,
  programId: Address
): Promise<Address[]> {
  const tickArrayAddresses: Address[] = [];

  let startIndex = getTickArrayStartTickIndex(tickLower, pool.tickSpacing);
  while (startIndex <= tickUpper) {
    const [address, _bump] = await getTickArrayPda(programId, poolAddress, startIndex);
    tickArrayAddresses.push(address);

    try {
      startIndex = getTickArrayStartTickIndex(startIndex, pool.tickSpacing);
    } catch (_e) {
      return tickArrayAddresses;
    }
  }
  return tickArrayAddresses;
}

export async function getTickArrayPda(
  programId: Address,
  poolAddress: Address,
  startIndex: number
): Promise<[Address, number]> {
  const pdaWithBump = await getProgramDerivedAddress({
    seeds: [encodeUtf8('tick_array'), addressEncoder.encode(poolAddress), encodeUtf8(startIndex.toString())],
    programAddress: programId,
  });

  return [pdaWithBump[0], pdaWithBump[1]];
}
