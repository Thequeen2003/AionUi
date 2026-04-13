import type { AssistantState, DirectionalPush, SharePressure, TrapRiskLevel } from '../shared/types';
import { formatCents } from '../utils/format';

export type LiveRoundTripGuess = 'unlikely' | 'mixed' | 'likely';

export type LiveCopilotSnapshot = {
  headline: string;
  summary: string;
  /** Best-guess pressure over the next ~15s (from directional engine). */
  push15s: DirectionalPush;
  sharePressure: SharePressure;
  pressureLine: string;
  entryZoneUp: string;
  entryZoneDown: string;
  exitZoneUp: string;
  exitZoneDown: string;
  trapRisk: TrapRiskLevel;
  roundTripGuess: LiveRoundTripGuess;
  roundTripLine: string;
  /** Prefer this outcome for ladders when not in manual mode. */
  preferredSide: 'UP' | 'DOWN';
};

function zoneAsks(asks: Array<{ priceCents: number; size: number | null }>): string {
  const a = asks[0];
  const b = asks[1];
  if (!a) return 'No visible asks';
  if (b) return `${formatCents(Math.min(a.priceCents, b.priceCents))}–${formatCents(Math.max(a.priceCents, b.priceCents))}`;
  return `~${formatCents(a.priceCents)}`;
}

function zoneBids(bids: Array<{ priceCents: number; size: number | null }>): string {
  const a = bids[0];
  const b = bids[1];
  if (!a) return 'No visible bids';
  if (b) return `${formatCents(Math.max(a.priceCents, b.priceCents))}–${formatCents(Math.min(a.priceCents, b.priceCents))}`;
  return `~${formatCents(a.priceCents)}`;
}

function deriveLiveTrap(state: AssistantState): TrapRiskLevel {
  const a = state.analytics;
  const p = state.directionalPressure;
  if (a.positionMayBeStuck) return 'high';
  if (a.fillOpportunity.liquidityThin && p.confidence === 'high') return 'high';
  if (a.priceAction.chop && a.fillOpportunity.liquidityThin) return 'high';
  if (!a.fillOpportunity.exitLiquidityExists && a.fillOpportunity.liquidityThin) return 'medium';
  if (a.priceAction.chop) return 'medium';
  if (p.marketPressure !== 'NEUTRAL' && p.sharePressure === 'SELLING' && p.marketPressure === 'UP') return 'medium';
  return 'low';
}

function deriveRoundTripGuess(state: AssistantState): { guess: LiveRoundTripGuess; line: string } {
  const a = state.analytics;
  if (a.fillOpportunity.liquidityThin || a.priceAction.chop) {
    return {
      guess: 'unlikely',
      line: 'Full round-trip unlikely right now — chop or thin book vs visible size.',
    };
  }
  if (a.fillOpportunity.exitLiquidityExists && a.fillOpportunity.tradableWatchZone && !a.priceAction.chop) {
    return {
      guess: 'likely',
      line: 'Full round-trip plausible for modest size — depth on both sides of the book.',
    };
  }
  if (a.fillOpportunity.exitLiquidityExists) {
    return {
      guess: 'mixed',
      line: 'Round-trip mixed — exit liquidity exists but tape is noisy or one-sided.',
    };
  }
  return {
    guess: 'unlikely',
    line: 'Round-trip unlikely — weak exit path vs entry on the visible book.',
  };
}

function deriveHeadline(state: AssistantState, push: DirectionalPush): { headline: string; summary: string } {
  const a = state.analytics;
  if (state.market.detectionStatus === 'unavailable') {
    return { headline: 'Waiting for book data', summary: 'Connect the bridge and open a market page.' };
  }
  if (a.positionMayBeStuck) {
    return { headline: 'Exit-first setup', summary: 'Position looks hard to exit at good prices — prioritize bids, not new risk.' };
  }
  if (a.fillOpportunity.liquidityThin) {
    return { headline: 'Stand aside', summary: 'Book is thin — size can move price; trap risk dominates.' };
  }
  if (a.priceAction.chop) {
    return { headline: 'Chop — no clean live flip', summary: 'Tight range and flat tape — wait for clearer bid/ask separation.' };
  }
  if (push === 'UP' && state.directionalPressure.sharePressure === 'BUYING') {
    return {
      headline: 'UP-biased live',
      summary: 'Tape leans UP next ~15s with buying pressure — watch ask lift and bid support for exits.',
    };
  }
  if (push === 'DOWN' && state.directionalPressure.sharePressure === 'SELLING') {
    return {
      headline: 'DOWN-biased live',
      summary: 'Tape leans DOWN next ~15s with selling pressure — offers stack; be careful lifting.',
    };
  }
  if (push !== 'NEUTRAL') {
    return {
      headline: `${push === 'UP' ? 'UP' : 'DOWN'}-leaning tape`,
      summary: state.directionalPressure.reason,
    };
  }
  return {
    headline: 'Balanced tape',
    summary: 'No strong one-way push — use zones below; override with Trade check for an exact size.',
  };
}

/**
 * Proactive live read — default view. Does not replace manual `runRoundTripEngine` for exact sizes.
 */
export function buildLiveCopilot(state: AssistantState): LiveCopilotSnapshot {
  const up = state.market.outcomeBooks.UP;
  const down = state.market.outcomeBooks.DOWN;
  const push = state.directionalPressure.marketPressure;
  const { headline, summary } = deriveHeadline(state, push);
  const trapRisk = deriveLiveTrap(state);
  const { guess: roundTripGuess, line: roundTripLine } = deriveRoundTripGuess(state);

  let preferredSide: 'UP' | 'DOWN' = 'UP';
  if (push === 'DOWN') preferredSide = 'DOWN';
  else if (push === 'NEUTRAL' && state.market.downPriceCents !== null && state.market.upPriceCents !== null) {
    preferredSide = state.market.downPriceCents > state.market.upPriceCents ? 'DOWN' : 'UP';
  }

  return {
    headline,
    summary,
    push15s: push,
    sharePressure: state.directionalPressure.sharePressure,
    pressureLine: state.directionalPressure.reason,
    entryZoneUp: zoneAsks(up.asks),
    entryZoneDown: zoneAsks(down.asks),
    exitZoneUp: zoneBids(up.bids),
    exitZoneDown: zoneBids(down.bids),
    trapRisk,
    roundTripGuess,
    roundTripLine,
    preferredSide,
  };
}
