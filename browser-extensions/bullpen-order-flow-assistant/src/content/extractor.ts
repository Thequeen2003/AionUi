import type { RawMarketSnapshot } from '../shared/types';

function cleanText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function isVisible(element: Element): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
}

function collectVisibleText(root: ParentNode = document): string[] {
  const items: string[] = [];
  for (const node of root.querySelectorAll('h1,h2,h3,h4,h5,h6,button,[role="button"],[role="row"],[role="listitem"],span,div,p,td,th')) {
    if (!isVisible(node)) continue;
    const text = cleanText(node.textContent);
    if (text.length > 180) continue;
    if (!text) continue;
    items.push(text);
  }
  return [...new Set(items)].slice(0, 500);
}

function findFirstMatchingText(lines: string[], patterns: RegExp[]): string | null {
  for (const line of lines) {
    if (patterns.some((pattern) => pattern.test(line))) {
      return line;
    }
  }
  return null;
}

function scoreOrderBookRow(text: string): boolean {
  return /\b\d{1,3}(?:\.\d+)?\s*(?:¢|c)(?![a-z0-9])/i.test(text) && /\b\d[\d,]*(?:\.\d+)?\s*(?:shares?|sh|contracts?)\b/i.test(text);
}

function extractRowsFromContainers(containers: Element[]): Array<{ label: string; priceText: string | null; sizeText: string | null }> {
  const rows: Array<{ label: string; priceText: string | null; sizeText: string | null }> = [];
  for (const container of containers) {
    if (!isVisible(container)) continue;
    const text = cleanText(container.textContent);
    if (!text || !scoreOrderBookRow(text)) continue;
    const priceText = text.match(/\b\d{1,3}(?:\.\d+)?\s*(?:¢|c)(?![a-z0-9])/i)?.[0] ?? null;
    const sizeText = text.match(/\b\d[\d,]*(?:\.\d+)?\s*(?:shares?|sh|contracts?)\b/i)?.[0] ?? null;
    rows.push({ label: text, priceText, sizeText });
  }
  return rows.slice(0, 80);
}

function extractRowsFromSections(sections: Element[]): Array<{ label: string; priceText: string | null; sizeText: string | null }> {
  const candidates: Element[] = [];
  for (const section of sections) {
    const within = Array.from(section.querySelectorAll('[role="row"], li, tr, [role="listitem"]'));
    if (within.length > 0) {
      candidates.push(...within);
    } else {
      candidates.push(...Array.from(section.querySelectorAll('div,span,p')).slice(0, 120));
    }
  }
  return extractRowsFromContainers(candidates);
}

function findMarketTitle(lines: string[]): string | null {
  return (
    findFirstMatchingText(lines, [/bitcoin/i, /bullpen/i, /up or down/i, /\bwill\b/i]) ??
    lines.find((line) => line.length > 20) ??
    null
  );
}

function findPriceForSide(lines: string[], side: 'up' | 'down'): string | null {
  const direct = lines.find((line) => new RegExp(`\\b${side}\\b`, 'i').test(line) && /\b\d+(?:\.\d+)?\s*(?:¢|c|%)/i.test(line));
  return direct?.match(/\b\d+(?:\.\d+)?\s*(?:¢|c|%)/i)?.[0] ?? null;
}

function extractBestQuote(lines: string[], kind: 'bid' | 'ask'): string | null {
  const line = lines.find((entry) => new RegExp(`best\\s+${kind}|\\b${kind}\\b`, 'i').test(entry) && /\b\d+(?:\.\d+)?\s*(?:¢|c|%)/i.test(entry));
  return line?.match(/\b\d+(?:\.\d+)?\s*(?:¢|c|%)/i)?.[0] ?? null;
}

export function extractMarketSnapshot(root: Document | ShadowRoot = document): RawMarketSnapshot {
  const visibleTexts = collectVisibleText(root);
  const title = findMarketTitle(visibleTexts);
  const timerText = findFirstMatchingText(visibleTexts, [
    /\b\d{1,2}:\d{2}\b/,
    /\b\d+\s*m(?:in(?:ute)?s?)?\b/i,
    /\b\d+\s*s(?:ec(?:ond)?s?)?\b/i,
    /\btime remaining\b/i,
  ]);
  const sideLabels = visibleTexts
    .filter((line) => /\b(?:up|down|yes|no)\b/i.test(line))
    .slice(0, 6);

  const bidSections = Array.from(root.querySelectorAll('[data-side*="bid" i], [aria-label*="bid" i], [class*="bid" i], [data-testid*="bid" i]'));
  const askSections = Array.from(root.querySelectorAll('[data-side*="ask" i], [aria-label*="ask" i], [class*="ask" i], [data-testid*="ask" i]'));
  const tradeSections = Array.from(root.querySelectorAll('[data-testid*="trade" i], [class*="trade" i], [aria-label*="trade" i]'));

  const debugNotes: string[] = [];
  if (!title) debugNotes.push('Market title not confidently detected');
  if (!timerText) debugNotes.push('Countdown not confidently detected');
  const hasSemanticBook = bidSections.length > 0 || askSections.length > 0;
  if (!hasSemanticBook) debugNotes.push('Order book sections not detected; DOM book extraction disabled to avoid junk');

  return {
    capturedAt: Date.now(),
    pageUrl: location.href,
    marketTitle: title,
    timerText,
    sideLabels,
    visibleTexts,
    upPriceText: findPriceForSide(visibleTexts, 'up'),
    downPriceText: findPriceForSide(visibleTexts, 'down'),
    bestBidText: extractBestQuote(visibleTexts, 'bid'),
    bestAskText: extractBestQuote(visibleTexts, 'ask'),
    orderBookBidRows: hasSemanticBook ? extractRowsFromSections(bidSections) : [],
    orderBookAskRows: hasSemanticBook ? extractRowsFromSections(askSections) : [],
    recentTradeRows: extractRowsFromContainers(tradeSections.flatMap((sec) => Array.from(sec.querySelectorAll('[role="row"], li, tr, [role="listitem"]')))),
    positionText: findFirstMatchingText(visibleTexts, [/\bposition\b/i, /\bshares\b/i, /\byou own\b/i]),
    openOrderText: findFirstMatchingText(visibleTexts, [/\bopen order\b/i, /\border\b/i, /\bworking\b/i]),
    debugNotes,
  };
}
