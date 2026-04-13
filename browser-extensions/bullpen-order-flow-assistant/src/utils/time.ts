export function parseCountdownToSeconds(input: string | null): number | null {
  if (!input) return null;
  const normalized = input.toLowerCase();
  const match = normalized.match(/(?:(\d+)\s*m(?:in(?:ute)?s?)?)?\s*(?:(\d+)\s*s(?:ec(?:ond)?s?)?)?/);
  if (match && (match[1] || match[2])) {
    return (Number.parseInt(match[1] ?? '0', 10) * 60) + Number.parseInt(match[2] ?? '0', 10);
  }
  const colon = normalized.match(/\b(\d{1,2}):(\d{2})\b/);
  if (colon) {
    return Number.parseInt(colon[1], 10) * 60 + Number.parseInt(colon[2], 10);
  }
  return null;
}

export function formatRelativeTime(timestamp: number): string {
  const delta = Math.max(0, Date.now() - timestamp);
  if (delta < 1000) return 'just now';
  if (delta < 60_000) return `${Math.round(delta / 1000)}s ago`;
  return `${Math.round(delta / 60_000)}m ago`;
}
