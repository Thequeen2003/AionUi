import type { RawMarketSnapshot } from '../shared/types';

const DEFAULT_BRIDGE_BASE = 'http://127.0.0.1:44144';

export type BridgeOrderAction = 'buy' | 'sell';

const BRIDGE_SLUG_OVERRIDE_KEY = 'bofa-bridge-slug-override';

interface BridgeSnapshotPayload {
  capturedAt: number;
  marketTitle: string | null;
  marketSlug: string;
  timerText: string | null;
  sideLabels: string[];
  upPriceCents: number | null;
  downPriceCents: number | null;
  bestBidCents: number | null;
  bestAskCents: number | null;
  spreadCents: number | null;
  orderBook: {
    up: {
      bids: Array<{ priceCents: number; size: number | null }>;
      asks: Array<{ priceCents: number; size: number | null }>;
    };
    down: {
      bids: Array<{ priceCents: number; size: number | null }>;
      asks: Array<{ priceCents: number; size: number | null }>;
    };
  };
  position: {
    detected: boolean;
    side: string | null;
    shares: number | null;
    avgPriceCents: number | null;
    note: string | null;
  };
  openOrders: Array<{
    id: string | null;
    side: string | null;
    outcome: string | null;
    priceCents: number | null;
    shares: number | null;
    status: string | null;
  }>;
  recentTrades: Array<{
    outcome: string | null;
    priceCents: number | null;
    shares: number | null;
    side: string | null;
    timestamp: string | null;
    usdValue: number | null;
  }>;
  debugNotes: string[];
}

function centsText(value: number | null): string | null {
  return value === null ? null : `${value}¢`;
}

const GENERIC_PATH_SEGMENTS = new Set([
  'activity',
  'breaking',
  'event',
  'events',
  'leaderboard',
  'login',
  'market',
  'markets',
  'new',
  'portfolio',
  'profile',
  'search',
  'settings',
  'sports',
  'watchlist',
]);

export function inferSlugFromUrl(urlLike: string): string | null {
  let pathname = '';
  let searchParams: URLSearchParams | null = null;
  try {
    const parsed = new URL(urlLike);
    pathname = parsed.pathname;
    searchParams = parsed.searchParams;
  } catch {
    pathname = urlLike;
  }

  const slugFromQuery =
    searchParams?.get('slug') ?? searchParams?.get('market') ?? searchParams?.get('condition_id');
  if (slugFromQuery && /^[a-z0-9][a-z0-9_.-]{3,240}$/i.test(slugFromQuery.trim())) {
    return slugFromQuery.trim();
  }

  const parts = pathname.split('/').filter(Boolean);
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    if (/^(btc-updown-|will-|bitcoin-|btc-)/i.test(parts[index])) {
      return parts[index];
    }
  }

  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const seg = parts[index];
    if (!seg || GENERIC_PATH_SEGMENTS.has(seg.toLowerCase())) continue;
    if (/^[a-z0-9][a-z0-9_.-]{4,240}$/i.test(seg)) {
      return seg;
    }
  }

  return null;
}

export function inferSlugFromLocation(): string | null {
  return inferSlugFromUrl(window.location.href);
}

export function getBridgeSlugOverride(): string | null {
  try {
    const raw = localStorage.getItem(BRIDGE_SLUG_OVERRIDE_KEY);
    const trimmed = String(raw ?? '').trim();
    return trimmed ? trimmed : null;
  } catch {
    return null;
  }
}

export function setBridgeSlugOverride(next: string): void {
  try {
    const trimmed = next.trim();
    if (!trimmed) {
      localStorage.removeItem(BRIDGE_SLUG_OVERRIDE_KEY);
    } else {
      localStorage.setItem(BRIDGE_SLUG_OVERRIDE_KEY, trimmed);
    }
  } catch {
    /* ignore */
  }
}

export function resolveBridgeSlug(explicit: string | null | undefined): string | null {
  return explicit ?? getBridgeSlugOverride() ?? inferSlugFromLocation();
}

