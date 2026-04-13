import { describe, expect, it } from 'vitest';
import { analyzeMarket, deriveDirectionalPressure, deriveSignal } from '../src/content/analytics';
import { buildBookTranslation, EXECUTABLE_EXPLAINER_LINE } from '../src/content/bookTranslationEngine';
import { parseMarketState } from '../src/content/parser';
import type { AssistantState, RawMarketSnapshot } from '../src/shared/types';

function rawMirroredBooks(): RawMarketSnapshot {
  return {
    capturedAt: Date.now(),
    pageUrl: 'https://app.bullpen.fi/markets/mock',
    marketTitle: 'Mock mirrored',
    timerText: '1m',
    sideLabels: [],
    visibleTexts: [],
    upPriceText: '55¢',
    downPriceText: '45¢',
    bestBidText: null,
    bestAskText: null,
    orderBookBidRows: [],
    orderBookAskRows: [],
    recentTradeRows: [],
    positionText: null,
    openOrderText: null,
    debugNotes: [],
    upOrderBookAskRows: [{ label: 'a', priceText: '54¢', sizeText: '226 shares' }],
    upOrderBookBidRows: [{ label: 'b', priceText: '53¢', sizeText: '20 shares' }],
    downOrderBookAskRows: [{ label: 'a', priceText: '47¢', sizeText: '20 shares' }],
    downOrderBookBidRows: [{ label: 'b', priceText: '46¢', sizeText: '226 shares' }],
    upBestBidText: '53¢',
    upBestAskText: '54¢',
    downBestBidText: '46¢',
    downBestAskText: '47¢',
  };
}

function rawHeadlineVsTouch(): RawMarketSnapshot {
  return {
    capturedAt: Date.now(),
    pageUrl: 'https://app.bullpen.fi/markets/mock',
    marketTitle: 'Mock headline vs touch',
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
    ],
    upOrderBookAskRows: [
      { label: 'a', priceText: '62¢', sizeText: '5 shares' },
      { label: 'a', priceText: '64¢', sizeText: '12 shares' },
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

describe('bookTranslationEngine', () => {
  it('surfaces display vs executable when headline diverges (78¢ vs 62¢ lift / 94¢ bid)', () => {
    const book = buildBookTranslation(assistantFrom(rawHeadlineVsTouch()));
    expect(book.executableExplainerLine).toBe(EXECUTABLE_EXPLAINER_LINE);
    expect(book.displayMechanicsLine.length).toBeGreaterThan(20);
    expect(book.up.displayPriceCents).toBe(78);
    expect(book.up.displayMinusBestAskCents).toBe(16);
    expect(book.up.bestBidMinusDisplayCents).toBe(16);
    expect(book.hasOffDisplayGap).toBe(true);
    expect(book.up.offDisplaySummary).toMatch(/16¢/);
    expect(book.interpretationBody).toMatch(/headline price is only a summary/i);
    expect(book.crossBookPathBullets.length).toBeGreaterThanOrEqual(3);
    expect(book.up.fullBook.entryLadder.length).toBeGreaterThanOrEqual(2);
    expect(book.up.fullBook.exitLadder.length).toBeGreaterThanOrEqual(2);
    expect(book.up.fullBook.entryLadder[0]?.cumulative).toBe(book.up.fullBook.entryLadder[0]?.shares);
    expect(book.up.fullBook.touchTwoWayShares).toBe(5);
    expect(book.up.fullBook.fullLadderTwoWayCap).toBe(17);
    expect(book.up.fullBook.counterpartyPlainEnglish.length).toBeGreaterThanOrEqual(3);
    expect(book.up.fullBook.counterpartyPlainEnglish.some((line) => line.includes('62¢'))).toBe(true);
    expect(book.up.fullBook.counterpartyPlainEnglish.some((line) => line.includes('94¢'))).toBe(true);
  });

  it('describes mirrored UP/DOWN books and concludes no clean two-way', () => {
    const book = buildBookTranslation(assistantFrom(rawMirroredBooks()));
    expect(book.ready).toBe(true);
    expect(book.up.displayPriceCents).toBe(55);
    expect(book.up.buyNowPriceCents).toBe(54);
    expect(book.up.buyNowShares).toBe(226);
    expect(book.up.sellNowShares).toBe(20);
    expect(book.up.entryQuality).toBe('strong');
    expect(book.up.exitQuality).toBe('weak');

    expect(book.down.buyNowShares).toBe(20);
    expect(book.down.sellNowShares).toBe(226);
    expect(book.down.entryQuality).toBe('weak');
    expect(book.down.exitQuality).toBe('strong');

    expect(book.betterEntrySide).toBe('UP');
    expect(book.betterExitSide).toBe('DOWN');
    expect(book.interpretationTitle.toLowerCase()).toContain('two-way');
    expect(book.up.fullBook.entryLadder.length).toBeGreaterThan(0);
    expect(book.crossBookPathBullets.length).toBeGreaterThanOrEqual(2);
  });
});
