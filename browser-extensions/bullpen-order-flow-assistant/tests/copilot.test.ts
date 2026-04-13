import { describe, expect, it } from 'vitest';
import { analyzeMarket, deriveDirectionalPressure, deriveSignal } from '../src/content/analytics';
import { answerQuestion } from '../src/content/copilot';
import { parseMarketState } from '../src/content/parser';
import type { AssistantState, RawMarketSnapshot } from '../src/shared/types';

function createRawSnapshot(overrides: Partial<RawMarketSnapshot> = {}): RawMarketSnapshot {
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
    orderBookBidRows: [
      { label: 'Bid 51¢ 700 shares', priceText: '51¢', sizeText: '700 shares' },
      { label: 'Bid 50¢ 500 shares', priceText: '50¢', sizeText: '500 shares' },
    ],
    orderBookAskRows: [
      { label: 'Ask 52¢ 150 shares', priceText: '52¢', sizeText: '150 shares' },
      { label: 'Ask 53¢ 100 shares', priceText: '53¢', sizeText: '100 shares' },
    ],
    recentTradeRows: [],
    positionText: null,
    openOrderText: null,
    debugNotes: [],
    ...overrides,
  };
}

function createAssistantState(raw: RawMarketSnapshot): AssistantState {
  const history = [parseMarketState(raw)];
  const market = history[0];
  const analytics = analyzeMarket(history);
  const signal = deriveSignal(market, analytics);
  return {
    analytics,
    directionalPressure: {
      ...deriveDirectionalPressure(history),
      secondsUntilRefresh: null,
    },
    debugMode: false,
    events: [],
    lastUpdatedAt: market.capturedAt,
    market,
    mockMode: false,
    recentUpPrices: [market.upPriceCents ?? 0],
    signal,
  };
}

describe('copilot answers', () => {
  it('answers fill questions with satisfiability language', () => {
    const state = createAssistantState(createRawSnapshot());
    const answer = answerQuestion(state, 'can this order fill 100 shares?');

    expect(answer.title).toMatch(/Fill depth|Size check/i);
    expect(answer.body).toMatch(/visible ladders|UP two-way/i);
  });

  it('answers stuck questions using position warning logic', () => {
    const state = createAssistantState(
      createRawSnapshot({
        positionText: 'Position Up 20 shares avg 60¢',
        bestBidText: '50¢',
      }),
    );
    const answer = answerQuestion(state, 'am i stuck here?');

    expect(answer.title).toMatch(/Stuck/i);
  });

  it('answers buy shares here with UP and DOWN ask levels', () => {
    const state = createAssistantState(createRawSnapshot());
    const answer = answerQuestion(state, 'okay buy shares here');

    expect(answer.title).toContain('Buy');
    expect(answer.body).toMatch(/UP/i);
    expect(answer.body).toMatch(/DOWN/i);
    expect(answer.body).toMatch(/ask/i);
  });

  it('answers sell shares here with UP and DOWN bid levels', () => {
    const state = createAssistantState(createRawSnapshot());
    const answer = answerQuestion(state, 'sell shares here');

    expect(answer.title).toContain('Sell');
    expect(answer.body).toMatch(/UP/i);
    expect(answer.body).toMatch(/DOWN/i);
    expect(answer.body).toMatch(/bid/i);
  });
});
