import type {
  AssistantState,
  ExecutionBookLevel,
  ExecutionMismatchBand,
  ExecutionOpportunityHeadline,
  ExecutionRealitySnapshot,
  ExecutionTradeSizeWalk,
  LiveRoundTripQuality,
  PriceLevel,
  TradeCheckSide,
  TrapRiskLevel,
} from '../shared/types';
import { buildLiveCopilot } from './liveCopilot';
import { fillSellAtMinBid } from './roundTripEngine';

const LEVEL_CAP = 12;

function sortAsks(levels: PriceLevel[]): PriceLevel[] {
  return [...levels]
    .filter((level) => (level.size ?? 0) > 0)
    .sort((a, b) => a.priceCents - b.priceCents);
}

function sortBids(levels: PriceLevel[]): PriceLevel[] {
  return [...levels]
    .filter((level) => (level.size ?? 0) > 0)
    .sort((a, b) => b.priceCents - a.priceCents);
}

function buildBuyLevels(asksAsc: PriceLevel[], need: number | null): ExecutionBookLevel[] {
  let cum = 0;
  const rows: ExecutionBookLevel[] = [];
  for (const level of asksAsc.slice(0, LEVEL_CAP)) {
    const sz = Math.max(0, level.size ?? 0);
    cum += sz;
    rows.push({
      priceCents: level.priceCents,
      sizeAtLevel: level.size,
      cumulativeInside: cum,
      completesFullNeed: need === null ? null : cum >= need,
    });
  }
  return rows;
}

function buildSellLevels(bidsDesc: PriceLevel[], need: number | null): ExecutionBookLevel[] {
  let cum = 0;
  const rows: ExecutionBookLevel[] = [];
  for (const level of bidsDesc.slice(0, LEVEL_CAP)) {
    const sz = Math.max(0, level.size ?? 0);
    cum += sz;
    rows.push({
      priceCents: level.priceCents,
      sizeAtLevel: level.size,
      cumulativeInside: cum,
      completesFullNeed: need === null ? null : cum >= need,
    });
  }
  return rows;
}

function firstAskPriceCompletingBuy(asksAsc: PriceLevel[], need: number): number | null {
  let acc = 0;
  for (const level of asksAsc) {
    acc += Math.max(0, level.size ?? 0);
    if (acc >= need) return level.priceCents;
  }
  return null;
}

/** Worst (lowest) bid price touched when selling `need` shares best-first. */
function worstBidHitForFullSell(bidsDesc: PriceLevel[], need: number): number | null {
  let acc = 0;
  let worst: number | null = null;
  for (const level of bidsDesc) {
    const s = Math.max(0, level.size ?? 0);
    if (s <= 0) continue;
    const room = need - acc;
    if (room <= 0) break;
    const take = Math.min(s, room);
    if (take > 0) {
      worst = level.priceCents;
      acc += take;
    }
    if (acc >= need) return worst;
  }
  return acc >= need ? worst : null;
}

function sumBidsAtOrAbove(bidsDesc: PriceLevel[], minCents: number): number {
  return bidsDesc.filter((level) => level.priceCents >= minCents).reduce((sum, level) => sum + Math.max(0, level.size ?? 0), 0);
}

function secondDistinctBidThreshold(bidsDesc: PriceLevel[]): number | null {
  const seen = new Set<number>();
  const distinct: number[] = [];
  for (const level of bidsDesc) {
    if (seen.has(level.priceCents)) continue;
    seen.add(level.priceCents);
    distinct.push(level.priceCents);
  }
  return distinct.length >= 2 ? distinct[1] : null;
}

function buildTradeWalk(asksAsc: PriceLevel[], bidsDesc: PriceLevel[], need: number): ExecutionTradeSizeWalk {
  const sharesAtBestAskOnly = Math.max(0, Math.floor(asksAsc[0]?.size ?? 0));
  const fullNeedAtBestAskOnly = sharesAtBestAskOnly >= need;
  const buyCompletesThroughPriceCents = firstAskPriceCompletingBuy(asksAsc, need);
  const canCompleteFullBuyWalk = buyCompletesThroughPriceCents !== null;
  const worstBidHitForFullSellCents = worstBidHitForFullSell(bidsDesc, need);
  const canCompleteFullSellWalk = worstBidHitForFullSellCents !== null;

  const tier2 = secondDistinctBidThreshold(bidsDesc);
  let sellAtOrAboveSecondTier: ExecutionTradeSizeWalk['sellAtOrAboveSecondTier'] = null;
  if (tier2 !== null) {
    const cumulativeShares = sumBidsAtOrAbove(bidsDesc, tier2);
    sellAtOrAboveSecondTier = {
      thresholdCents: tier2,
      cumulativeShares,
      satisfiesFullNeed: cumulativeShares >= need,
    };
  }

  return {
    needShares: need,
    sharesAtBestAskOnly,
    fullNeedAtBestAskOnly,
    buyCompletesThroughPriceCents,
    canCompleteFullBuyWalk,
    worstBidHitForFullSellCents,
    canCompleteFullSellWalk,
    sellAtOrAboveSecondTier,
  };
}

