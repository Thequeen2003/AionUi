export function parseCents(value: string | null): number | null {
  if (!value) return null;
  const cleaned = value.replace(/,/g, '').trim();
  const centsMatch = cleaned.match(/(\d{1,3}(?:\.\d+)?)\s*(?:¢|c)(?![a-z0-9])/i);
  if (centsMatch) {
    const cents = Math.round(Number.parseFloat(centsMatch[1]));
    return cents >= 0 && cents <= 100 ? cents : null;
  }
  const plainMatch = cleaned.match(/^\s*(\d{1,2})\s*$/);
  if (plainMatch) {
    const cents = Number.parseInt(plainMatch[1], 10);
    return cents >= 0 && cents <= 100 ? cents : null;
  }
  const decimalMatch = cleaned.match(/\b(0(?:\.\d+)?|1(?:\.0+)?)\b/);
  if (decimalMatch) return Math.round(Number.parseFloat(decimalMatch[1]) * 100);
  return null;
}

export function parseQuantity(value: string | null): number | null {
  if (!value) return null;
  const cleaned = value.replace(/,/g, '').trim();
  const match = cleaned.match(/(\d+(?:\.\d+)?)/);
  return match ? Number.parseFloat(match[1]) : null;
}

export function formatCents(value: number | null): string {
  return value === null ? 'Data unavailable' : `${value}¢`;
}

export function clampEventList<T>(items: T[], limit: number): T[] {
  return items.slice(Math.max(0, items.length - limit));
}
