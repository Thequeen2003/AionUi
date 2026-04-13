import { describe, expect, it } from 'vitest';
import { analyzeMarket, deriveDirectionalPressure, deriveSignal } from '../src/content/analytics';
import type { MarketState, RawMarketSnapshot } from '../src/shared/types';
import { parseMarketState } from '../src/content/parser';

function createRawSnapshot(overrides: Partial<RawMarketSnapshot> = {}): RawMarketSnapshot {
  return {
    capturedAt: Date.now(),
    pageUrl: 'https://app.bullpen.fi/markets/mock',
    marketTitle: 'Bitcoin Up or Down - Mock',
    timerText: '2m 10s remaining',
    sideLabels: ['UP 52¢', 'DOWN 48¢'],
    visibleTexts: ['Bitcoin Up or Down - Mock', 'UP 52¢', 'DOWN 48¢', 'Best Bid 51¢', 'Best Ask 53¢'],
    upPriceText: '52¢',
    downPriceText: '48¢',
    bestBidText: '51¢',
    bestAskText: '53¢',
    orderBookBidRows: [
      { label: 'Bid 51¢ 600 shares', priceText: '51¢', sizeText: '600 shares' },
      { label: 'Bid 50¢ 500 shares', priceText: '50¢', sizeText: '500 shares' }
    ],
    orderBookAskRows: [
      { label: 'Ask 52¢ 120 shares', priceText: '52¢', sizeText: '120 shares' },
      { label: 'Ask 53¢ 150 shares', priceText: '53¢', sizeText: '150 shares' }
    ],
    recentTradeRows: [],
    positionText: null,
    openOrderText: null,
    debugNotes: [],
    ...overrides,
  };
}

function marketState(raw: RawMarketSnapshot): MarketState {
  return parseMarketState(raw);
}