function mismatchBandFromGaps(
  buyGap: number | null,
  sellGap: number | null,
): ExecutionMismatchBand {
  const a = buyGap === null ? 0 : Math.abs(buyGap);
  const b = sellGap === null ? 0 : Math.abs(sellGap);
  const m = Math.max(a, b);
  if (m >= 16) return 'very_high';
  if (m >= 9) return 'high';
  if (m >= 4) return 'moderate';
  return 'low';
}

function headlineLabel(key: ExecutionOpportunityHeadline): string {
  switch (key) {
    case 'STRONG_OFF_DISPLAY':
      return 'STRONG OFF-DISPLAY OPPORTUNITY';
    case 'HIDDEN_EXIT_WINDOW':
      return 'HIDDEN EXIT WINDOW';
    case 'DISPLAY_MISLEADING':
      return 'DISPLAY MISLEADING';
    case 'ENTRY_FILLABLE_EXIT_WEAK':
      return 'ENTRY FILLABLE, EXIT WEAK';
    case 'ROUND_TRIP_AVAILABLE':
      return 'ROUND-TRIP AVAILABLE';
    case 'BOOK_THIN_CAUTION':
      return 'THIN BOOK — SIZE RISK';
    case 'WAITING_FOR_BOOK':
      return 'WAITING FOR BOOK';
    default:
      return 'DISPLAY ALIGNED';
  }
}

function deriveLiveRoundTrip(
  bids: PriceLevel[],
  asks: PriceLevel[],
  trapFromAnalytics: TrapRiskLevel,
): ExecutionRealitySnapshot['roundTrip'] {
  const sa = sortAsks(asks);
  const sb = sortBids(bids);
  const bestAsk = sa[0]?.priceCents ?? null;
  const bestBid = sb[0]?.priceCents ?? null;
  const entryShares = sa[0]?.size ?? null;
  const need = Math.max(1, Math.floor(entryShares ?? 1));

  if (bestAsk === null || bestBid === null) {
    return {
      entryCents: bestAsk,
      entryShares,
      bestResaleCents: bestBid,
      canResellAboveEntry: false,
      profitableSharesVisible: 0,
      quality: 'none',
      trapRisk: trapFromAnalytics,
    };
  }

  const canResellAboveEntry = bestBid > bestAsk;
  const minProfitableBid = bestAsk + 1;
  const { filled: profitableSharesVisible } = fillSellAtMinBid(bids, minProfitableBid, need);
  const spread = bestBid - bestAsk;

  let quality: LiveRoundTripQuality = 'none';
  if (canResellAboveEntry) {
    if (spread >= 18 && profitableSharesVisible >= need * 0.75) quality = 'strong';
    else if (spread >= 8 && profitableSharesVisible >= need * 0.45) quality = 'moderate';
    else quality = 'weak';
  }

  return {
    entryCents: bestAsk,
    entryShares,
    bestResaleCents: bestBid,
    canResellAboveEntry,
    profitableSharesVisible,
    quality,
    trapRisk: trapFromAnalytics,
  };
}

function pickOpportunityHeadline(input: {
  detectionReady: boolean;
  thin: boolean;
  chop: boolean;
  buyGap: number | null;
  sellGap: number | null;
  canResellAboveEntry: boolean;
  profitableShares: number;
  need: number;
  spread: number;
}): { key: ExecutionOpportunityHeadline; line: string; tone: ExecutionRealitySnapshot['opportunityTone'] } {
  const { detectionReady, thin, chop, buyGap, sellGap, canResellAboveEntry, profitableShares, need, spread } = input;

  if (!detectionReady) {
    return {
      key: 'WAITING_FOR_BOOK',
      line: 'Need a readable order book and display prices to score off-display gaps.',
      tone: 'blue',
    };
  }

  if (thin && chop) {
    return {
      key: 'BOOK_THIN_CAUTION',
      line: 'Book is thin and choppy — displayed prices may drift fast; size moves the tape.',
      tone: 'yellow',
    };
  }

  const buyOff = buyGap !== null && buyGap >= 6;
  const sellOff = sellGap !== null && sellGap >= 6;
  const exitWeak = !canResellAboveEntry || profitableShares < need * 0.35;

  if (buyOff && exitWeak) {
    return {
      key: 'ENTRY_FILLABLE_EXIT_WEAK',
      line: 'You can lift below the headline display, but bids do not yet support a clean profit exit at size.',
      tone: 'yellow',
    };
  }

  if (buyOff && canResellAboveEntry && profitableShares >= need * 0.5 && spread >= 10) {
    return {
      key: 'STRONG_OFF_DISPLAY',
      line: 'Headline price sits above liftable asks while bids print higher — classic off-display edge if size fits.',
      tone: 'green',
    };
  }

  if (sellOff && !buyOff) {
    return {
      key: 'HIDDEN_EXIT_WINDOW',
      line: 'Resting bids are above what the headline suggests — exit liquidity may be better than the display implies.',
      tone: 'green',
    };
  }

  if (buyOff && sellOff) {
    return {
      key: 'DISPLAY_MISLEADING',
      line: 'Both sides of the book disagree with the simple display — trade the ladder, not the headline.',
      tone: 'yellow',
    };
  }

  if (canResellAboveEntry && spread >= 6 && !thin) {
    return {
      key: 'ROUND_TRIP_AVAILABLE',
      line: 'Best bid clears best ask on the visible book — a round-trip is structurally possible at top-of-book size.',
      tone: 'green',
    };
  }

  return {
    key: 'DISPLAY_ALIGNED',
    line: 'Top-of-book is close to the displayed outcome price — less obvious off-display edge right now.',
    tone: 'blue',
  };
}

