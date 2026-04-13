import type { AssistantState } from '../shared/types';
import { formatCents } from '../utils/format';
import { buildBookTranslation } from './bookTranslationEngine';
import { formatBothSidesRelay, formatOutcomeBookRelay } from './bookRelayText';

export interface CopilotAnswer {
  title: string;
  body: string;
}

function parseRequestedShares(question: string): number | null {
  const match = question.match(/(\d+(?:\.\d+)?)\s*(?:shares?|sh)\b/i);
  return match ? Number.parseFloat(match[1]) : null;
}

function topOutcomeAskLine(state: AssistantState, side: 'UP' | 'DOWN'): string {
  const book = side === 'UP' ? state.market.outcomeBooks.UP : state.market.outcomeBooks.DOWN;
  const quote = side === 'UP' ? state.market.outcomeQuotes.UP : state.market.outcomeQuotes.DOWN;
  const level = book.asks[0];
  if (level) return `${formatCents(level.priceCents)} for ${level.size ?? 'n/a'} shares (top ask)`;
  if (quote.bestAskCents !== null) return `${formatCents(quote.bestAskCents)} (best ask; ladder may be partial)`;
  return 'no visible ask';
}

function topOutcomeBidLine(state: AssistantState, side: 'UP' | 'DOWN'): string {
  const book = side === 'UP' ? state.market.outcomeBooks.UP : state.market.outcomeBooks.DOWN;
  const quote = side === 'UP' ? state.market.outcomeQuotes.UP : state.market.outcomeQuotes.DOWN;
  const level = book.bids[0];
  if (level) return `${formatCents(level.priceCents)} for ${level.size ?? 'n/a'} shares (top bid)`;
  if (quote.bestBidCents !== null) return `${formatCents(quote.bestBidCents)} (best bid; ladder may be partial)`;
  return 'no visible bid';
}

function buySharesHereAnswer(state: AssistantState): CopilotAnswer {
  const t = buildBookTranslation(state);
  const body = ['VISIBLE DATA → INTERPRETATION', '', formatBothSidesRelay(t.up, t.down)].join('\n');

  return {
    title: 'Buy levels (full visible book)',
    body,
  };
}

function sellSharesHereAnswer(state: AssistantState): CopilotAnswer {
  const t = buildBookTranslation(state);
  const body = ['VISIBLE DATA → INTERPRETATION', '', formatBothSidesRelay(t.up, t.down)].join('\n');

  return {
    title: 'Sell levels (full visible book)',
    body,
  };
}

function satisfiabilityAnswer(state: AssistantState, question: string): CopilotAnswer {
  const requestedShares = parseRequestedShares(question);
  const t = buildBookTranslation(state);
  const upFb = t.up.fullBook;
  const downFb = t.down.fullBook;

  const upTouch = upFb.touchTwoWayShares;
  const downTouch = downFb.touchTwoWayShares;
  const upCap = upFb.fullLadderTwoWayCap;
  const downCap = downFb.fullLadderTwoWayCap;

  const lines: string[] = [
    'From the visible ladders in this snapshot:',
    `UP: min(top ask size, top bid size) at touch = ${upTouch} shares; min(cumulative buyable, cumulative sellable) = ${upCap} shares.`,
    `DOWN: min(top ask size, top bid size) at touch = ${downTouch} shares; min(cumulative buyable, cumulative sellable) = ${downCap} shares.`,
  ];

  if (requestedShares !== null) {
    const upOk = upCap >= requestedShares;
    const downOk = downCap >= requestedShares;
    lines.push(
      `For ${requestedShares} sh round-trip on what is visible: UP ${upOk ? 'has' : 'does not have'} enough depth on both sides; DOWN ${downOk ? 'has' : 'does not have'} enough.`,
    );
  }

  lines.push('', 'Top of book (touch):', `UP ask ${topOutcomeAskLine(state, 'UP')}; UP bid ${topOutcomeBidLine(state, 'UP')}.`, `DOWN ask ${topOutcomeAskLine(state, 'DOWN')}; DOWN bid ${topOutcomeBidLine(state, 'DOWN')}.`);

  return {
    title: requestedShares !== null ? `Size check (~${requestedShares} sh)` : 'Fill depth (visible book)',
    body: lines.join('\n'),
  };
}

function defaultBookRelayAnswer(state: AssistantState): CopilotAnswer {
  const t = buildBookTranslation(state);
  return {
    title: 'Live book relay',
    body: [
      'Resting prices and sizes from the current snapshot only.',
      '',
      formatBothSidesRelay(t.up, t.down),
      '',
      t.interpretationBody,
    ].join('\n'),
  };
}

export const quickQuestions = [
  'Show full UP book relay',
  'Show full DOWN book relay',
  'Buy shares here?',
  'Sell shares here?',
  'Is exit liquidity there for my size?',
];

export function answerQuestion(state: AssistantState, question: string): CopilotAnswer {
  const normalized = question.toLowerCase();

  if (/^show full up book relay/i.test(question.trim())) {
    const t = buildBookTranslation(state);
    return { title: 'UP — visible book', body: formatOutcomeBookRelay(t.up) };
  }
  if (/^show full down book relay/i.test(question.trim())) {
    const t = buildBookTranslation(state);
    return { title: 'DOWN — visible book', body: formatOutcomeBookRelay(t.down) };
  }

  if (/(fill|satisf|can this order|will this fill)/i.test(normalized)) {
    return satisfiabilityAnswer(state, question);
  }

  if (
    /(buy\s+shares?\s+here|buy\s+here|where\s+(?:do\s+i\s+|should\s+i\s+)?buy|should\s+i\s+buy\s+(?:shares?\s+)?here|ok(?:ay)?\s+buy\s+shares?\s+here)/i.test(
      normalized,
    )
  ) {
    return buySharesHereAnswer(state);
  }

  if (
    /(sell\s+shares?\s+here|sell\s+here|where\s+(?:do\s+i\s+|should\s+i\s+)?sell|should\s+i\s+sell\s+(?:shares?\s+)?here|ok(?:ay)?\s+sell\s+shares?\s+here)/i.test(
      normalized,
    )
  ) {
    return sellSharesHereAnswer(state);
  }

  if (/(sell|exit|take profit|get out)/i.test(normalized)) {
    const t = buildBookTranslation(state);
    return {
      title: 'Exit — visible bids',
      body: [
        formatOutcomeBookRelay(t.up),
        '',
        '---',
        '',
        formatOutcomeBookRelay(t.down),
      ].join('\n'),
    };
  }

  if (/(stuck|trapped|bag|recover)/i.test(normalized)) {
    const t = buildBookTranslation(state);
    const body = [formatBothSidesRelay(t.up, t.down), '', t.interpretationBody].join('\n');
    return { title: 'Stuck read (visible book)', body };
  }

  if (/(chop|choppy|flat|noise)/i.test(normalized)) {
    return defaultBookRelayAnswer(state);
  }

  if (/(buy|enter|long|good entry)/i.test(normalized)) {
    return buySharesHereAnswer(state);
  }

  if (/(buyer|fomo|seller|panic)/i.test(normalized)) {
    return defaultBookRelayAnswer(state);
  }

  return defaultBookRelayAnswer(state);
}
