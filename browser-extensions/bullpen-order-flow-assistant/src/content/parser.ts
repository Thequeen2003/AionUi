import type {
  MarketState,
  OpenOrderState,
  OutcomeBookSnapshot,
  OutcomeQuoteSnapshot,
  OrderBookSnapshot,
  PositionState,
  PriceLevel,
  RawMarketSnapshot,
  RecentFill,
} from '../shared/types';
import { parseCents, parseQuantity } from '../utils/format';
import { parseCountdownToSeconds } from '../utils/time';

function parseLevel(
  row: { label: string; priceText: string | null; sizeText: string | null },
  side: PriceLevel['side'],
): PriceLevel | null {
  const priceCents = parseCents(row.priceText ?? row.label);
  if (priceCents === null) return null;
  if (priceCents < 1 || priceCents > 99) return null;
  const size = parseQuantity(row.sizeText ?? row.label);
  if (size !== null && (!Number.isFinite(size) || size <= 0 || size > 10_000_000)) {
    return null;
  }
  return {
    priceCents,
    size,
    side,
    // Do not trust raw DOM text for display.
    label: '',
  };
}

function dedupeByPrice(levels: PriceLevel[], side: PriceLevel['side']): PriceLevel[] {
  const seen = new Set<number>();
  const out: PriceLevel[] = [];
  for (const level of levels) {
    if (level.side !== side) continue;
    if (seen.has(level.priceCents)) continue;
    seen.add(level.priceCents);
    out.push(level);
  }
  return out;
}

function normalizePosition(rawText: string | null): PositionState {
  if (!rawText) {
    return { detected: false, side: null, shares: null, avgPriceCents: null, note: null };
  }

  return {
    detected: true,
    side: /\bup\b/i.test(rawText) ? 'UP' : /\bdown\b/i.test(rawText) ? 'DOWN' : 'UNKNOWN',
    shares: parseQuantity(rawText),
    avgPriceCents: parseCents(rawText),
    note: rawText,
  };
}

function normalizeOpenOrder(rawText: string | null): OpenOrderState {
  if (!rawText) {
    return { detected: false, side: null, priceCents: null, shares: null, note: null };
  }

  return {
    detected: true,
    side: /\bup\b/i.test(rawText) ? 'UP' : /\bdown\b/i.test(rawText) ? 'DOWN' : 'UNKNOWN',
    priceCents: parseCents(rawText),
    shares: parseQuantity(rawText),
    note: rawText,
  };
}

function buildOrderBook(snapshot: RawMarketSnapshot): OrderBookSnapshot {
  const bids = dedupeByPrice(
    snapshot.orderBookBidRows
      .map((row) => parseLevel(row, 'bid'))
      .filter((row): row is PriceLevel => row !== null)
      .sort((left, right) => right.priceCents - left.priceCents)
      .slice(0, 12),
    'bid',
  );
  const asks = dedupeByPrice(
    snapshot.orderBookAskRows
      .map((row) => parseLevel(row, 'ask'))
      .filter((row): row is PriceLevel => row !== null)
      .sort((left, right) => left.priceCents - right.priceCents)
      .slice(0, 12),
    'ask',
  );

  const bestBid = bids[0] ?? (snapshot.bestBidText ? { priceCents: parseCents(snapshot.bestBidText) ?? 0, size: null, side: 'bid' as const } : null);
  const bestAsk = asks[0] ?? (snapshot.bestAskText ? { priceCents: parseCents(snapshot.bestAskText) ?? 0, size: null, side: 'ask' as const } : null);
  const spreadCents =
    bestBid && bestAsk && bestAsk.priceCents >= bestBid.priceCents
      ? bestAsk.priceCents - bestBid.priceCents
      : null;

  const totalBidSize = bids.reduce((sum, level) => sum + (level.size ?? 0), 0);
  const totalAskSize = asks.reduce((sum, level) => sum + (level.size ?? 0), 0);
  const imbalance =
    totalBidSize > 0 || totalAskSize > 0
      ? (totalBidSize - totalAskSize) / Math.max(1, totalBidSize + totalAskSize)
      : null;

  return {
    bestBid,
    bestAsk,
    bids,
    asks,
    spreadCents,
    imbalance,
  };
}

