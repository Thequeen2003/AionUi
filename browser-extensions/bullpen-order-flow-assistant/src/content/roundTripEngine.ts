import type {
  AssistantState,
  FillTriState,
  MarketState,
  PriceLevel,
  RoundTripDecisionKey,
  RoundTripTradeResult,
  RoundTripViability,
  TradeCheckInputs,
  TradeCheckSide,
  TrapRiskLevel,
} from '../shared/types';

function triFromFilled(filled: number, need: number): FillTriState {
  if (need <= 0) return 'no';
  if (filled >= need) return 'yes';
  if (filled > 0) return 'partial';
  return 'no';
}

function sortAsksAsc(levels: PriceLevel[]): PriceLevel[] {
  return [...levels]
    .filter((level) => (level.size ?? 0) > 0)
    .sort((a, b) => a.priceCents - b.priceCents);
}

function sortBidsDesc(levels: PriceLevel[]): PriceLevel[] {
  return [...levels]
    .filter((level) => (level.size ?? 0) > 0)
    .sort((a, b) => b.priceCents - a.priceCents);
}

/** Buy up to `need` shares by taking asks priced at or below `maxPriceCents`. */
export function fillBuyLimit(asks: PriceLevel[], maxPriceCents: number, need: number): { filled: number; tri: FillTriState } {
  if (need <= 0) return { filled: 0, tri: 'no' };
  let acc = 0;
  for (const level of sortAsksAsc(asks)) {
    if (level.priceCents > maxPriceCents) break;
    acc += level.size ?? 0;
    if (acc >= need) return { filled: need, tri: 'yes' };
  }
  return { filled: Math.min(acc, need), tri: triFromFilled(acc, need) };
}

/** Sell up to `need` shares by walking bids from best downward. */
export function fillMarketSell(bids: PriceLevel[], need: number): { filled: number; tri: FillTriState } {
  if (need <= 0) return { filled: 0, tri: 'no' };
  let acc = 0;
  for (const level of sortBidsDesc(bids)) {
    acc += level.size ?? 0;
    if (acc >= need) return { filled: need, tri: 'yes' };
  }
  return { filled: Math.min(acc, need), tri: triFromFilled(acc, need) };
}

/** Sell at bids at or above `minPriceCents` until `need` shares (profitable exit ladder). */
export function fillSellAtMinBid(bids: PriceLevel[], minPriceCents: number, need: number): { filled: number; tri: FillTriState } {
  if (need <= 0) return { filled: 0, tri: 'no' };
  let acc = 0;
  for (const level of sortBidsDesc(bids)) {
    if (level.priceCents < minPriceCents) break;
    acc += level.size ?? 0;
    if (acc >= need) return { filled: need, tri: 'yes' };
  }
  return { filled: Math.min(acc, need), tri: triFromFilled(acc, need) };
}

export function sumBidsAtOrAbove(bids: PriceLevel[], minPriceCents: number): number {
  return sortBidsDesc(bids)
    .filter((level) => level.priceCents >= minPriceCents)
    .reduce((sum, level) => sum + (level.size ?? 0), 0);
}

export function sumBidsBelow(bids: PriceLevel[], belowPriceCents: number): number {
  return sortBidsDesc(bids)
    .filter((level) => level.priceCents < belowPriceCents)
    .reduce((sum, level) => sum + (level.size ?? 0), 0);
}

function outcomeBook(market: MarketState, side: TradeCheckSide) {
  return side === 'UP' ? market.outcomeBooks.UP : market.outcomeBooks.DOWN;
}

function bestAskCents(market: MarketState, side: TradeCheckSide): number | null {
  const q = side === 'UP' ? market.outcomeQuotes.UP : market.outcomeQuotes.DOWN;
  if (q.bestAskCents !== null) return q.bestAskCents;
  const a = outcomeBook(market, side).asks[0];
  return a ? a.priceCents : null;
}

function bestBidCents(market: MarketState, side: TradeCheckSide): number | null {
  const q = side === 'UP' ? market.outcomeQuotes.UP : market.outcomeQuotes.DOWN;
  if (q.bestBidCents !== null) return q.bestBidCents;
  const b = outcomeBook(market, side).bids[0];
  return b ? b.priceCents : null;
}

function profitableBidsAboveEntry(bids: PriceLevel[], entryCents: number, limit = 6): Array<{ priceCents: number; size: number | null }> {
  return sortBidsDesc(bids)
    .filter((level) => level.priceCents >= entryCents)
    .slice(0, limit)
    .map((level) => ({ priceCents: level.priceCents, size: level.size }));
}

