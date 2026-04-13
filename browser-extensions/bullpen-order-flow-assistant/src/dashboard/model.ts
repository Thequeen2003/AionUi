import type { RecentFill } from '../shared/types';

export interface DashboardTapeBucket {
  buyShares: number;
  prints: RecentFill[];
  secondKey: string;
  secondLabel: string;
  sellShares: number;
}

export function readSlugFromDashboardUrl(urlLike: string): string | null {
  try {
    const url = new URL(urlLike);
    const slug = url.searchParams.get('slug')?.trim() ?? '';
    return slug || null;
  } catch {
    return null;
  }
}

export function formatCompactShares(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (Math.abs(value) >= 100) return `${Math.round(value)}`;
  if (Math.abs(value) >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

export function groupRecentFillsBySecond(fills: RecentFill[]): DashboardTapeBucket[] {
  const grouped = new Map<string, DashboardTapeBucket>();

  const sorted = [...fills]
    .filter((fill) => fill.timestampMs !== null || fill.timestampLabel !== null)
    .sort((left, right) => (right.timestampMs ?? 0) - (left.timestampMs ?? 0));

  for (const fill of sorted.slice(0, 80)) {
    const secondMs =
      fill.timestampMs === null ? null : Math.floor(fill.timestampMs / 1000) * 1000;
    const secondKey =
      secondMs !== null ? String(secondMs) : fill.timestampIso ?? fill.timestampLabel ?? 'unknown';
    const secondLabel =
      secondMs !== null
        ? new Date(secondMs).toLocaleTimeString([], {
            hour: '2-digit',
            hour12: false,
            minute: '2-digit',
            second: '2-digit',
          })
        : fill.timestampLabel ?? 'Unknown';

    const bucket = grouped.get(secondKey) ?? {
      buyShares: 0,
      prints: [],
      secondKey,
      secondLabel,
      sellShares: 0,
    };

    if (fill.side === 'buy') bucket.buyShares += fill.size ?? 0;
    if (fill.side === 'sell') bucket.sellShares += fill.size ?? 0;
    bucket.prints.push(fill);
    grouped.set(secondKey, bucket);
  }

  return [...grouped.values()].slice(0, 18);
}
