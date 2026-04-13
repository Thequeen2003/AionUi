import type {
  AnalyticsState,
  DirectionalPressureState,
  DirectionalPush,
  FillOpportunitySummary,
  MarketEvent,
  MarketState,
  PriceActionSummary,
  SharePressure,
  SignalState,
} from '../shared/types';

const HISTORY_LIMIT = 24;
/** Rolling window for directional pressure (order-flow deltas, imbalance, fills). */
export const DIRECTIONAL_PRESSURE_WINDOW_MS = 15000;

function delta(current: number | null, previous: number | null): number | null {
  return current !== null && previous !== null ? current - previous : null;
}

function absoluteMax(...values: Array<number | null>): number {
  return Math.max(...values.map((value) => Math.abs(value ?? 0)));
}

function buildPriceAction(current: MarketState, previous: MarketState | null): PriceActionSummary {
  const upDeltaCents = delta(current.upPriceCents, previous?.upPriceCents ?? null);
  const downDeltaCents = delta(current.downPriceCents, previous?.downPriceCents ?? null);
  const bestBidDeltaCents = delta(current.bestBidCents, previous?.bestBidCents ?? null);
  const bestAskDeltaCents = delta(current.bestAskCents, previous?.bestAskCents ?? null);
  const maxMove = absoluteMax(upDeltaCents, downDeltaCents, bestBidDeltaCents, bestAskDeltaCents);

  return {
    upDeltaCents,
    downDeltaCents,
    bestBidDeltaCents,
    bestAskDeltaCents,
    movementSpeed: maxMove >= 5 ? 'fast' : maxMove >= 2 ? 'moderate' : 'calm',
    rapidDrop: (upDeltaCents ?? 0) <= -4 || (bestBidDeltaCents ?? 0) <= -4,
    rapidSpike: (upDeltaCents ?? 0) >= 4 || (bestBidDeltaCents ?? 0) >= 4,
    chop:
      current.orderBook.spreadCents !== null &&
      current.orderBook.spreadCents <= 1 &&
      maxMove <= 1 &&
      current.upPriceCents !== null &&
      current.downPriceCents !== null &&
      Math.abs(current.upPriceCents - current.downPriceCents) <= 8,
    emotionalTone:
      maxMove >= 5 ? 'emotional' : maxMove <= 1 ? 'calm' : 'mixed',
  };
}

function sumVisibleSize(levels: Array<{ size: number | null }>, count: number): number {
  return levels.slice(0, count).reduce((sum, level) => sum + (level.size ?? 0), 0);
}

function buildFillOpportunity(current: MarketState, priceAction: PriceActionSummary): FillOpportunitySummary {
  const spreadCents = current.orderBook.spreadCents;
  const bidSupport = sumVisibleSize(current.orderBook.bids, 3);
  const askResistance = sumVisibleSize(current.orderBook.asks, 3);
  const weakSellerOpportunity =
    priceAction.rapidDrop ||
    ((priceAction.upDeltaCents ?? 0) < 0 && bidSupport > askResistance * 0.9);
  const aggressiveBuyerOpportunity =
    priceAction.rapidSpike ||
    ((priceAction.bestBidDeltaCents ?? 0) > 0 && bidSupport > askResistance * 1.1);
  const exitLiquidityExists =
    bidSupport >= 200 || ((current.bestBidCents ?? 0) >= (current.upPriceCents ?? current.downPriceCents ?? 0));
  const liquidityThin = current.orderBook.bids.length === 0 || current.orderBook.asks.length === 0 || bidSupport + askResistance < 100;
  const tradableWatchZone = spreadCents !== null && spreadCents >= 1 && !liquidityThin && !priceAction.chop;

  return {
    weakSellerOpportunity,
    aggressiveBuyerOpportunity,
    exitLiquidityExists,
    liquidityThin,
    likelyFlipPossible: weakSellerOpportunity && aggressiveBuyerOpportunity,
    tradableWatchZone,
  };
}

