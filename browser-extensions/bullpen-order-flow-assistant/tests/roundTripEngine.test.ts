import { describe, expect, it } from 'vitest';
import { analyzeMarket, deriveDirectionalPressure, deriveSignal } from '../src/content/analytics';
import { fillBuyLimit, fillSellAtMinBid, runRoundTripEngine } from '../src/content/roundTripEngine';
import { parseMarketState } from '../src/content/parser';
import type { AssistantState, RawMarketSnapshot } from '../src/shared/types';

function rawBase(overrides: Partial<RawMarketSnapshot> = {}): RawMarketSnapshot {
  return {
    capturedAt: Date.now(),
    pageUrl: 'https://app.bullpen.fi/markets/mock',
    marketTitle: 'Bitcoin Up or Down - Mock',
    timerText: '2m 10s remaining',
    sideLabels: ['UP 52¢', 'DOWN 48¢'],
    visibleTexts: [],
    upPriceText: '52¢',
    downPriceText: '48¢',
    bestBidText: '51¢',
    bestAskText: '52¢',
    orderBookBidRows: [],
    orderBookAskRows: [],
    recentTradeRows: [],
    positionText: null,
    openOrderText: null,
    debugNotes: [],
    upOrderBookBidRows: [
      { label: 'Up bid 71¢ 500 shares', priceText: '71¢', sizeText: '500 shares' },
      { label: 'Up bid 70¢ 200 shares', priceText: '70¢', sizeText: '200 shares' },
    ],
    upOrderBookAskRows: [
      { label: 'Up ask 69¢ 50 shares', priceText: '69¢', sizeText: '50 shares' },
      { label: 'Up ask 70¢ 100 shares', priceText: '70¢', sizeText: '100 shares' },
    ],
    upBestBidText: '71¢',
    upBestAskText: '69¢',
    downBestBidText: '47¢',
    downBestAskText: '48¢',
    ...overrides,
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

describe('round-trip engine', () => {
  it('fillBuyLimit fills when asks are at or below limit', () => {
    const asks = [
      { priceCents: 69, size: 50, side: 'ask' as const },
      { priceCents: 70, size: 100, side: 'ask' as const },
    ];
    const r = fillBuyLimit(asks, 70, 120);
    expect(r.tri).toBe('yes');
    expect(r.filled).toBe(120);
  });

  it('fillSellAtMinBid requires bids at or above target', () => {
    const bids = [
      { priceCents: 72, size: 10, side: 'bid' as const },
      { priceCents: 71, size: 500, side: 'bid' as const },
    ];
    const r = fillSellAtMinBid(bids, 72, 7);
    expect(r.tri).toBe('yes');
  });

  it('scores full round-trip when book supports entry and target exit', () => {
    const state = assistantFrom(rawBase());
    const r = runRoundTripEngine(
      state.market,
      { side: 'UP', entryCents: 70, shares: 7, targetCents: 72, stopCents: null },
      state,
    );
    expect(r.canBuyNow).not.toBe('no');
    expect(r.decisionKey).not.toBe('WAIT_INPUT');
    expect(r.decisionLine).toMatch(/¢/);
    expect(r.decisionLine).toMatch(/—/);
  });
});