function normalizeTradeNeed(raw: number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const n = Math.floor(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

/**
 * Display vs fillable reality for one outcome (UP or DOWN).
 * Buy gap = display − best ask (positive ⇒ you can buy cheaper than the headline).
 * Sell gap = best bid − display (positive ⇒ you can sell higher than the headline).
 *
 * @param tradeNeedShares — optional size for cumulative “full need” flags and `tradeWalk`.
 */
export function buildExecutionReality(
  state: AssistantState,
  focusSide: TradeCheckSide,
  tradeNeedShares?: number | null,
): ExecutionRealitySnapshot {
  const market = state.market;
  const book = focusSide === 'UP' ? market.outcomeBooks.UP : market.outcomeBooks.DOWN;
  const asks = sortAsks(book.asks);
  const bids = sortBids(book.bids);

  const displayUpCents = market.upPriceCents;
  const displayDownCents = market.downPriceCents;
  const displayFocusCents = focusSide === 'UP' ? displayUpCents : displayDownCents;

  const bestFillableBuyCents = asks[0]?.priceCents ?? null;
  const bestFillableSellCents = bids[0]?.priceCents ?? null;

  const buyGapCents =
    displayFocusCents !== null && bestFillableBuyCents !== null
      ? displayFocusCents - bestFillableBuyCents
      : null;
  const sellGapCents =
    displayFocusCents !== null && bestFillableSellCents !== null
      ? bestFillableSellCents - displayFocusCents
      : null;

  const mismatchBand = mismatchBandFromGaps(buyGapCents, sellGapCents);

  const thin = state.analytics.fillOpportunity.liquidityThin;
  const chop = state.analytics.priceAction.chop;
  const trapFromLive: TrapRiskLevel = buildLiveCopilot(state).trapRisk;

  const roundTrip = deriveLiveRoundTrip(bids, asks, trapFromLive);

  const headlineProbeNeed = Math.max(1, Math.floor(asks[0]?.size ?? 1));
  const spread =
    bestFillableBuyCents !== null && bestFillableSellCents !== null
      ? bestFillableSellCents - bestFillableBuyCents
      : 0;

  const detectionReady = market.detectionStatus !== 'unavailable' && asks.length > 0 && bids.length > 0;

  const { key, line, tone } = pickOpportunityHeadline({
    detectionReady,
    thin,
    chop,
    buyGap: buyGapCents,
    sellGap: sellGapCents,
    canResellAboveEntry: roundTrip.canResellAboveEntry,
    profitableShares: roundTrip.profitableSharesVisible,
    need: headlineProbeNeed,
    spread,
  });

  const needForRows = normalizeTradeNeed(tradeNeedShares);
  const tradeWalk = needForRows !== null ? buildTradeWalk(asks, bids, needForRows) : null;

  const p = state.directionalPressure;

  return {
    focusSide,
    displayUpCents,
    displayDownCents,
    displayFocusCents,
    fillableBuys: buildBuyLevels(asks, needForRows),
    fillableSells: buildSellLevels(bids, needForRows),
    bestFillableBuyCents,
    bestFillableSellCents,
    buyGapCents,
    sellGapCents,
    mismatchBand,
    opportunityType: headlineLabel(key),
    opportunityHeadline: key,
    opportunityLine: line,
    opportunityTone: tone,
    tradeWalk,
    roundTrip,
    pressure: {
      push15s: p.marketPressure,
      sharePressure: p.sharePressure,
      confidence: p.confidence,
      reason: p.reason,
      timeWindowLabel: p.timeWindowLabel,
    },
  };
}