describe('order flow analytics', () => {
  it('flags chop when spread and movement are both small', () => {
    const first = marketState(createRawSnapshot({
      upPriceText: '51¢',
      downPriceText: '49¢',
      bestBidText: '50¢',
      bestAskText: '51¢',
      orderBookAskRows: [
        { label: 'Ask 51¢ 120 shares', priceText: '51¢', sizeText: '120 shares' },
        { label: 'Ask 52¢ 150 shares', priceText: '52¢', sizeText: '150 shares' }
      ],
    }));
    const second = marketState(createRawSnapshot({
      upPriceText: '51¢',
      downPriceText: '49¢',
      bestBidText: '50¢',
      bestAskText: '51¢',
      orderBookAskRows: [
        { label: 'Ask 51¢ 120 shares', priceText: '51¢', sizeText: '120 shares' },
        { label: 'Ask 52¢ 150 shares', priceText: '52¢', sizeText: '150 shares' }
      ],
      capturedAt: Date.now() + 500,
    }));
    const analytics = analyzeMarket([first, second]);
    const signal = deriveSignal(second, analytics);

    expect(analytics.priceAction.chop).toBe(true);
    expect(signal.kind).toBe('HIGH_CHOP_STAY_OUT');
  });

  it('flags weak seller watch when asks soften but exit liquidity exists', () => {
    const first = marketState(createRawSnapshot());
    const second = marketState(createRawSnapshot({
      capturedAt: Date.now() + 500,
      upPriceText: '47¢',
      downPriceText: '53¢',
      bestBidText: '51¢',
      bestAskText: '52¢',
      orderBookBidRows: [
        { label: 'Bid 51¢ 800 shares', priceText: '51¢', sizeText: '800 shares' },
        { label: 'Bid 50¢ 700 shares', priceText: '50¢', sizeText: '700 shares' }
      ],
    }));
    const analytics = analyzeMarket([first, second]);
    const signal = deriveSignal(second, analytics);

    expect(analytics.fillOpportunity.weakSellerOpportunity).toBe(true);
    expect(signal.kind).toBe('WATCH_FOR_PANIC_SELLER');
  });

  it('flags position recovery when current visible bid reaches the average fill', () => {
    const single = marketState(createRawSnapshot({
      positionText: 'Position Up 30 shares avg 49¢',
      bestBidText: '50¢',
      bestAskText: '52¢',
    }));
    const analytics = analyzeMarket([single]);
    const signal = deriveSignal(single, analytics);

    expect(analytics.positionRecoveryWindow).toBe(true);
    expect(signal.kind).toBe('EXIT_WINDOW_PRESENT');
  });

  it('preserves separate up and down books when provided by the bridge snapshot', () => {
    const parsed = marketState(createRawSnapshot({
      upOrderBookBidRows: [
        { label: 'Up bid 51¢ 700 shares', priceText: '51¢', sizeText: '700 shares' },
      ],
      upOrderBookAskRows: [
        { label: 'Up ask 52¢ 150 shares', priceText: '52¢', sizeText: '150 shares' },
      ],
      downOrderBookBidRows: [
        { label: 'Down bid 47¢ 620 shares', priceText: '47¢', sizeText: '620 shares' },
      ],
      downOrderBookAskRows: [
        { label: 'Down ask 48¢ 220 shares', priceText: '48¢', sizeText: '220 shares' },
      ],
      downBestBidText: '47¢',
      downBestAskText: '48¢',
      upBestBidText: '51¢',
      upBestAskText: '52¢',
    }));

    expect(parsed.outcomeBooks.UP.bestBid?.priceCents).toBe(51);
    expect(parsed.outcomeBooks.DOWN.bestBid?.priceCents).toBe(47);
    expect(parsed.outcomeBooks.UP.fillableBuyShares).toBe(150);
    expect(parsed.outcomeBooks.DOWN.fillableSellShares).toBe(620);
  });

  it('parses bridge trade rows into recent fills with outcome and second-level timestamps', () => {
    const parsed = marketState(createRawSnapshot({
      recentTradeRows: [
        {
          label: '2026-04-13T12:36:29+00:00 · Buy · Yes',
          outcomeText: 'Yes',
          priceText: '71¢',
          sideText: 'Buy',
          sizeText: '1.379048 shares',
          timestampText: '2026-04-13T12:36:29+00:00',
          usdValueText: '$0.979124',
        },
      ],
    }));

    expect(parsed.recentFills).toHaveLength(1);
    expect(parsed.recentFills[0]?.side).toBe('buy');
    expect(parsed.recentFills[0]?.outcome).toBe('Yes');
    expect(parsed.recentFills[0]?.timestampLabel).toBe('12:36:29');
    expect(parsed.recentFills[0]?.timestampMs).not.toBeNull();
    expect(parsed.recentFills[0]?.usdValue).toBeCloseTo(0.979124);
  });

  it('leans share pressure toward buying when recent prints are mostly buys', () => {
    const t0 = Date.now();
    const first = marketState(createRawSnapshot({
      capturedAt: t0,
      recentTradeRows: [],
    }));
    const second = marketState(createRawSnapshot({
      capturedAt: t0 + 1500,
      recentTradeRows: [
        {
          label: '2026-04-13T12:36:29+00:00 · Buy · Yes',
          outcomeText: 'Yes',
          priceText: '71¢',
          sideText: 'Buy',
          sizeText: '15 shares',
          timestampText: '2026-04-13T12:36:29+00:00',
          usdValueText: '$10.65',
        },
        {
          label: '2026-04-13T12:36:28+00:00 · Buy · Yes',
          outcomeText: 'Yes',
          priceText: '70¢',
          sideText: 'Buy',
          sizeText: '11 shares',
          timestampText: '2026-04-13T12:36:28+00:00',
          usdValueText: '$7.70',
        },
      ],
    }));

    const pressure = deriveDirectionalPressure([first, second]);

    expect(pressure.sharePressure).toBe('BUYING');
    expect(pressure.reason).toContain('Shares:');
  });

  it('directional pressure leans UP when UP price rises and UP bids stack vs asks', () => {
    const t0 = Date.now();
    const first = marketState(
      createRawSnapshot({
        capturedAt: t0,
        upPriceText: '48¢',
        downPriceText: '52¢',
        upOrderBookBidRows: [
          { label: 'Up bid 51¢ 400 shares', priceText: '51¢', sizeText: '400 shares' },
          { label: 'Up bid 50¢ 50 shares', priceText: '50¢', sizeText: '50 shares' },
        ],
        upOrderBookAskRows: [
          { label: 'Up ask 52¢ 80 shares', priceText: '52¢', sizeText: '80 shares' },
        ],
        downOrderBookBidRows: [
          { label: 'Down bid 47¢ 200 shares', priceText: '47¢', sizeText: '200 shares' },
        ],
        downOrderBookAskRows: [
          { label: 'Down ask 48¢ 200 shares', priceText: '48¢', sizeText: '200 shares' },
        ],
        upBestBidText: '51¢',
        upBestAskText: '52¢',
        downBestBidText: '47¢',
        downBestAskText: '48¢',
      }),
    );
    const second = marketState(
      createRawSnapshot({
        capturedAt: t0 + 2000,
        upPriceText: '58¢',
        downPriceText: '42¢',
        upOrderBookBidRows: [
          { label: 'Up bid 51¢ 900 shares', priceText: '51¢', sizeText: '900 shares' },
          { label: 'Up bid 50¢ 200 shares', priceText: '50¢', sizeText: '200 shares' },
        ],
        upOrderBookAskRows: [
          { label: 'Up ask 52¢ 80 shares', priceText: '52¢', sizeText: '80 shares' },
        ],
        downOrderBookBidRows: [
          { label: 'Down bid 47¢ 200 shares', priceText: '47¢', sizeText: '200 shares' },
        ],
        downOrderBookAskRows: [
          { label: 'Down ask 48¢ 200 shares', priceText: '48¢', sizeText: '200 shares' },
        ],
        upBestBidText: '51¢',
        upBestAskText: '52¢',
        downBestBidText: '47¢',
        downBestAskText: '48¢',
      }),
    );
    const pressure = deriveDirectionalPressure([first, second]);
    expect(pressure.marketPressure).toBe('UP');
    expect(pressure.reason.length).toBeGreaterThan(12);
  });
});