export async function fetchBridgeSnapshot(slug = inferSlugFromLocation()): Promise<RawMarketSnapshot | null> {
  const resolvedSlug = resolveBridgeSlug(slug);
  if (!resolvedSlug) {
    console.info('[bofa] Bridge skipped: could not infer market slug from this URL. Using DOM snapshot.');
    return null;
  }

  const url = `${DEFAULT_BRIDGE_BASE}/snapshot?slug=${encodeURIComponent(resolvedSlug)}`;

  try {
    const response = await fetch(url);
    if (!response.ok) {
      let bodyHint = '';
      try {
        const text = await response.text();
        if (text.trim()) {
          bodyHint = text.length > 180 ? `${text.slice(0, 180)}…` : text;
        }
      } catch {
        /* ignore body read errors */
      }
      console.info(
        `[bofa] Bridge snapshot HTTP ${response.status} (slug=${resolvedSlug}). ${
          bodyHint ? `Response: ${bodyHint}` : 'Start the bridge: npm run bridge (see extension README).'
        } Falling back to page DOM.`,
      );
      return null;
    }

    const payload = (await response.json()) as BridgeSnapshotPayload;
    const firstOpenOrder = payload.openOrders[0] ?? null;

    return {
      capturedAt: payload.capturedAt,
      pageUrl: window.location.href,
      marketTitle: payload.marketTitle,
      timerText: payload.timerText,
      sideLabels: payload.sideLabels,
      visibleTexts: [],
      upPriceText: centsText(payload.upPriceCents),
      downPriceText: centsText(payload.downPriceCents),
      bestBidText: centsText(payload.bestBidCents),
      bestAskText: centsText(payload.bestAskCents),
      orderBookBidRows: payload.orderBook.up.bids.map((level) => ({
        label: `Bid ${level.priceCents}¢ ${level.size ?? 'n/a'} shares`,
        priceText: centsText(level.priceCents),
        sizeText: level.size === null ? null : `${level.size} shares`,
      })),
      orderBookAskRows: payload.orderBook.up.asks.map((level) => ({
        label: `Ask ${level.priceCents}¢ ${level.size ?? 'n/a'} shares`,
        priceText: centsText(level.priceCents),
        sizeText: level.size === null ? null : `${level.size} shares`,
      })),
      upOrderBookBidRows: payload.orderBook.up.bids.map((level) => ({
        label: `Up bid ${level.priceCents}¢ ${level.size ?? 'n/a'} shares`,
        priceText: centsText(level.priceCents),
        sizeText: level.size === null ? null : `${level.size} shares`,
      })),
      upOrderBookAskRows: payload.orderBook.up.asks.map((level) => ({
        label: `Up ask ${level.priceCents}¢ ${level.size ?? 'n/a'} shares`,
        priceText: centsText(level.priceCents),
        sizeText: level.size === null ? null : `${level.size} shares`,
      })),
      downOrderBookBidRows: payload.orderBook.down.bids.map((level) => ({
        label: `Down bid ${level.priceCents}¢ ${level.size ?? 'n/a'} shares`,
        priceText: centsText(level.priceCents),
        sizeText: level.size === null ? null : `${level.size} shares`,
      })),
      downOrderBookAskRows: payload.orderBook.down.asks.map((level) => ({
        label: `Down ask ${level.priceCents}¢ ${level.size ?? 'n/a'} shares`,
        priceText: centsText(level.priceCents),
        sizeText: level.size === null ? null : `${level.size} shares`,
      })),
      upBestBidText: centsText(payload.orderBook.up.bids[0]?.priceCents ?? null),
      upBestAskText: centsText(payload.orderBook.up.asks[0]?.priceCents ?? null),
      downBestBidText: centsText(payload.orderBook.down.bids[0]?.priceCents ?? null),
      downBestAskText: centsText(payload.orderBook.down.asks[0]?.priceCents ?? null),
      recentTradeRows: payload.recentTrades.map((trade) => ({
        label: [trade.timestamp, trade.side, trade.outcome].filter(Boolean).join(' · ') || 'Trade',
        priceText: centsText(trade.priceCents),
        sizeText: trade.shares === null ? null : `${trade.shares} shares`,
        sideText: trade.side,
        outcomeText: trade.outcome,
        timestampText: trade.timestamp,
        usdValueText: trade.usdValue === null ? null : `$${trade.usdValue}`,
      })),
      positionText: payload.position.detected
        ? `Position ${payload.position.side ?? 'Unknown'} ${payload.position.shares ?? 'n/a'} shares avg ${centsText(payload.position.avgPriceCents) ?? 'n/a'}`
        : null,
      openOrderText: firstOpenOrder
        ? `Open order ${firstOpenOrder.outcome ?? 'Unknown'} ${centsText(firstOpenOrder.priceCents) ?? 'n/a'} ${firstOpenOrder.shares ?? 'n/a'} shares`
        : null,
      debugNotes: [...payload.debugNotes, `source=bridge`, `slug=${payload.marketSlug}`],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.info(
      `[bofa] Bridge unreachable (${message}). Expected ${DEFAULT_BRIDGE_BASE} — run \`npm run bridge\` from the extension folder. Using page DOM.`,
    );
    return null;
  }
}

function inferOutcomeLabel(sideLabels: string[], side: 'UP' | 'DOWN'): string {
  const lower = sideLabels.map((s) => String(s));
  const want = side.toLowerCase();
  const matched =
    lower.find((s) => s.trim().toLowerCase() === want) ??
    lower.find((s) => s.trim().toLowerCase().startsWith(want)) ??
    null;
  if (matched) return matched;
  return sideLabels[side === 'UP' ? 0 : 1] ?? side;
}

export async function placeBridgeLimitOrder(args: {
  slug?: string | null;
  sideLabels: string[];
  side: 'UP' | 'DOWN';
  action: BridgeOrderAction;
  priceCents: number;
  shares: number;
}): Promise<
  | {
      ok: true;
      request?: {
        action?: string;
        outcome?: string;
        priceCents?: number;
        shares?: number;
        slug?: string;
      };
      result?: unknown;
    }
  | { ok: false; error: string }
> {
  const slug = resolveBridgeSlug(args.slug);
  if (!slug) return { ok: false, error: 'missing-slug' };

  const outcome = inferOutcomeLabel(args.sideLabels, args.side);
  const url = `${DEFAULT_BRIDGE_BASE}/order`;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug,
        outcome,
        action: args.action,
        priceCents: args.priceCents,
        shares: args.shares,
      }),
    });

    if (!response.ok) {
      let hint = '';
      try {
        hint = (await response.text()).trim();
      } catch {
        /* ignore */
      }
      return {
        ok: false,
        error: hint ? `bridge_http_${response.status}:${hint}` : `bridge_http_${response.status}`,
      };
    }

    return (await response.json()) as {
      ok: true;
      request?: {
        action?: string;
        outcome?: string;
        priceCents?: number;
        shares?: number;
        slug?: string;
      };
      result?: unknown;
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `bridge_unreachable:${message}` };
  }
}