function deriveTrapRisk(input: {
  buyTri: FillTriState;
  sellTargetTri: FillTriState;
  sellBreakevenTri: FillTriState;
  targetAboveEntry: boolean;
  chop: boolean;
  liquidityThin: boolean;
  aggressiveBuyer: boolean;
}): TrapRiskLevel {
  const { buyTri, sellTargetTri, sellBreakevenTri, targetAboveEntry, chop, liquidityThin, aggressiveBuyer } = input;
  if (!targetAboveEntry) return 'medium';
  if (buyTri === 'yes' && sellTargetTri === 'no' && sellBreakevenTri !== 'yes') return 'high';
  if (buyTri === 'yes' && sellTargetTri === 'partial' && liquidityThin) return 'high';
  if (buyTri === 'yes' && sellTargetTri === 'no' && chop) return 'high';
  if (buyTri === 'partial' && sellTargetTri === 'no') return 'high';
  if (sellTargetTri === 'yes' && aggressiveBuyer) return 'low';
  if (sellTargetTri === 'yes') return 'low';
  if (sellTargetTri === 'partial') return 'medium';
  return 'medium';
}

function deriveViability(input: {
  buyTri: FillTriState;
  sellTargetTri: FillTriState;
  targetAboveEntry: boolean;
  sharesAtTarget: number;
  need: number;
}): RoundTripViability {
  const { buyTri, sellTargetTri, targetAboveEntry, sharesAtTarget, need } = input;
  if (!targetAboveEntry) return 'bad';
  if (buyTri === 'yes' && sellTargetTri === 'yes' && targetAboveEntry) return 'strong';
  if (buyTri === 'yes' && sellTargetTri === 'partial' && sharesAtTarget >= need * 0.55) return 'good';
  if (buyTri === 'partial' && sellTargetTri === 'yes') return 'good';
  if (buyTri === 'yes' && sellTargetTri === 'partial') return 'weak';
  if (buyTri === 'partial' && sellTargetTri === 'partial') return 'weak';
  if (buyTri === 'no' || sellTargetTri === 'no') return 'bad';
  return 'weak';
}

function pickDecision(input: {
  positionExit: boolean;
  holdWeak: boolean;
  trap: TrapRiskLevel;
  viab: RoundTripViability;
  buyTri: FillTriState;
  sellTargetTri: FillTriState;
  targetAboveEntry: boolean;
  need: number;
  sharesAtTarget: number;
}): { key: RoundTripDecisionKey; label: string; tone: RoundTripTradeResult['decisionTone']; confidence: 'low' | 'medium' | 'high' } {
  if (input.positionExit) {
    return { key: 'EXIT_NOW', label: 'EXIT NOW', tone: 'red', confidence: 'high' };
  }
  if (input.holdWeak) {
    return { key: 'HOLD_EXIT_WEAK', label: 'HOLD, BUT EXIT LIQUIDITY WEAK', tone: 'yellow', confidence: 'medium' };
  }
  if (!input.targetAboveEntry) {
    return { key: 'DO_NOT_ENTER', label: 'DO NOT ENTER', tone: 'red', confidence: 'high' };
  }
  if (input.trap === 'high' && input.buyTri === 'yes' && input.sellTargetTri !== 'yes') {
    return { key: 'HIGH_TRAP', label: 'HIGH TRAP RISK', tone: 'red', confidence: 'high' };
  }
  if (input.viab === 'strong') {
    return { key: 'FULL_ROUND_TRIP', label: 'FULL ROUND-TRIP AVAILABLE', tone: 'green', confidence: 'high' };
  }
  if (input.viab === 'good') {
    return { key: 'GOOD_FLIP_SETUP', label: 'GOOD FLIP SETUP', tone: 'green', confidence: 'medium' };
  }
  if (input.buyTri === 'partial' || input.sellTargetTri === 'partial') {
    return { key: 'ENTER_SMALL_ONLY', label: 'ENTER SMALL ONLY', tone: 'yellow', confidence: 'medium' };
  }
  if (input.viab === 'bad') {
    return { key: 'DO_NOT_ENTER', label: 'DO NOT ENTER', tone: 'red', confidence: 'high' };
  }
  return { key: 'DO_NOT_ENTER', label: 'DO NOT ENTER', tone: 'red', confidence: 'medium' };
}

