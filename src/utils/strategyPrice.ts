import { Scope, U16_MAX, stripFrozenFlag } from '@kamino-finance/scope-sdk';
import type { OracleMappings, OraclePrices } from '@kamino-finance/scope-sdk/dist/@codegen/scope/accounts';
import { OracleType } from '@kamino-finance/scope-sdk/dist/@codegen/scope/types';
import type { Address } from '@solana/kit';
import Decimal from 'decimal.js';
import type { CollateralInfo } from '../@codegen/kliquidity/types';
import type { PriceObservation, StrategyPriceOptions } from '../models/EnrichedScopePrice';
import { stripTwapZeros } from './utils';

const CANARY_BREAKERS = 53;

type Mappings = { address: Address; data: OracleMappings };
type RawReading = {
  price: Decimal | null;
  status: PriceObservation['status'];
  timestamp: bigint;
  lastUpdatedSlot: bigint;
};
type NativeResolver = (
  chain: number[],
  prices: OraclePrices,
  mappings: Mappings | null,
  freshness: { nowSeconds: bigint; maxAgeSeconds: bigint }
) => RawReading;
function hasResolver(scope: typeof Scope): scope is typeof Scope & { resolveScopeChain: NativeResolver } {
  return 'resolveScopeChain' in scope && typeof scope.resolveScopeChain === 'function';
}
function hasMappingFetcher(
  scope: Scope
): scope is Scope & { getOracleMappingsByAddress: (address: Address) => Promise<Mappings | null> } {
  return 'getOracleMappingsByAddress' in scope && typeof scope.getOracleMappingsByAddress === 'function';
}
export function positivePrice(price: Decimal | null | undefined): price is Decimal {
  return price !== null && price !== undefined && price.isFinite() && price.gt(0);
}
export function priceRatio(a: Decimal | null, b: Decimal | null): Decimal | undefined {
  if (!positivePrice(a) || !positivePrice(b)) return undefined;
  const ratio = a.div(b);
  return positivePrice(ratio) ? ratio : undefined;
}
export function observationPriority(reading: PriceObservation): number {
  if (reading.status === 'live') return 4;
  if (reading.source === 'fallback') return reading.rawPrice === null ? 2 : 3;
  return reading.rawPrice === null ? 0 : 1;
}
export function missingObservation(): PriceObservation {
  return { price: null, rawPrice: null, status: 'missing', source: null, timestamp: 0n, lastUpdatedSlot: 0n };
}
export function withPriceFallback(reading: PriceObservation, price: Decimal | undefined): PriceObservation {
  return reading.status !== 'live' && positivePrice(price) ? { ...reading, price, source: 'fallback' } : reading;
}

export class StrategyPriceReader {
  private readonly mappings = new WeakMap<OraclePrices, Promise<Mappings | null>>();
  constructor(private readonly scope: Scope) {}
  async read(
    info: CollateralInfo | undefined,
    prices: Record<Address, OraclePrices>,
    kind: 'spot' | 'twap',
    nowSeconds: bigint,
    options?: StrategyPriceOptions
  ): Promise<PriceObservation> {
    if (!info) return missingObservation();
    const feed = prices[info.scopeFeed];
    const chain = kind === 'spot' ? info.scopePriceChain : stripTwapZeros(info.scopeTwapPriceChain);
    if (!feed || !chain.length || (chain.length > 1 && chain.every((id) => id === 0))) return missingObservation();
    // Scope and the program drop unused entries at any position of the chain.
    const links = chain.filter((id) => id !== U16_MAX);
    if (!links.length) return missingObservation();
    const maxAgeSeconds = kind === 'spot' ? info.maxAgePriceSeconds : info.maxAgeTwapSeconds;
    let mapping: Mappings | null = null;
    if (chain.some((id) => feed.prices[id]?.price.value === 0n && feed.prices[id].unixTimestamp > 0n)) {
      const address = feed.oracleMappings;
      if (options?.mappings) {
        const data = options.mappings.get(address);
        if (data) mapping = { address, data };
      } else if (hasMappingFetcher(this.scope)) {
        let pending = this.mappings.get(feed);
        if (!pending) {
          pending = this.scope.getOracleMappingsByAddress(address).catch(() => {
            this.mappings.delete(feed);
            return null;
          });
          this.mappings.set(feed, pending);
        }
        mapping = await pending;
      }
    }
    let raw: RawReading;
    if (hasResolver(Scope)) {
      // Scope's resolver accepts unused entries only at the end. Move them there rather than drop them: it treats a
      // chain of only zeros, such as [0, 0], as unset.
      const padding = Array<number>(chain.length - links.length).fill(U16_MAX);
      raw = Scope.resolveScopeChain([...links, ...padding], feed, mapping, { nowSeconds, maxAgeSeconds });
    } else {
      // Published Scope 14.0.0 has no resolver. A stored MultiplicationChain zero stays `zero`: the product keeps only
      // its sources' oldest slot, so it cannot show which input zeroed it. Only a fresh zero guard used directly as a
      // link is a breaker.
      const types = mapping?.address === feed.oracleMappings ? mapping.data.priceTypes : undefined;
      let timestamp: bigint | undefined;
      let slot: bigint | undefined;
      let price = new Decimal(1);
      let future = false;
      let zero = false;
      let breaker = false;
      for (const id of links) {
        const entry = feed.prices[id];
        if (
          !Number.isInteger(id) ||
          id < 0 ||
          id >= 512 ||
          !entry ||
          entry.price.value < 0n ||
          entry.price.exp < 0n ||
          entry.unixTimestamp <= 0n ||
          entry.lastUpdatedSlot <= 0n
        )
          return missingObservation();
        if (entry.unixTimestamp > nowSeconds) future = true;
        if (entry.price.value === 0n) {
          zero = true;
          const type: number | null = types?.[id] === undefined ? null : stripFrozenFlag(types[id]);
          breaker ||= (type === OracleType.Conditional || type === CANARY_BREAKERS) && entry.price.exp === 0n;
        }
        timestamp = timestamp === undefined || entry.unixTimestamp < timestamp ? entry.unixTimestamp : timestamp;
        slot = slot === undefined || entry.lastUpdatedSlot < slot ? entry.lastUpdatedSlot : slot;
        price = price.mul(new Decimal(`${entry.price.value}e-${entry.price.exp}`));
      }
      if (timestamp === undefined || slot === undefined || !price.isFinite() || (price.isZero() && !zero))
        return missingObservation();
      raw = {
        price,
        timestamp,
        lastUpdatedSlot: slot,
        status:
          future || nowSeconds - timestamp > maxAgeSeconds
            ? 'stale'
            : !price.isZero()
              ? 'live'
              : breaker
                ? 'circuitBreaker'
                : 'zero',
      };
    }
    return {
      price: raw.price,
      rawPrice: raw.price,
      status: raw.status,
      source: raw.price === null ? null : 'scope',
      timestamp: raw.timestamp,
      lastUpdatedSlot: raw.lastUpdatedSlot,
    };
  }
}
