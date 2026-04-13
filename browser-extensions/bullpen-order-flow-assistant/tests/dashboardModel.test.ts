import { describe, expect, it } from 'vitest';
import { formatCompactShares, groupRecentFillsBySecond, readSlugFromDashboardUrl } from '../src/dashboard/model';
import type { RecentFill } from '../src/shared/types';

function fill(overrides: Partial<RecentFill> = {}): RecentFill {
  return {
    outcome: 'Yes',
    priceCents: 70,
    side: 'buy',
    size: 10,
    timestampIso: '2026-04-13T12:36:29+00:00',
    timestampLabel: '12:36:29',
    timestampMs: Date.parse('2026-04-13T12:36:29+00:00'),
    usdValue: 7,
    ...overrides,
  };
}

describe('dashboard model helpers', () => {
  it('reads slug from dashboard query string', () => {
    expect(readSlugFromDashboardUrl('chrome-extension://id/dashboard.html?slug=btc-updown-5m-123')).toBe('btc-updown-5m-123');
    expect(readSlugFromDashboardUrl('chrome-extension://id/dashboard.html')).toBeNull();
  });

  it('groups fills by second and totals buys and sells separately', () => {
    const buckets = groupRecentFillsBySecond([
      fill(),
      fill({ side: 'sell', size: 4, timestampIso: '2026-04-13T12:36:29+00:00', timestampMs: Date.parse('2026-04-13T12:36:29+00:00') }),
      fill({ size: 6, timestampIso: '2026-04-13T12:36:28+00:00', timestampLabel: '12:36:28', timestampMs: Date.parse('2026-04-13T12:36:28+00:00') }),
    ]);

    expect(buckets).toHaveLength(2);
    expect(buckets[0]?.buyShares).toBe(10);
    expect(buckets[0]?.sellShares).toBe(4);
    expect(buckets[0]?.prints).toHaveLength(2);
  });

  it('formats compact share values for dashboard chips', () => {
    expect(formatCompactShares(4.125)).toBe('4.13');
    expect(formatCompactShares(12.456)).toBe('12.5');
    expect(formatCompactShares(123.99)).toBe('124');
  });
});