export function analyzeMarket(history: MarketState[]): AnalyticsState {
  const current = history[history.length - 1];
  const previous = history[history.length - 2] ?? null;
  const priceAction = buildPriceAction(current, previous);
  const bidSupportShares = sumVisibleSize(current.orderBook.bids, 4);
  const askResistanceShares = sumVisibleSize(current.orderBook.asks, 4);
  const fillOpportunity = buildFillOpportunity(current, priceAction);
  const imbalanceEstimate = current.orderBook.imbalance;
  const positionRecoveryWindow =
    current.position.detected &&
    current.position.avgPriceCents !== null &&
    current.bestBidCents !== null &&
    current.bestBidCents >= current.position.avgPriceCents;
  const positionMayBeStuck =
    current.position.detected &&
    current.position.avgPriceCents !== null &&
    current.bestBidCents !== null &&
    current.bestBidCents + 3 < current.position.avgPriceCents;

  return {
    spreadCents: current.orderBook.spreadCents,
    bidSupportShares,
    askResistanceShares,
    imbalanceEstimate,
    fillability: {
      upBuyNowShares: current.outcomeBooks.UP.fillableBuyShares,
      upSellNowShares: current.outcomeBooks.UP.fillableSellShares,
      downBuyNowShares: current.outcomeBooks.DOWN.fillableBuyShares,
      downSellNowShares: current.outcomeBooks.DOWN.fillableSellShares,
    },
    priceAction,
    fillOpportunity,
    positionRecoveryWindow,
    positionMayBeStuck,
  };
}

export function deriveSignal(market: MarketState, analytics: AnalyticsState): SignalState {
  if (market.detectionStatus === 'unavailable') {
    return {
      kind: 'WAIT',
      reason: 'Data unavailable on this page layout right now.',
      confidence: 'low',
      badgeTone: 'gray',
    };
  }

  if (analytics.positionMayBeStuck) {
    return {
      kind: 'POSITION_MAY_BE_STUCK',
      reason: 'Current position looks stranded because visible bids are still weak.',
      confidence: 'medium',
      badgeTone: 'red',
    };
  }

  if (analytics.positionRecoveryWindow) {
    return {
      kind: 'EXIT_WINDOW_PRESENT',
      reason: 'Current position may be recoverable because visible bids improved above earlier levels.',
      confidence: 'high',
      badgeTone: 'green',
    };
  }

  if (analytics.priceAction.chop) {
    return {
      kind: 'HIGH_CHOP_STAY_OUT',
      reason: 'Spread is narrow and movement is flat. No clear edge.',
      confidence: 'high',
      badgeTone: 'yellow',
    };
  }

  if (analytics.fillOpportunity.liquidityThin) {
    return {
      kind: 'LIQUIDITY_TOO_THIN',
      reason: 'Visible size is thin, so getting in is easier than getting out.',
      confidence: 'high',
      badgeTone: 'red',
    };
  }

  if (analytics.fillOpportunity.weakSellerOpportunity && !analytics.fillOpportunity.exitLiquidityExists) {
    return {
      kind: 'BUY_ONLY_IF_EXIT_LIQUIDITY_EXISTS',
      reason: 'A discount may be appearing, but visible buyers above are still too weak.',
      confidence: 'medium',
      badgeTone: 'yellow',
    };
  }

  if (analytics.fillOpportunity.weakSellerOpportunity && analytics.fillOpportunity.exitLiquidityExists) {
    return {
      kind: 'WATCH_FOR_PANIC_SELLER',
      reason: 'Visible asks dropped quickly while buyers remain above. Weak sellers may be present.',
      confidence: 'medium',
      badgeTone: 'blue',
    };
  }

  if (analytics.fillOpportunity.aggressiveBuyerOpportunity) {
    return {
      kind: 'WATCH_FOR_FOMO_BUYER',
      reason: 'Fast upward movement suggests aggressive buyers. Good area to look for exits, not new entries.',
      confidence: 'medium',
      badgeTone: 'green',
    };
  }

  if (analytics.fillOpportunity.tradableWatchZone) {
    return {
      kind: 'WAIT',
      reason: 'Market is active enough to watch, but the current order flow is not one-sided yet.',
      confidence: 'medium',
      badgeTone: 'blue',
    };
  }

  return {
    kind: 'NO_CLEAR_LIQUIDITY',
    reason: 'No visible imbalance or emotional move is standing out right now.',
    confidence: 'low',
    badgeTone: 'gray',
  };
}

