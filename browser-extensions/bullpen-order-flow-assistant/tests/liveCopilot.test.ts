import { describe, expect, it } from 'vitest';
import { analyzeMarket, deriveDirectionalPressure, deriveSignal } from '../src/content/analytics';
import { buildLiveCopilot } from '../src/content/liveCopilot';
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
    ],
    upOrderBookAskRows: [
      { label: 'Up ask 69¢ 50 shares', priceText: '69¢', sizeText: '50 shares' },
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

describe('live copilot', () => {
  it('returns zones and push fields', () => {
    const live = buildLiveCopilot(assistantFrom(rawBase()));
    expect(live.headline.length).toBeGreaterThan(2);
    expect(live.entryZoneUp).toMatch(/¢/);
    expect(live.exitZoneUp).toMatch(/¢/);
    expect(['UP', 'DOWN', 'NEUTRAL']).toContain(live.push15s);
  });
});
