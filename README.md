[![npm](https://img.shields.io/npm/v/@kamino-finance/kliquidity-sdk)](https://www.npmjs.com/package/@kamino-finance/kliquidity-sdk)

# Kamino Liquidity SDK

Typescript SDK for integrating with **Kamino Liquidity** (automated CLMM vaults) on Solana. Kamino manages concentrated liquidity positions across Orca Whirlpools, Raydium CLMM, and Meteora DLMM, handling automatic rebalancing, fee compounding, and reward collection.

## Strategy price observations

`getStrategyPrices` returns the observed Scope status, raw USD price, slot, timestamp and selected source for each token, TWAP and reward in `observations`. `getAllPrices` returns the same observations indexed by mint in separate spot and TWAP maps. A published zero remains available as zero. A missing reading has a null raw price. Expired and future-dated readings have status `stale`. With the feed's mapping account in the `mappings` option, a fresh zero Conditional or CanaryBreakers used directly as a chain link has status `circuitBreaker`. A zero MultiplicationChain has status `zero` even when a guard inside it is zero: the stored product keeps only its sources' oldest slot, so it cannot show which input zeroed it.

```typescript
const prices = await kamino.getStrategyPrices(strategy, collateralInfos, scopeFeeds, spotFallbacks, {
  twapPrices: twapFallbacks,
});
const { price, rawPrice, source, status } = prices.observations.aPrice;
```

A positive supplied fallback fills an unavailable price and preserves its observed status. The disabled-token service retains its existing automatic spot lookup. A configured zero alone never requests a market quote. Share valuations require prices for every exposed token and return zero when an exposed token has no value. A ratio or Orca APR with an unusable denominator is undefined.

As in the program, a TWAP chain ignores Scope entry 0 at any position, so a padded chain such as `[62, 0, 0, 0]` reads entry 62 alone. Spot chains keep entry 0.

A single `OraclePrices` account is accepted only when the call needs one Scope feed. When it needs several, pass the accounts keyed by feed address; a single account is rejected rather than replaced by current prices.

## Quick Start

```bash
npm install @kamino-finance/kliquidity-sdk @solana/kit decimal.js
```

```typescript
import { Kamino } from '@kamino-finance/kliquidity-sdk';
import { createSolanaRpc } from '@solana/kit';

const rpc = createSolanaRpc('https://api.mainnet-beta.solana.com');
const kamino = new Kamino('mainnet-beta', rpc);

// List all live strategies
const strategies = await kamino.getAllStrategiesWithFilters({ strategyCreationStatus: 'LIVE' });

// Get share price for a strategy
const sharePrice = await kamino.getStrategySharePrice(strategies[0].address);
console.log('Share price:', sharePrice.toString());
```

## Documentation

| Document | Description |
|----------|-------------|
| [Overview](./docs/overview.md) | Core concepts, installation, and SDK setup |
| [Reading Strategies](./docs/reading-strategies.md) | List strategies, get metrics, balances, and ranges |
| [Deposits](./docs/deposits.md) | Both-sided and single-sided deposits |
| [Withdrawals](./docs/withdrawals.md) | Partial and full share withdrawals |
| [Positions & PnL](./docs/positions-and-pnl.md) | User positions, fees, rewards, strategy holders |
| [REST API Reference](./docs/api-reference.md) | Kamino Public API endpoints |
| [API Response Types](./docs/api-response-types.md) | TypeScript interfaces for API responses |
| [SDK Types](./docs/sdk-types.md) | SDK type reference |
| [FAQ](./docs/faq.md) | Common questions |

## Examples

See the [examples/](./examples/) directory for runnable code. Setup:

```bash
cd examples
yarn install
export RPC_ENDPOINT=YOUR_RPC_URL_HERE
```

| Example | Run | Description |
|---------|-----|-------------|
| [Read strategy](./examples/example_read_strategy.ts) | `yarn read-strategy` | Strategy data, share price, token balances |
| [Read positions](./examples/example_read_positions.ts) | `yarn read-positions` | User positions and USD values |
| [Strategy APY](./examples/example_strategy_apy.ts) | `yarn strategy-apy` | APR/APY, position range, pool price |
| [Strategy holders](./examples/example_strategy_holders.ts) | `yarn strategy-holders` | All holders of a strategy |
| [Deposit & stake](./examples/example_deposit_and_stake.ts) | `yarn deposit-and-stake` | Deposit tokens and stake in farm |
| [Unstake & withdraw](./examples/example_unstake_and_withdraw.ts) | `yarn unstake-and-withdraw` | Unstake from farm and withdraw |

## Development

### Codegen

Copy the new `idl` from the kamino-liquidity program to `src/kamino-client/idl.json`:

```bash
yarn codegen:kliquidity
```