function buildOutcomeBook(
  bidRows: Array<{ label: string; priceText: string | null; sizeText: string | null }> | undefined,
  askRows: Array<{ label: string; priceText: string | null; sizeText: string | null }> | undefined,
  bestBidText: string | null | undefined,
  bestAskText: string | null | undefined,
): OutcomeBookSnapshot {
  const bids = dedupeByPrice(
    (bidRows ?? [])
      .map((row) => parseLevel(row, 'bid'))
      .filter((row): row is PriceLevel => row !== null)
      .sort((left, right) => right.priceCents - left.priceCents)
      .slice(0, 12),
    'bid',
  );
  const asks = dedupeByPrice(
    (askRows ?? [])
      .map((row) => parseLevel(row, 'ask'))
      .filter((row): row is PriceLevel => row !== null)
      .sort((left, right) => left.priceCents - right.priceCents)
      .slice(0, 12),
    'ask',
  );

  const bestBid =
    bids[0] ?? (bestBidText ? { priceCents: parseCents(bestBidText) ?? 0, size: null, side: 'bid' as const } : null);
  const bestAsk =
    asks[0] ?? (bestAskText ? { priceCents: parseCents(bestAskText) ?? 0, size: null, side: 'ask' as const } : null);
  const spreadCents =
    bestBid && bestAsk && bestAsk.priceCents >= bestBid.priceCents
      ? bestAsk.priceCents - bestBid.priceCents
      : null;

  return {
    asks,
    bestAsk,
    bestBid,
    bids,
    fillableBuyShares: bestAsk?.size ?? null,
    fillableSellShares: bestBid?.size ?? null,
    spreadCents,
  };
}

function buildRecentFills(snapshot: RawMarketSnapshot): RecentFill[] {
  return snapshot.recentTradeRows.slice(0, 40).map((row) => {
    const timestampIso = row.timestampText?.trim() || null;
    const timestampMs = timestampIso ? Date.parse(timestampIso) : Number.NaN;
    return {
      side: /\bbuy\b/i.test(row.sideText ?? row.label) ? 'buy' : /\bsell\b/i.test(row.sideText ?? row.label) ? 'sell' : 'unknown',
      outcome: row.outcomeText?.trim() || null,
      priceCents: parseCents(row.priceText ?? row.label),
      size: parseQuantity(row.sizeText ?? row.label),
      timestampIso,
      timestampMs: Number.isFinite(timestampMs) ? timestampMs : null,
      timestampLabel:
        row.timestampText?.match(/T(\d{2}:\d{2}:\d{2})/)?.[1] ??
        row.timestampText?.match(/\b\d{1,2}:\d{2}:\d{2}\b/)?.[0] ??
        row.timestampText?.match(/\b\d{1,2}:\d{2}\b/)?.[0] ??
        row.label.match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/)?.[0] ??
        null,
      usdValue: parseQuantity(row.usdValueText ?? null),
    };
  });
}

export function parseMarketState(snapshot: RawMarketSnapshot): MarketState {
  const orderBook = buildOrderBook(snapshot);
  const upBook = buildOutcomeBook(
    snapshot.upOrderBookBidRows ?? snapshot.orderBookBidRows,
    snapshot.upOrderBookAskRows ?? snapshot.orderBookAskRows,
    snapshot.upBestBidText ?? snapshot.bestBidText,
    snapshot.upBestAskText ?? snapshot.bestAskText,
  );
  const downBook = buildOutcomeBook(
    snapshot.downOrderBookBidRows,
    snapshot.downOrderBookAskRows,
    snapshot.downBestBidText,
    snapshot.downBestAskText,
  );
  const upPriceCents = parseCents(snapshot.upPriceText);
  const downPriceCents = parseCents(snapshot.downPriceText);
  const detectionStatus =
    snapshot.marketTitle && (upPriceCents !== null || downPriceCents !== null)
      ? 'ready'
      : snapshot.marketTitle || snapshot.sideLabels.length > 0
        ? 'partial'
        : 'unavailable';

  return {
    capturedAt: snapshot.capturedAt,
    pageUrl: snapshot.pageUrl,
    marketTitle: snapshot.marketTitle,
    timeRemainingText: snapshot.timerText,
    timeRemainingSeconds: parseCountdownToSeconds(snapshot.timerText),
    sideLabels: snapshot.sideLabels,
    upPriceCents,
    downPriceCents,
    bestBidCents: orderBook.bestBid?.priceCents ?? parseCents(snapshot.bestBidText),
    bestAskCents: orderBook.bestAsk?.priceCents ?? parseCents(snapshot.bestAskText),
    orderBook,
    outcomeBooks: {
      UP: upBook,
      DOWN: downBook,
    },
    outcomeQuotes: {
      UP: {
        bestAskCents: upBook.bestAsk?.priceCents ?? parseCents(snapshot.upBestAskText ?? null),
        bestBidCents: upBook.bestBid?.priceCents ?? parseCents(snapshot.upBestBidText ?? null),
        lastPriceCents: upPriceCents,
        spreadCents: upBook.spreadCents,
      },
      DOWN: {
        bestAskCents: downBook.bestAsk?.priceCents ?? parseCents(snapshot.downBestAskText ?? null),
        bestBidCents: downBook.bestBid?.priceCents ?? parseCents(snapshot.downBestBidText ?? null),
        lastPriceCents: downPriceCents,
        spreadCents: downBook.spreadCents,
      },
    },
    recentFills: buildRecentFills(snapshot),
    position: normalizePosition(snapshot.positionText),
    openOrder: normalizeOpenOrder(snapshot.openOrderText),
    detectionStatus,
    raw: snapshot,
  };
}