/** Single decisive line: headline — concrete numbers and book facts (no vague “zones”). */
function buildDecisionLine(input: {
  side: TradeCheckSide;
  entry: number;
  need: number;
  target: number;
  buyTri: FillTriState;
  sellTargetTri: FillTriState;
  key: RoundTripDecisionKey;
  buyFilled: number;
  exitableAtTargetForSize: number;
  liquAtTarget: number;
  bestAsk: number | null;
}): string {
  const S = input.side === 'UP' ? 'UP' : 'DOWN';
  const { need, entry, target, key, buyTri, sellTargetTri, buyFilled, exitableAtTargetForSize, liquAtTarget, bestAsk } = input;

  if (key === 'WAIT_INPUT') return '';

  if (key === 'EXIT_NOW') {
    return `EXIT NOW — ${need} ${S} at ${entry}¢: bids won't support a clean exit at your size before liquidity fades.`;
  }
  if (key === 'HOLD_EXIT_WEAK') {
    return `HOLD, BUT EXIT LIQUIDITY WEAK — still ${S}; do not add size until bids at ${target}¢+ deepen.`;
  }
  if (key === 'DO_NOT_ENTER' && buyTri === 'no') {
    return `DO NOT ENTER — ${need} ${S} at ${entry}¢: not enough asks at/under ${entry}¢ to fill (best ask ~${bestAsk ?? 'n/a'}¢; only ~${Math.round(buyFilled)} sh liftable).`;
  }
  if (key === 'DO_NOT_ENTER' && buyTri !== 'no' && sellTargetTri === 'no') {
    return `DO NOT ENTER — ${need} ${S} at ${entry}¢ can fill, but there are not enough buyers at ${target}¢+ to exit profitably (only ~${Math.round(liquAtTarget)} sh visible at/above target).`;
  }
  if (key === 'DO_NOT_ENTER') {
    return `DO NOT ENTER — ${need} ${S} at ${entry}¢ vs ${target}¢ target: round-trip not supported on the visible book.`;
  }
  if (key === 'ENTER_SMALL_ONLY') {
    return `ENTER SMALL ONLY — ${need} ${S} at ${entry}¢ can fill, but only ${Math.round(exitableAtTargetForSize)} shares can exit at/above ${target}¢ right now (need ${need} for a full profit exit).`;
  }
  if (key === 'HIGH_TRAP') {
    return `HIGH TRAP RISK — ${need} ${S} at ${entry}¢ fills easier than dumping ${need} sh at ${target}¢+; buyers above target are too thin.`;
  }
  if (key === 'FULL_ROUND_TRIP') {
    return `FULL ROUND-TRIP AVAILABLE — ${need} ${S} at ${entry}¢ can fill, and ${need} shares can exit at ${target}¢+ with visible bid depth.`;
  }
  if (key === 'GOOD_FLIP_SETUP') {
    return `GOOD FLIP SETUP — ${need} ${S} at ${entry}¢: entry and ${target}¢+ exit look workable for your size on the book.`;
  }
  return `WAIT — ${need} ${S} at ${entry}¢: align entry with asks and target with bids before sizing.`;
}

function buildWhyBullets(state: AssistantState, result: RoundTripTradeResult): string[] {
  const bullets: string[] = [];
  const a = state.analytics;
  if (a.fillOpportunity.weakSellerOpportunity) bullets.push('Weak sellers — asks may be liftable for entry.');
  if (a.fillOpportunity.aggressiveBuyerOpportunity) bullets.push('Bids lifting — favor taking profit over adding size.');
  if (a.priceAction.chop) bullets.push('Chop / tight range — spread too tight for this full size.');
  if (a.fillOpportunity.liquidityThin) bullets.push('Thin book — full exit not visible at once.');
  if (result.canSellAtTarget === 'no' || result.canSellAtTarget === 'partial') {
    bullets.push('Buyers at/above your target are weak or partial for this size.');
  }
  if (result.canBuyNow === 'partial') bullets.push('Only partial size at your entry — scale down or raise limit.');
  if (a.spreadCents !== null && a.spreadCents <= 1 && result.inputs.shares >= 10) {
    bullets.push('Spread too tight vs your share count.');
  }
  return bullets.slice(0, 4);
}

function buildWaitInputResult(market: MarketState, inputs: TradeCheckInputs, state: AssistantState): RoundTripTradeResult {
  const book = outcomeBook(market, inputs.side);
  const bids = book.bids;
  const bestAsk = bestAskCents(market, inputs.side);
  const bestBid = bestBidCents(market, inputs.side);
  const ladder = sortBidsDesc(bids)
    .slice(0, 5)
    .map((level) => ({ priceCents: level.priceCents, size: level.size }));
  return {
    inputs,
    canBuyNow: 'no',
    canSellNow: 'no',
    canSellAtTarget: 'no',
    sharesAtTargetOrAbove: 0,
    sharesAtBreakevenOrAbove: 0,
    sharesBelowEntry: 0,
    trapRisk: 'low',
    roundTripViability: 'bad',
    decision: 'ENTER TRADE DETAILS',
    decisionLine:
      'TRADE CHECK — Enter side, entry ¢, shares, and target exit ¢. You get a round-trip verdict: in, out, profit exit, trap risk.',
    decisionKey: 'WAIT_INPUT',
    decisionTone: 'blue',
    confidence: 'low',
    explanation:
      'Enter side, entry (¢), shares, and target exit (¢). The engine scores full round-trip fillability: entry fill, exit fill, and exit above entry—not “can I buy?” alone.',
    exitableSharesAtTargetForSize: 0,
    filledBuyShares: 0,
    whyBullets: state.analytics.priceAction.chop
      ? ['Chop — spread tight vs size; lower size when you do enter.', 'Exitability first — fill Trade Check to see profit path.']
      : ['Exitability first — full round-trip, not entry alone.', 'Add entry, shares, target to score trap vs profit.'],
    profitableBidLevels: ladder,
    bestAsk,
    bestBid,
  };
}