export function buildEvents(
  history: MarketState[],
  previousSignal: SignalState | null,
  nextSignal: SignalState,
): MarketEvent[] {
  const current = history[history.length - 1];
  const previous = history[history.length - 2] ?? null;
  const events: MarketEvent[] = [];
  const timestamp = current.capturedAt;

  if (history.length === 1 && current.marketTitle) {
    events.push({
      id: `${timestamp}-market-detected`,
      timestamp,
      type: 'market-detected',
      message: `Market detected: ${current.marketTitle}`,
    });
  }

  if (previous) {
    const spreadDelta = delta(current.orderBook.spreadCents, previous.orderBook.spreadCents);
    if ((spreadDelta ?? 0) >= 2) {
      events.push({
        id: `${timestamp}-spread-widening`,
        timestamp,
        type: 'spread-widening',
        message: 'Spread widened quickly. Liquidity may be backing away.',
      });
    }
    if ((spreadDelta ?? 0) <= -2) {
      events.push({
        id: `${timestamp}-spread-narrowing`,
        timestamp,
        type: 'spread-narrowing',
        message: 'Spread narrowed. Liquidity is getting tighter and easier to hit.',
      });
    }
    if (((delta(current.bestBidCents, previous.bestBidCents) ?? 0) >= 2)) {
      events.push({
        id: `${timestamp}-bids-strengthening`,
        timestamp,
        type: 'bids-strengthening',
        message: 'Visible bids strengthened above recent levels.',
      });
    }
    if (((delta(current.bestAskCents, previous.bestAskCents) ?? 0) <= -2)) {
      events.push({
        id: `${timestamp}-asks-weakening`,
        timestamp,
        type: 'asks-weakening',
        message: 'Visible asks softened lower than recent levels.',
      });
    }
    if (((delta(current.upPriceCents, previous.upPriceCents) ?? 0) >= 4)) {
      events.push({
        id: `${timestamp}-price-spike`,
        timestamp,
        type: 'price-spike',
        message: 'Fast upward price spike detected.',
      });
    }
    if (((delta(current.upPriceCents, previous.upPriceCents) ?? 0) <= -4)) {
      events.push({
        id: `${timestamp}-price-drop`,
        timestamp,
        type: 'price-drop',
        message: 'Fast downward price drop detected.',
      });
      events.push({
        id: `${timestamp}-panic-selling`,
        timestamp,
        type: 'panic-selling',
        message: 'Possible panic seller behavior detected.',
      });
    }
  }

  if (nextSignal.kind === 'WATCH_FOR_FOMO_BUYER') {
    events.push({
      id: `${timestamp}-buyer-aggression`,
      timestamp,
      type: 'buyer-aggression',
      message: 'Possible buyer aggression detected.',
    });
  }

  if (!previousSignal || previousSignal.kind !== nextSignal.kind || previousSignal.reason !== nextSignal.reason) {
    events.push({
      id: `${timestamp}-signal-change`,
      timestamp,
      type: 'signal-change',
      message: `${nextSignal.kind.replaceAll('_', ' ')}: ${nextSignal.reason}`,
    });
  }

  return events;
}

export function trimHistory(history: MarketState[]): MarketState[] {
  return history.slice(Math.max(0, history.length - HISTORY_LIMIT));
}

function sumOutcomeDepth(levels: Array<{ size: number | null }>, count: number): number {
  return levels.slice(0, count).reduce((sum, level) => sum + (level.size ?? 0), 0);
}

function bookImbalanceRatio(market: MarketState, side: 'UP' | 'DOWN'): number {
  const book = side === 'UP' ? market.outcomeBooks.UP : market.outcomeBooks.DOWN;
  const bid = sumOutcomeDepth(book.bids, 4);
  const ask = sumOutcomeDepth(book.asks, 4);
  return (bid - ask) / (bid + ask + 1);
}

