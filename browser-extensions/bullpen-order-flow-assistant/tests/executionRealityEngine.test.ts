import { describe, expect, it } from 'vitest';
import { analyzeMarket, deriveDirectionalPressure, deriveSignal } from '../src/content/analytics';
import { buildExecutionReality } from '../src/content/executionRealityEngine';
import { parseMarketState } from '../src/content/parser';
import type { AssistantState, RawMarketSnapshot } from '../src/shared/types';

function rawOffDisplay(): RawMarketSnapshot {
  return {
    capturedAt: Date.now(),
    pageUrl: 'https://app.bullpen.fi/markets/mock',
    marketTitle: 'Mock off-display',
    timerText: '1m',
    sideLabels: [],
    visibleTexts: [],
    upPriceText: '78¢',
    downPriceText: '22¢',
    bestBidText: null,
    bestAskText: null,
    orderBookBidRows: [],
    orderBookAskRows: [],
    recentTradeRows: [],
    positionText: null,
    openOrderText: null,
    debugNotes: [],
    upOrderBookBidRows: [
      { label: 'b', priceText: '94¢', sizeText: '10 shares' },
      { label: 'b', priceText: '90¢', sizeText: '7 shares' },
      { label: 'b', priceText: '88¢', sizeText: '3 shares' },
    ],
    upOrderBookAskRows: [
      { label: 'a', priceText: '62¢', sizeText: '5 shares' },
      { label: 'a', priceText: '64¢', sizeText: '12 shares' },
      { label: 'a', priceText: '66¢', sizeText: '20 shares' },
    ],
    upBestBidText: '94¢',
    upBestAskText: '62¢',
    downOrderBookBidRows: [{ label: 'db', priceText: '20¢', sizeText: '100 shares' }],
    downOrderBookAskRows: [{ label: 'da', priceText: '22¢', sizeText: '100 shares' }],
    downBestBidText: '20¢',
    downBestAskText: '22¢',
  };
}

function assistantFrom(raw: RawMarketSnapshot): AssistantState {
  const market = parseMarketState(raw);
  const history = [market];
  const analytics = analyzeMarket(history);
  const signal = deriveSignal(market, analytics);
  return {
    market,
    analytics,
    signal,
    directionalPressure: { ...deriveDirectionalPressure(history), secondsUntilRefresh: null },
    events: [],
    lastUpdatedAt: market.capturedAt,
    debugMode: false,
    mockMode: false,
    recentUpPrices: [market.upPriceCents ?? 0],
  };
}

describe('executionRealityEngine', () => {
  it('computes buy gap when display is above liftable asks', () => {
    const exec = buildExecutionReality(assistantFrom(rawOffDisplay()), 'UP');
    expect(exec.displayFocusCents).toBe(78);
    expect(exec.bestFillableBuyCents).toBe(62);
    expect(exec.buyGapCents).toBe(16);
    expect(exec.fillableBuys[0]?.priceCents).toBe(62);
    expect(exec.fillableBuys[0]?.sizeAtLevel).toBe(5);
    expect(exec.fillableBuys[0]?.cumulativeInside).toBe(5);
    expect(exec.fillableSells[0]?.priceCents).toBe(94);
    expect(exec.tradeWalk).toBeNull();
    expect(exec.roundTrip.canResellAboveEntry).toBe(true);
    expect(exec.roundTrip.entryCents).toBe(62);
    expect(exec.roundTrip.bestResaleCents).toBe(94);
    expect(['STRONG_OFF_DISPLAY', 'ROUND_TRIP_AVAILABLE', 'DISPLAY_MISLEADING']).toContain(exec.opportunityHeadline);
  });

  it('walks cumulative depth and trade size (7 sh) for buys and bids ≥ second tier', () => {
    const exec = buildExecutionReality(assistantFrom(rawOffDisplay()), 'UP', 7);
    expect(exec.tradeWalk).not.toBeNull();
    expect(exec.tradeWalk?.needShares).toBe(7);
    expect(exec.tradeWalk?.sharesAtBestAskOnly).toBe(5);
    expect(exec.tradeWalk?.fullNeedAtBestAskOnly).toBe(false);
    expect(exec.tradeWalk?.buyCompletesThroughPriceCents).toBe(64);
    expect(exec.tradeWalk?.canCompleteFullBuyWalk).toBe(true);
    expect(exec.tradeWalk?.canCompleteFullSellWalk).toBe(true);
    expect(exec.tradeWalk?.sellAtOrAboveSecondTier?.thresholdCents).toBe(90);
    expect(exec.tradeWalk?.sellAtOrAboveSecondTier?.cumulativeShares).toBe(17);
    expect(exec.tradeWalk?.sellAtOrAboveSecondTier?.satisfiesFullNeed).toBe(true);

    const row0 = exec.fillableBuys[0];
    const row1 = exec.fillableBuys[1];
    expect(row0?.completesFullNeed).toBe(false);
    expect(row1?.completesFullNeed).toBe(true);
    expect(row0?.cumulativeInside).toBe(5);
    expect(row1?.cumulativeInside).toBe(17);
  });

  it('lists DOWN fillable book when focus is DOWN', () => {
    const exec = buildExecutionReality(assistantFrom(rawOffDisplay()), 'DOWN');
    expect(exec.displayFocusCents).toBe(22);
    expect(exec.focusSide).toBe('DOWN');
  });
});
