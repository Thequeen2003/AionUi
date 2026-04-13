import type {
  AssistantState,
  BookLadderLevel,
  BookPathStrength,
  BookTouchQuality,
  BookTranslationSnapshot,
  OutcomeBookSnapshot,
  OutcomeBookTranslation,
  OutcomeFullBookRelay,
  PriceLevel,
} from '../shared/types';
import { formatCents } from '../utils/format';

/** One line — snapshot only, no examples. */
export const EXECUTABLE_EXPLAINER_LINE =
  'These rows are the live book in this snapshot — not a forecast.';

/** Why headline can differ — no numeric examples. */
export const DISPLAY_MECHANICS_LINE =
  'A headline or summary price can differ from the best resting bid or ask; the ladder rows are the explicit resting prices and sizes in this capture.';

const MATERIAL_GAP_CENTS = 3;

function nz(n: number | null | undefined): number {
  return Math.max(0, Math.floor(n ?? 0));
}

function sumFirst(levels: PriceLevel[], n: number): number {
  return levels.slice(0, n).reduce((sum, level) => sum + nz(level.size), 0);
}

function hasReliableSizes(book: OutcomeBookSnapshot): boolean {
  const ask = book.bestAsk ?? book.asks[0];
  const bid = book.bestBid ?? book.bids[0];
  return ask?.size !== null && ask?.size !== undefined && bid?.size !== null && bid?.size !== undefined;
}

const MIN_THIN = 5;

/**
 * Entry strength ≈ liftable offers at/near touch; exit strength ≈ hit-able bids at/near touch.
 */
function touchQualities(askTouch: number, bidTouch: number): { entry: BookTouchQuality; exit: BookTouchQuality } {
  const a = Math.max(askTouch, 1);
  const b = Math.max(bidTouch, 1);

  if (askTouch < MIN_THIN && bidTouch < MIN_THIN) {
    return { entry: 'weak', exit: 'weak' };
  }

  let entry: BookTouchQuality = 'medium';
  let exit: BookTouchQuality = 'medium';

  if (askTouch >= 2 * b) {
    entry = 'strong';
    exit = bidTouch < askTouch / 2.2 ? 'weak' : bidTouch < askTouch ? 'medium' : 'medium';
  } else if (bidTouch >= 2 * a) {
    exit = 'strong';
    entry = askTouch < bidTouch / 2.2 ? 'weak' : askTouch < bidTouch ? 'medium' : 'medium';
  } else {
    if (askTouch >= 1.35 * b) entry = 'medium';
    else if (askTouch <= 0.65 * b) entry = 'weak';

    if (bidTouch >= 1.35 * a) exit = 'medium';
    else if (bidTouch <= 0.65 * a) exit = 'weak';
  }

  return { entry, exit };
}

function meaningLine(askTouch: number, bidTouch: number, sizesKnown: boolean): string {
  if (!sizesKnown) {
    return 'Resting sizes at the touch are missing or incomplete in this snapshot.';
  }
  return `Touch: best ask shows ${askTouch} shares; best bid shows ${bidTouch} shares (counts from this snapshot only).`;
}

function buildAskLadder(asks: PriceLevel[]): BookLadderLevel[] {
  const sorted = [...asks]
    .filter((level) => nz(level.size) > 0)
    .sort((a, b) => a.priceCents - b.priceCents);
  let cumulative = 0;
  return sorted.map((level) => {
    const shares = nz(level.size);
    cumulative += shares;
    return { priceCents: level.priceCents, shares, cumulative };
  });
}

function buildBidLadder(bids: PriceLevel[]): BookLadderLevel[] {
  const sorted = [...bids]
    .filter((level) => nz(level.size) > 0)
    .sort((a, b) => b.priceCents - a.priceCents);
  let cumulative = 0;
  return sorted.map((level) => {
    const shares = nz(level.size);
    cumulative += shares;
    return { priceCents: level.priceCents, shares, cumulative };
  });
}

function priceThroughForCumulative(rows: BookLadderLevel[], need: number): number | null {
  for (const row of rows) {
    if (row.cumulative >= need) return row.priceCents;
  }
  return null;
}

