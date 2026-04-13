import type { AssistantState, DirectionalPressureState, MarketEvent, MarketState, RawMarketSnapshot, SignalState } from '../shared/types';
import { clampEventList } from '../utils/format';
import { analyzeMarket, buildEvents, deriveDirectionalPressure, deriveSignal, trimHistory } from './analytics';
import { mockSnapshots } from './mockData';
import { parseMarketState } from './parser';

type Listener = (state: AssistantState) => void;

const STORAGE_KEYS = {
  debugMode: 'bullpen-order-flow-assistant:debug',
  mockMode: 'bullpen-order-flow-assistant:mock',
};

function readBooleanStorage(key: string): boolean {
  return window.localStorage.getItem(key) === '1';
}

export class AssistantStore {
  private readonly listeners = new Set<Listener>();
  private history: MarketState[] = [];
  private events: MarketEvent[] = [];
  private signal: SignalState | null = null;
  private mockIndex = 0;
  private directionalPressure: DirectionalPressureState | null = null;
  debugMode = readBooleanStorage(STORAGE_KEYS.debugMode);
  mockMode = readBooleanStorage(STORAGE_KEYS.mockMode);

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    const current = this.getState();
    if (current) listener(current);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setDebugMode(next: boolean): void {
    this.debugMode = next;
    window.localStorage.setItem(STORAGE_KEYS.debugMode, next ? '1' : '0');
    this.emit();
  }

  setMockMode(next: boolean): void {
    this.mockMode = next;
    window.localStorage.setItem(STORAGE_KEYS.mockMode, next ? '1' : '0');
    this.mockIndex = 0;
    this.directionalPressure = null;
    this.emit();
  }

  nextMockSnapshot(): RawMarketSnapshot {
    const snapshot = mockSnapshots[this.mockIndex % mockSnapshots.length];
    this.mockIndex += 1;
    return {
      ...snapshot,
      capturedAt: Date.now(),
    };
  }

  push(rawSnapshot: RawMarketSnapshot): void {
    const parsed = parseMarketState(rawSnapshot);
    this.history = trimHistory([...this.history, parsed]);
    const analytics = analyzeMarket(this.history);
    const nextSignal = deriveSignal(parsed, analytics);
    this.events = clampEventList(
      [...this.events, ...buildEvents(this.history, this.signal, nextSignal)],
      80,
    );
    this.signal = nextSignal;
    this.directionalPressure = deriveDirectionalPressure(this.history);

    this.emit();
  }

  getState(): AssistantState | null {
    const market = this.history[this.history.length - 1];
    if (!market || !this.signal) return null;
    const analytics = analyzeMarket(this.history);
    const pressure: DirectionalPressureState = {
      ...(this.directionalPressure ?? deriveDirectionalPressure(this.history)),
      secondsUntilRefresh: 0,
    };
    return {
      market,
      analytics,
      signal: this.signal,
      directionalPressure: pressure,
      events: [...this.events].reverse(),
      lastUpdatedAt: market.capturedAt,
      debugMode: this.debugMode,
      mockMode: this.mockMode,
      recentUpPrices: this.history
        .map((item) => item.upPriceCents)
        .filter((value): value is number => value !== null)
        .slice(-18),
    };
  }

  copyRawSnapshot(): string {
    const market = this.history[this.history.length - 1];
    return JSON.stringify(market?.raw ?? null, null, 2);
  }

  private emit(): void {
    const state = this.getState();
    if (!state) return;
    for (const listener of this.listeners) {
      listener(state);
    }
  }
}