export function parseTradeNumber(raw: string): number | null {
  const t = raw.trim();
  if (t === '') return null;
  const n = Number.parseFloat(t.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function runRoundTripEngine(
  market: MarketState,
  inputs: TradeCheckInputs,
  state: AssistantState,
): RoundTripTradeResult {
  const entry = inputs.entryCents;
  const target = inputs.targetCents;
  const need = Math.max(0, Math.floor(inputs.shares));

  if (need <= 0 || entry <= 0 || target <= 0) {
    return buildWaitInputResult(market, inputs, state);
  }

  const book = outcomeBook(market, inputs.side);
  const asks = book.asks;
  const bids = book.bids;

  const buy = fillBuyLimit(asks, entry, need);
  const sellNow = fillMarketSell(bids, need);
  const sellTarget = fillSellAtMinBid(bids, target, need);
  const sellBreakeven = fillSellAtMinBid(bids, entry, need);

  const sharesAtTargetOrAbove = sumBidsAtOrAbove(bids, target);
  const sharesAtBreakevenOrAbove = sumBidsAtOrAbove(bids, entry);
  const sharesBelowEntry = sumBidsBelow(bids, entry);

  const bestAsk = bestAskCents(market, inputs.side);
  const bestBid = bestBidCents(market, inputs.side);

  const targetAboveEntry = target > entry;

  const trap = deriveTrapRisk({
    buyTri: buy.tri,
    sellTargetTri: sellTarget.tri,
    sellBreakevenTri: sellBreakeven.tri,
    targetAboveEntry,
    chop: state.analytics.priceAction.chop,
    liquidityThin: state.analytics.fillOpportunity.liquidityThin,
    aggressiveBuyer: state.analytics.fillOpportunity.aggressiveBuyerOpportunity,
  });

  const viab = deriveViability({
    buyTri: buy.tri,
    sellTargetTri: sellTarget.tri,
    targetAboveEntry,
    sharesAtTarget: sharesAtTargetOrAbove,
    need,
  });

  const pos = market.position;
  const positionExit =
    pos.detected &&
    pos.side === inputs.side &&
    (state.analytics.positionMayBeStuck || (pos.shares !== null && sellNow.tri === 'partial'));

  const holdWeak =
    pos.detected &&
    pos.side === inputs.side &&
    !positionExit &&
    state.analytics.positionRecoveryWindow === false &&
    sellTarget.tri !== 'yes';

  const picked = pickDecision({
    positionExit,
    holdWeak,
    trap,
    viab,
    buyTri: buy.tri,
    sellTargetTri: sellTarget.tri,
    targetAboveEntry,
    need,
    sharesAtTarget: sharesAtTargetOrAbove,
  });

  const decisionLine = buildDecisionLine({
    side: inputs.side,
    entry,
    need,
    target,
    buyTri: buy.tri,
    sellTargetTri: sellTarget.tri,
    key: picked.key,
    buyFilled: buy.filled,
    exitableAtTargetForSize: sellTarget.filled,
    liquAtTarget: sharesAtTargetOrAbove,
    bestAsk,
  });

  const explanation = decisionLine;

  const profitableBidLevels = profitableBidsAboveEntry(bids, entry, 6);

  const base: RoundTripTradeResult = {
    inputs,
    canBuyNow: buy.tri,
    canSellNow: sellNow.tri,
    canSellAtTarget: sellTarget.tri,
    exitableSharesAtTargetForSize: sellTarget.filled,
    filledBuyShares: buy.filled,
    sharesAtTargetOrAbove,
    sharesAtBreakevenOrAbove,
    sharesBelowEntry,
    trapRisk: trap,
    roundTripViability: viab,
    decision: picked.label,
    decisionLine,
    decisionKey: picked.key,
    decisionTone: picked.tone,
    confidence: picked.confidence,
    explanation,
    whyBullets: [],
    profitableBidLevels,
    bestAsk,
    bestBid,
  };

  base.whyBullets = buildWhyBullets(state, base);

  return base;
}