function weaknessHint(rows: BookLadderLevel[], kind: 'entry' | 'exit'): string | null {
  if (rows.length < 3) return null;
  const prev = rows[1].shares;
  const next = rows[2].shares;
  if (next < prev * 0.28 && next > 0) {
    const p = formatCents(rows[2].priceCents);
    return kind === 'entry'
      ? `Visible ask rung at ${p} adds ${next} shares vs ${prev} shares at the prior rung.`
      : `Visible bid rung at ${p} adds ${next} shares vs ${prev} shares at the prior rung.`;
  }
  return null;
}

function pathStrengthFromCaps(touchTwoWay: number, cap: number): BookPathStrength {
  if (cap >= 45 || touchTwoWay >= 25) return 'strong';
  if (cap >= 12 || touchTwoWay >= 5) return 'partial';
  return 'weak';
}

/**
 * Short live-book translator: ladders above list exact price/share rows; this restates meaning only.
 */
function buildCounterpartyPlainEnglish(
  side: 'UP' | 'DOWN',
  entryLadder: BookLadderLevel[],
  exitLadder: BookLadderLevel[],
): string[] {
  const ask0 = entryLadder[0];
  const bid0 = exitLadder[0];

  const lastAsk = entryLadder[entryLadder.length - 1];
  const lastBid = exitLadder[exitLadder.length - 1];

  return [
    ask0
      ? `Top ask: sellers show ${ask0.shares} shares at ${formatCents(ask0.priceCents)}.`
      : `Top ask: no resting sellers visible.`,
    bid0
      ? `Top bid: buyers show ${bid0.shares} shares at ${formatCents(bid0.priceCents)}.`
      : `Top bid: no resting buyers visible.`,
    `Visible combined: ${lastAsk?.cumulative ?? 0} buyable / ${lastBid?.cumulative ?? 0} sellable shares on ${side}.`,
  ];
}

function buildFullBookRelay(
  book: OutcomeBookSnapshot,
  side: 'UP' | 'DOWN',
  offDisplaySummary: string | null,
): OutcomeFullBookRelay {
  const entryLadder = buildAskLadder(book.asks);
  const exitLadder = buildBidLadder(book.bids);
  const cumulativeEntryVisible = entryLadder[entryLadder.length - 1]?.cumulative ?? 0;
  const cumulativeExitVisible = exitLadder[exitLadder.length - 1]?.cumulative ?? 0;
  const touchTwoWayShares = Math.min(entryLadder[0]?.shares ?? 0, exitLadder[0]?.shares ?? 0);
  const fullLadderTwoWayCap = Math.min(cumulativeEntryVisible, cumulativeExitVisible);
  const entryThroughPriceForCapCents =
    fullLadderTwoWayCap > 0 ? priceThroughForCumulative(entryLadder, fullLadderTwoWayCap) : null;
  const exitThroughPriceForCapCents =
    fullLadderTwoWayCap > 0 ? priceThroughForCumulative(exitLadder, fullLadderTwoWayCap) : null;
  const pathStrength = pathStrengthFromCaps(touchTwoWayShares, fullLadderTwoWayCap);

  const pathNotes: string[] = [];
  if (fullLadderTwoWayCap > 0) {
    pathNotes.push(
      `Visible two-way depth on ${side}: min(${cumulativeEntryVisible} buyable cum, ${cumulativeExitVisible} sellable cum) = ${fullLadderTwoWayCap} shares.`,
    );
    if (
      fullLadderTwoWayCap > touchTwoWayShares &&
      entryThroughPriceForCapCents !== null &&
      exitThroughPriceForCapCents !== null
    ) {
      pathNotes.push(
        `That ${fullLadderTwoWayCap}-share band uses asks through ${formatCents(entryThroughPriceForCapCents)} and bids through ${formatCents(exitThroughPriceForCapCents)} in this snapshot.`,
      );
    }
  } else {
    pathNotes.push(`Visible two-way depth on ${side}: 0 shares (missing ask or bid side in this snapshot).`);
  }
  pathNotes.push(`Touch on ${side}: min(top ask size, top bid size) = ${touchTwoWayShares} shares.`);
  const wE = weaknessHint(entryLadder, 'entry');
  const wX = weaknessHint(exitLadder, 'exit');
  if (wE) pathNotes.push(wE);
  if (wX) pathNotes.push(wX);
  if (offDisplaySummary) {
    pathNotes.push(offDisplaySummary);
  }

  const counterpartyPlainEnglish = buildCounterpartyPlainEnglish(side, entryLadder, exitLadder);

  return {
    entryLadder,
    exitLadder,
    cumulativeEntryVisible,
    cumulativeExitVisible,
    cheapestEntryCents: entryLadder[0]?.priceCents ?? null,
    highestExitCents: exitLadder[0]?.priceCents ?? null,
    touchTwoWayShares,
    fullLadderTwoWayCap,
    entryThroughPriceForCapCents,
    exitThroughPriceForCapCents,
    pathStrength,
    pathNotes,
    counterpartyPlainEnglish,
  };
}