function fillAggressionDetail(market: MarketState): {
  tapeBias: number;
  buyVol: number;
  sellVol: number;
  note: string | null;
} {
  const fills = market.recentFills.slice(-12);
  let buyVol = 0;
  let sellVol = 0;
  for (const fill of fills) {
    const size = fill.size ?? 0;
    if (fill.side === 'buy') buyVol += size;
    if (fill.side === 'sell') sellVol += size;
  }
  const total = buyVol + sellVol;
  if (total <= 0) return { tapeBias: 0, buyVol: 0, sellVol: 0, note: null };
  const tapeBias = (buyVol - sellVol) / total;
  let note: string | null = null;
  if (buyVol > sellVol * 1.25) note = 'recent prints lean toward aggressive buying over selling';
  else if (sellVol > buyVol * 1.25) note = 'recent prints lean toward aggressive selling over buying';
  return { tapeBias, buyVol, sellVol, note };
}

/**
 * Estimates short-horizon pressure from the last ~15s of snapshots:
 * - **Market** (UP/DOWN): displayed price path + which outcome the book tilts toward.
 * - **Share** (buying/selling): resting size changes, imbalance shifts, and prints hitting the book.
 */
export function deriveDirectionalPressure(history: MarketState[]): DirectionalPressureState {
  const latest = history[history.length - 1];
  if (!latest) {
    return {
      marketPressure: 'NEUTRAL',
      sharePressure: 'NEUTRAL',
      confidence: 'low',
      timeWindowLabel: 'next 15 seconds',
      reason: 'No market data yet.',
      updatedAt: Date.now(),
      secondsUntilRefresh: null,
    };
  }

  const now = latest.capturedAt;
  const windowStart = now - DIRECTIONAL_PRESSURE_WINDOW_MS;
  const window = history.filter((item) => item.capturedAt >= windowStart);
  const slice = window.length >= 2 ? window : history.slice(-Math.min(2, history.length));

  const first = slice[0] ?? latest;
  const last = slice[slice.length - 1] ?? latest;

  const upDelta = delta(last.upPriceCents, first.upPriceCents) ?? 0;
  const downDelta = delta(last.downPriceCents, first.downPriceCents) ?? 0;

  const imbUpFirst = bookImbalanceRatio(first, 'UP');
  const imbUpLast = bookImbalanceRatio(last, 'UP');
  const imbDownFirst = bookImbalanceRatio(first, 'DOWN');
  const imbDownLast = bookImbalanceRatio(last, 'DOWN');
  const imbUpDelta = imbUpLast - imbUpFirst;
  const imbDownDelta = imbDownLast - imbDownFirst;

  const upBidGrowth = sumOutcomeDepth(last.outcomeBooks.UP.bids, 3) - sumOutcomeDepth(first.outcomeBooks.UP.bids, 3);
  const upAskGrowth = sumOutcomeDepth(last.outcomeBooks.UP.asks, 3) - sumOutcomeDepth(first.outcomeBooks.UP.asks, 3);
  const downBidGrowth = sumOutcomeDepth(last.outcomeBooks.DOWN.bids, 3) - sumOutcomeDepth(first.outcomeBooks.DOWN.bids, 3);
  const downAskGrowth = sumOutcomeDepth(last.outcomeBooks.DOWN.asks, 3) - sumOutcomeDepth(first.outcomeBooks.DOWN.asks, 3);

  const fills = fillAggressionDetail(last);

  const netBookBidVsAsk =
    (upBidGrowth - upAskGrowth) + (downBidGrowth - downAskGrowth) * 0.85;

  /** Price + outcome tilt (what the screen is doing vs the other side). */
  let marketScore =
    upDelta * 1.45 -
    downDelta * 1.45 +
    imbUpLast * 26 -
    imbDownLast * 26 +
    imbUpDelta * 14 -
    imbDownDelta * 14;

  const flatPrices = Math.abs(upDelta) <= 1 && Math.abs(downDelta) <= 1;
  const flatImb = Math.abs(imbUpDelta) < 0.04 && Math.abs(imbDownDelta) < 0.04;
  if (flatPrices && flatImb) marketScore *= 0.42;

  let marketPressure: DirectionalPush;
  if (marketScore > 9) marketPressure = 'UP';
  else if (marketScore < -9) marketPressure = 'DOWN';
  else marketPressure = 'NEUTRAL';

  /** Share flow: prints + resting size migration (not just the mid moving). */
  let shareScore =
    fills.tapeBias * 34 +
    netBookBidVsAsk * 0.048 +
    (upBidGrowth - upAskGrowth) * 0.055 +
    (downBidGrowth - downAskGrowth) * 0.04 +
    imbUpDelta * 16 +
    imbDownDelta * 10;

  if (flatPrices && Math.abs(netBookBidVsAsk) < 25 && fills.buyVol + fills.sellVol === 0) shareScore *= 0.45;

  let sharePressure: SharePressure;
  if (shareScore > 8) sharePressure = 'BUYING';
  else if (shareScore < -8) sharePressure = 'SELLING';
  else sharePressure = 'NEUTRAL';

  const marketMag = Math.abs(marketScore);
  const shareMag = Math.abs(shareScore);
  const combined = marketMag * 0.55 + shareMag * 0.45;

  const agrees =
    (marketPressure === 'UP' && sharePressure === 'BUYING') ||
    (marketPressure === 'DOWN' && sharePressure === 'SELLING');
  const conflicts =
    (marketPressure === 'UP' && sharePressure === 'SELLING') ||
    (marketPressure === 'DOWN' && sharePressure === 'BUYING');

  let confidence: DirectionalPressureState['confidence'] = 'low';
  if (combined >= 24 && (agrees || (!conflicts && marketPressure !== 'NEUTRAL' && sharePressure !== 'NEUTRAL'))) {
    confidence = 'high';
  } else if (combined >= 16) {
    confidence = 'medium';
  }
  if (conflicts && combined < 28) confidence = confidence === 'high' ? 'medium' : 'low';

  const marketParts: string[] = [];
  if (upDelta >= 2) marketParts.push(`displayed UP moved ~${Math.round(upDelta)}¢`);
  else if (upDelta <= -2) marketParts.push(`displayed UP fell ~${Math.round(Math.abs(upDelta))}¢`);
  if (downDelta >= 2) marketParts.push(`DOWN quote rose ~${Math.round(downDelta)}¢`);
  else if (downDelta <= -2) marketParts.push(`DOWN quote fell ~${Math.round(Math.abs(downDelta))}¢`);
  if (marketPressure === 'UP' && imbUpLast > imbDownLast + 0.02) {
    marketParts.push('the book tilts toward the UP outcome');
  } else if (marketPressure === 'DOWN' && imbDownLast > imbUpLast + 0.02) {
    marketParts.push('the book tilts toward the DOWN outcome');
  }

  const shareParts: string[] = [];
  if (sharePressure === 'BUYING' && upBidGrowth > upAskGrowth + 15 && upAskGrowth <= 0) {
    shareParts.push('buy share flow is lifting bids and pulling down visible asks on UP');
  } else if (sharePressure === 'BUYING' && netBookBidVsAsk > 30) {
    shareParts.push('resting bid size is growing faster than offers across the book');
  } else if (sharePressure === 'SELLING' && upAskGrowth > upBidGrowth + 15) {
    shareParts.push('sell share flow is stacking on the ask and leaning price lower');
  } else if (sharePressure === 'SELLING' && netBookBidVsAsk < -30) {
    shareParts.push('offers are building and bid support is fading in share terms');
  } else if (fills.note) {
    shareParts.push(fills.note);
  } else if (sharePressure === 'BUYING') {
    shareParts.push('prints and size changes skew toward buyers absorbing supply');
  } else if (sharePressure === 'SELLING') {
    shareParts.push('prints and size changes skew toward sellers pressing offers');
  } else {
    shareParts.push('share movement across bids, asks, and prints looks two-sided');
  }

  if (conflicts) {
    shareParts.push(
      'price action and share flow disagree—treat the tape as noisy until they align.',
    );
  }

  const reason = [
    marketParts.length > 0 ? `Market: ${marketParts.slice(0, 2).join('; ')}.` : null,
    `Shares: ${shareParts.slice(0, 2).join(' ')}`,
  ]
    .filter(Boolean)
    .join(' ');

  return {
    marketPressure,
    sharePressure,
    confidence,
    timeWindowLabel: 'next 15 seconds',
    reason,
    updatedAt: now,
    secondsUntilRefresh: null,
  };
}
