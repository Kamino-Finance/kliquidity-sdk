import Decimal from 'decimal.js';
import type { OracleMappings, OraclePrices } from '@kamino-finance/scope-sdk/dist/@codegen/scope/accounts';
import { CollateralInfo } from '../@codegen/kliquidity/types';
import { Address } from '@solana/kit';

export type PriceObservation = {
  price: Decimal | null;
  rawPrice: Decimal | null;
  status: 'live' | 'stale' | 'circuitBreaker' | 'zero' | 'missing';
  source: 'scope' | 'fallback' | null;
  timestamp: bigint;
  lastUpdatedSlot: bigint;
};
export type StrategyPriceOptions = {
  nowSeconds?: bigint;
  twapPrices?: ReadonlyMap<Address, Decimal>;
  mappings?: ReadonlyMap<Address, OracleMappings>;
};
export type KaminoPricesWithStatus = KaminoPrices & {
  observations: { spot: Map<Address, PriceObservation>; twap: Map<Address, PriceObservation> };
};

export interface EnrichedScopePrice {
  status?: PriceObservation['status'];
  source?: PriceObservation['source'];
  rawPrice?: Decimal | null;
  /**
   * Price in USD
   */
  price: Decimal;
  /**
   * Token name (as specified in collateral infos)
   */
  name: string;
}

export interface KaminoPrices {
  /**
   * Spot prices where record key is token mint and value is enriched scope price
   */
  spot: MintToPriceMap;
  /**
   * Twap prices where record key is token mint and value is enriched scope price
   */
  twap: MintToPriceMap;
}

export type MintToPriceMap = Record<string, EnrichedScopePrice>;

export interface OraclePricesAndCollateralInfos {
  oraclePrices: [Address, OraclePrices][];
  collateralInfos: CollateralInfo[];
}