function displayVsTouchSummary(
  display: number | null,
  ask: number | null,
  bid: number | null,
): {
  displayMinusBestAskCents: number | null;
  bestBidMinusDisplayCents: number | null;
  offDisplaySummary: string | null;
} {
  if (display === null || ask === null || bid === null) {
    return { displayMinusBestAskCents: null, bestBidMinusDisplayCents: null, offDisplaySummary: null };
  }
  const displayMinusBestAskCents = display - ask;
  const bestBidMinusDisplayCents = bid - display;
  const parts: string[] = [];
  if (displayMinusBestAskCents >= MATERIAL_GAP_CENTS) {
    parts.push(`headline is ${displayMinusBestAskCents}¢ above where you can lift right now`);
  } else if (displayMinusBestAskCents <= -MATERIAL_GAP_CENTS) {
    parts.push('headline sits below the best ask — confirm the book is fresh');
  }
  if (bestBidMinusDisplayCents >= MATERIAL_GAP_CENTS) {
    parts.push(`best bid is ${bestBidMinusDisplayCents}¢ above the headline`);
  } else if (bestBidMinusDisplayCents <= -MATERIAL_GAP_CENTS) {
    parts.push(`best bid is ${Math.abs(bestBidMinusDisplayCents)}¢ below the headline`);
  }
  if (parts.length === 0) {
    return { displayMinusBestAskCents, bestBidMinusDisplayCents, offDisplaySummary: null };
  }
  return {
    displayMinusBestAskCents,
    bestBidMinusDisplayCents,
    offDisplaySummary: `Display vs touch in this snapshot: ${parts.join('; ')}.`,
  };
}

function translateOutcome(
  side: 'UP' | 'DOWN',
  book: OutcomeBookSnapshot,
  displayPriceCents: number | null,
): OutcomeBookTranslation {
  const ask = book.bestAsk ?? book.asks[0] ?? null;
  const bid = book.bestBid ?? book.bids[0] ?? null;
  const askTouch = nz(ask?.size);
  const bidTouch = nz(bid?.size);
  const sizesKnown = hasReliableSizes(book);
  const { entry, exit } = touchQualities(askTouch, bidTouch);
  const askP = ask?.priceCents ?? null;
  const bidP = bid?.priceCents ?? null;
  const { displayMinusBestAskCents, bestBidMinusDisplayCents, offDisplaySummary } = displayVsTouchSummary(
    displayPriceCents,
    askP,
    bidP,
  );

  const fullBook = buildFullBookRelay(book, side, offDisplaySummary);

  return {
    side,
    displayPriceCents,
    buyNowPriceCents: askP,
    buyNowShares: ask?.size ?? null,
    sellNowPriceCents: bidP,
    sellNowShares: bid?.size ?? null,
    displayMinusBestAskCents,
    bestBidMinusDisplayCents,
    offDisplaySummary,
    entryQuality: entry,
    exitQuality: exit,
    meaningLine: meaningLine(askTouch, bidTouch, sizesKnown),
    fullBook,
  };
}

function betterSide(
  upScore: number,
  downScore: number,
  tieRatio: number,
): 'UP' | 'DOWN' | 'tie' {
  const max = Math.max(upScore, downScore, 1);
  if (Math.abs(upScore - downScore) < max * tieRatio) return 'tie';
  return upScore >= downScore ? 'UP' : 'DOWN';
}

function sideLabel(side: 'UP' | 'DOWN' | 'tie'): string {
  if (side === 'tie') return 'UP and DOWN are roughly even on this measure in the snapshot';
  return side;
}

