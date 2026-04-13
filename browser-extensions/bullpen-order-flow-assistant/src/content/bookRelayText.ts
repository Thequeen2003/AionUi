import type { OutcomeBookTranslation } from '../shared/types';
import { formatCents } from '../utils/format';

function ladderLines(label: string, rows: Array<{ priceCents: number; shares: number; cumulative: number }>): string[] {
  if (rows.length === 0) return [`${label}: no visible rungs in this snapshot`];
  const last = rows[rows.length - 1];
  const lines = rows.map((row) => `  ${formatCents(row.priceCents)} — ${row.shares} sh (cum ${row.cumulative})`);
  lines.push(`  Total through ${formatCents(last.priceCents)}: ${last.cumulative} sh`);
  return [`${label}:`, ...lines];
}

/**
 * Plain text relay: visible ladder only, then interpretation from the same numbers (no scenarios).
 */
export function formatOutcomeBookRelay(outcome: OutcomeBookTranslation): string {
  const fb = outcome.fullBook;
  const disp =
    outcome.displayPriceCents !== null ? formatCents(outcome.displayPriceCents) : '—';
  const side = outcome.side;
  const blocks: string[] = [
    `${side} (display ${disp})`,
    '',
    `Buyable ${side}: sellers willing to sell to you at these resting asks.`,
    ...ladderLines('Resting asks', fb.entryLadder),
    '',
    `Sellable ${side}: buyers willing to buy from you at these resting bids.`,
    ...ladderLines('Resting bids', fb.exitLadder),
    '',
    'From this snapshot:',
  ];
  for (const note of fb.pathNotes) {
    blocks.push(`- ${note}`);
  }
  if (outcome.offDisplaySummary) {
    blocks.push(`- ${outcome.offDisplaySummary}`);
  }
  blocks.push(`- Touch read: ${outcome.meaningLine}`);
  return blocks.join('\n');
}

export function formatBothSidesRelay(up: OutcomeBookTranslation, down: OutcomeBookTranslation): string {
  return ['DISPLAY', `UP ${up.displayPriceCents !== null ? formatCents(up.displayPriceCents) : '—'} / DOWN ${down.displayPriceCents !== null ? formatCents(down.displayPriceCents) : '—'}`, '', formatOutcomeBookRelay(up), '', '---', '', formatOutcomeBookRelay(down)].join('\n');
}