function buildInterpretation(input: {
  up: OutcomeBookTranslation;
  down: OutcomeBookTranslation;
  upBook: OutcomeBookSnapshot;
  downBook: OutcomeBookSnapshot;
  betterEntry: 'UP' | 'DOWN' | 'tie';
  betterExit: 'UP' | 'DOWN' | 'tie';
  hasOffDisplayGap: boolean;
}): { title: string; body: string } {
  const { up, down, upBook, downBook, betterEntry, betterExit, hasOffDisplayGap } = input;

  const ask3Up = sumFirst(upBook.asks, 3);
  const ask3Down = sumFirst(downBook.asks, 3);
  const bid3Up = sumFirst(upBook.bids, 3);
  const bid3Down = sumFirst(downBook.bids, 3);

  const upCap = up.fullBook.fullLadderTwoWayCap;
  const downCap = down.fullBook.fullLadderTwoWayCap;

  const sentences: string[] = [];

  sentences.push(
    `Entry (more shares offered in the first three visible ask rungs): UP ${ask3Up}, DOWN ${ask3Down}. Stronger visible entry side: ${sideLabel(betterEntry)}.`,
  );
  sentences.push(
    `Exit (more shares bid in the first three visible bid rungs): UP ${bid3Up}, DOWN ${bid3Down}. Stronger visible exit side: ${sideLabel(betterExit)}.`,
  );
  sentences.push(
    `Usable two-way depth from the full visible ladders (min of cumulative buyable and sellable per side): UP ${upCap} shares, DOWN ${downCap} shares.`,
  );

  if (hasOffDisplayGap) {
    sentences.push(
      'Headline price is only a summary; resting bid/ask rows in this snapshot can differ from the display.',
    );
  }

  return {
    title: 'Live book — two-way comparison',
    body: sentences.join(' '),
  };
}

/**
 * Turn live UP/DOWN books into immediate human meaning (no hypothetical trade path).
 */
export function buildBookTranslation(state: AssistantState): BookTranslationSnapshot {
  const upBook = state.market.outcomeBooks.UP;
  const downBook = state.market.outcomeBooks.DOWN;

  const up = translateOutcome('UP', upBook, state.market.upPriceCents);
  const down = translateOutcome('DOWN', downBook, state.market.downPriceCents);

  const cumAskUp = sumFirst(upBook.asks, 3);
  const cumAskDown = sumFirst(downBook.asks, 3);
  const cumBidUp = sumFirst(upBook.bids, 3);
  const cumBidDown = sumFirst(downBook.bids, 3);

  const betterEntry = betterSide(cumAskUp, cumAskDown, 0.18);
  const betterExit = betterSide(cumBidUp, cumBidDown, 0.18);

  const hasOffDisplayGap = up.offDisplaySummary !== null || down.offDisplaySummary !== null;

  const crossBookPathBullets = [
    `UP: min(${up.fullBook.cumulativeEntryVisible} buyable cum, ${up.fullBook.cumulativeExitVisible} sellable cum) = ${up.fullBook.fullLadderTwoWayCap} shares.`,
    `DOWN: min(${down.fullBook.cumulativeEntryVisible} buyable cum, ${down.fullBook.cumulativeExitVisible} sellable cum) = ${down.fullBook.fullLadderTwoWayCap} shares.`,
  ];
  if (hasOffDisplayGap) {
    crossBookPathBullets.push('At least one outcome: display price differs from touch by the threshold used in this snapshot.');
  }

  const { title, body } = buildInterpretation({
    up,
    down,
    upBook,
    downBook,
    betterEntry,
    betterExit,
    hasOffDisplayGap,
  });

  const ready =
    state.market.detectionStatus !== 'unavailable' &&
    (up.buyNowPriceCents !== null ||
      up.sellNowPriceCents !== null ||
      down.buyNowPriceCents !== null ||
      down.sellNowPriceCents !== null);

  const statusLine = ready ? 'Snapshot loaded — tap UP / DOWN / Compare' : 'Waiting for book data';

  return {
    ready,
    statusLine,
    executableExplainerLine: EXECUTABLE_EXPLAINER_LINE,
    displayMechanicsLine: DISPLAY_MECHANICS_LINE,
    hasOffDisplayGap,
    up,
    down,
    betterEntrySide: betterEntry,
    betterExitSide: betterExit,
    interpretationTitle: title,
    interpretationBody: body,
    crossBookPathBullets,
    tapeLine: state.directionalPressure.reason,
  };
}
