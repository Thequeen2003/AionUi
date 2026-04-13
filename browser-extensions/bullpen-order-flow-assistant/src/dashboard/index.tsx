import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import dashboardStyles from './styles.css?inline';
import { askBridgeAssistant, bridgeHealthUrl, loadAssistantBridgeConfig, type AssistantBridgeConfig, type BridgeAssistantReply } from '../content/assistantClient';
import { fetchBridgeSnapshot, inferSlugFromUrl } from '../content/bridgeClient';
import { AssistantStore } from '../content/store';
import type { AssistantState, PriceLevel, TradeCheckSide } from '../shared/types';
import { formatCents } from '../utils/format';
import { formatRelativeTime } from '../utils/time';
import { formatCompactShares, groupRecentFillsBySecond, readSlugFromDashboardUrl } from './model';

const POLL_MS = 250;

function levelWidth(level: PriceLevel, levels: PriceLevel[]): number {
  const max = Math.max(...levels.map((item) => item.size ?? 0), 1);
  return Math.max(12, Math.round(((level.size ?? 0) / max) * 100));
}

function printLine(fill: AssistantState['market']['recentFills'][number]): string {
  const side = fill.side === 'buy' ? 'BUY' : fill.side === 'sell' ? 'SELL' : 'PRINT';
  const outcome = fill.outcome ? ` ${fill.outcome.toUpperCase()}` : '';
  const shares = fill.size !== null ? `${formatCompactShares(fill.size)} sh` : 'n/a';
  const price = fill.priceCents !== null ? ` @ ${formatCents(fill.priceCents)}` : '';
  const usd = fill.usdValue !== null ? ` · $${fill.usdValue.toFixed(2)}` : '';
  return `${side}${outcome} ${shares}${price}${usd}`;
}

function openCurrentPage(): void {
  window.open('https://app.bullpen.fi/', '_blank', 'noopener,noreferrer');
}

function LadderBlock({
  levels,
  title,
  tone,
}: {
  levels: PriceLevel[];
  title: string;
  tone: 'ask' | 'bid';
}): React.ReactElement {
  if (levels.length === 0) {
    return (
      <div className="bofd-book-block">
        <h3 className="bofd-book-title">{title}</h3>
        <div className="bofd-empty">No visible levels</div>
      </div>
    );
  }

  return (
    <div className="bofd-book-block">
      <h3 className="bofd-book-title">{title}</h3>
      <div className="bofd-ladder-list">
        {levels.slice(0, 8).map((level) => (
          <div className="bofd-ladder-row" key={`${title}-${level.priceCents}-${level.size ?? 'na'}`}>
            <span className="bofd-mono">{formatCents(level.priceCents)}</span>
            <div className="bofd-ladder-bar-wrap">
              <div
                className={`bofd-ladder-bar ${tone}`}
                style={{ width: `${levelWidth(level, levels)}%` }}
              />
            </div>
            <span className="bofd-mono">{level.size ?? '—'} sh</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function App(): React.ReactElement {
  const store = useMemo(() => new AssistantStore(), []);
  const [state, setState] = useState<AssistantState | null>(null);
  const [slugInput, setSlugInput] = useState(() => readSlugFromDashboardUrl(window.location.href) ?? '');
  const [trackedSlug, setTrackedSlug] = useState(() => readSlugFromDashboardUrl(window.location.href) ?? '');
  const [bridgeHealth, setBridgeHealth] = useState('—');
  const [assistantConfig] = useState<AssistantBridgeConfig>(loadAssistantBridgeConfig);
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<Array<{
    id: string;
    meta?: string;
    role: 'assistant' | 'user';
    text: string;
    title?: string;
  }>>([]);
  const [assistantPending, setAssistantPending] = useState(false);

  useEffect(() => store.subscribe(setState), [store]);

  useEffect(() => {
    const run = async (): Promise<void> => {
      try {
        const res = await fetch(bridgeHealthUrl(assistantConfig));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as { assistant?: unknown; model?: unknown };
        const assistant = String(json.assistant ?? 'unknown');
        const model = json.model ? String(json.model) : '';
        setBridgeHealth(model ? `${assistant} · ${model}` : assistant);
      } catch {
        setBridgeHealth('offline');
      }
    };
    void run();
  }, [assistantConfig]);

  useEffect(() => {
    let destroyed = false;
    let timer = 0;

    const run = async (): Promise<void> => {
      if (destroyed) return;
      if (!trackedSlug) {
        timer = window.setTimeout(() => {
          void run();
        }, POLL_MS);
        return;
      }

      try {
        const snapshot = await fetchBridgeSnapshot(trackedSlug);
        if (snapshot) {
          store.push(snapshot);
        }
      } catch (error) {
        console.warn('[bofd] poll failed', error);
      }

      timer = window.setTimeout(() => {
        void run();
      }, POLL_MS);
    };

    void run();
    return () => {
      destroyed = true;
      window.clearTimeout(timer);
    };
  }, [store, trackedSlug]);

  const tapeBuckets = useMemo(
    () => groupRecentFillsBySecond(state?.market.recentFills ?? []),
    [state?.market.recentFills],
  );

  const submitQuestion = async (): Promise<void> => {
    if (!state || !question.trim()) return;
    const trimmed = question.trim();
    const baseId = `${Date.now()}`;
    setAssistantPending(true);
    setMessages((current) => [
      { id: `${baseId}-user`, role: 'user', text: trimmed },
      ...current.slice(0, 5),
    ]);
    setQuestion('');

    let reply: BridgeAssistantReply;
    try {
      reply = await askBridgeAssistant(state, trimmed, assistantConfig);
    } finally {
      setAssistantPending(false);
    }

    const meta = [
      reply.provider,
      reply.groundedOn?.marketTitle ? `grounded on ${reply.groundedOn.marketTitle}` : null,
    ]
      .filter(Boolean)
      .join(' • ');

    setMessages((current) => [
      { id: `${baseId}-assistant`, role: 'assistant', text: reply.answer, title: reply.title, meta },
      ...current,
    ]);
  };

  const trackedLabel =
    trackedSlug || inferSlugFromUrl(state?.market.pageUrl ?? '') || 'Enter a market slug to start';

  return (
    <div className="bofd-app">
      <div className="bofd-wrap">
        <header className="bofd-top">
          <div>
            <h1 className="bofd-title">Bullpen Flow Dashboard</h1>
            <p className="bofd-sub">
              Companion dashboard for the browser extension. It shares the same Bullpen bridge, assistant config, and market slug, but gives you a much wider space for tape, ladders, pressure, and assistant answers.
            </p>
          </div>
          <div className="bofd-top-actions">
            <button className="bofd-button" type="button" onClick={openCurrentPage}>
              Open Bullpen
            </button>
          </div>
        </header>

        <section className="bofd-card">
          <div className="bofd-card-title">Tracking</div>
          <div className="bofd-toolbar">
            <input
              className="bofd-input"
              placeholder="btc-updown-5m-1773976200"
              type="text"
              value={slugInput}
              onChange={(event) => {
                setSlugInput(event.target.value);
              }}
            />
            <button
              className="bofd-button"
              type="button"
              onClick={() => {
                const next = slugInput.trim();
                setTrackedSlug(next);
                const url = new URL(window.location.href);
                if (next) url.searchParams.set('slug', next);
                else url.searchParams.delete('slug');
                window.history.replaceState(null, '', url.toString());
              }}
            >
              Track market
            </button>
            <button
              className="bofd-button"
              type="button"
              onClick={() => {
                if (!trackedSlug) return;
                void (async () => {
                  const snapshot = await fetchBridgeSnapshot(trackedSlug);
                  if (snapshot) store.push(snapshot);
                })();
              }}
            >
              Refresh
            </button>
          </div>
          <div className="bofd-row">
            <span>Current slug</span>
            <span className="bofd-mono">{trackedLabel}</span>
          </div>
          <div className="bofd-row">
            <span>Bridge assistant</span>
            <span className="bofd-mono">{bridgeHealth}</span>
          </div>
          <div className="bofd-row">
            <span>Last update</span>
            <span>{state ? formatRelativeTime(state.lastUpdatedAt) : 'Waiting for snapshot…'}</span>
          </div>
        </section>

        {!state ? (
          <section className="bofd-card">
            <div className="bofd-card-title">Status</div>
            <div className="bofd-empty">
              Start the bridge with `npm run bridge`, then enter a market slug above. This dashboard reads the same bridge used by the in-page extension.
            </div>
          </section>
        ) : (
          <div className="bofd-grid">
            <main className="bofd-main">
              <section className="bofd-card">
                <div className="bofd-card-title">Overview</div>
                <p className="bofd-market-line">{state.market.marketTitle ?? trackedLabel}</p>
                <div className="bofd-kv-grid">
                  <div className="bofd-kv">
                    <div className="bofd-kv-label">UP</div>
                    <div className="bofd-kv-value up">{formatCents(state.market.upPriceCents)}</div>
                  </div>
                  <div className="bofd-kv">
                    <div className="bofd-kv-label">DOWN</div>
                    <div className="bofd-kv-value down">{formatCents(state.market.downPriceCents)}</div>
                  </div>
                  <div className="bofd-kv">
                    <div className="bofd-kv-label">Best Bid / Ask</div>
                    <div className="bofd-kv-value bofd-mono">{formatCents(state.market.bestBidCents)} / {formatCents(state.market.bestAskCents)}</div>
                    <div className="bofd-kv-sub">Spread {state.analytics.spreadCents ?? '—'}¢</div>
                  </div>
                  <div className="bofd-kv">
                    <div className="bofd-kv-label">Signal</div>
                    <div className="bofd-kv-value">{state.signal.kind.replaceAll('_', ' ')}</div>
                    <div className="bofd-kv-sub">{state.signal.confidence} confidence</div>
                  </div>
                </div>
              </section>

              <section className="bofd-card">
                <div className="bofd-card-title">Pressure</div>
                <p className="bofd-flow-line">{state.directionalPressure.reason}</p>
                <div className="bofd-row">
                  <span>Market pressure</span>
                  <span className="bofd-mono">{state.directionalPressure.marketPressure}</span>
                </div>
                <div className="bofd-row">
                  <span>Share pressure</span>
                  <span className="bofd-mono">{state.directionalPressure.sharePressure}</span>
                </div>
                <div className="bofd-row">
                  <span>Signal reason</span>
                  <span>{state.signal.reason}</span>
                </div>
              </section>

              <section className="bofd-card">
                <div className="bofd-card-title">UP / DOWN Ladders</div>
                <div className="bofd-dual" style={{ marginBottom: '16px' }}>
                  <LadderBlock levels={state.market.outcomeBooks.UP.bids} title="UP Bids (Buyers)" tone="bid" />
                  <LadderBlock levels={state.market.outcomeBooks.UP.asks} title="UP Asks (Sellers)" tone="ask" />
                </div>
                <div className="bofd-dual">
                  <LadderBlock levels={state.market.outcomeBooks.DOWN.bids} title="DOWN Bids (Buyers)" tone="bid" />
                  <LadderBlock levels={state.market.outcomeBooks.DOWN.asks} title="DOWN Asks (Sellers)" tone="ask" />
                </div>
              </section>

              <section className="bofd-card">
                <div className="bofd-card-title">Trade Tape</div>
                <div className="bofd-tape bofd-scroll">
                  {tapeBuckets.length === 0 ? (
                    <div className="bofd-empty">No recent prints yet.</div>
                  ) : (
                    tapeBuckets.map((bucket) => (
                      <div className="bofd-tape-bucket" key={bucket.secondKey}>
                        <div className="bofd-tape-head">
                          <span className="bofd-mono">{bucket.secondLabel}</span>
                          <span className="bofd-chip buy">Buy {formatCompactShares(bucket.buyShares)} sh</span>
                          <span className="bofd-chip sell">Sell {formatCompactShares(bucket.sellShares)} sh</span>
                        </div>
                        {bucket.prints.map((fill, index) => (
                          <div className="bofd-tape-print bofd-mono" key={`${bucket.secondKey}-${fill.timestampIso ?? fill.timestampLabel ?? index}-${index}`}>
                            {printLine(fill)}
                          </div>
                        ))}
                      </div>
                    ))
                  )}
                </div>
              </section>
            </main>

            <aside className="bofd-side">
              <section className="bofd-card">
                <div className="bofd-card-title">Position & Orders</div>
                <div className="bofd-row">
                  <span>Position</span>
                  <span>{state.market.position.detected ? `${state.market.position.side ?? '—'} ${state.market.position.shares ?? '—'} sh` : 'Not visible'}</span>
                </div>
                <div className="bofd-row">
                  <span>Average entry</span>
                  <span className="bofd-mono">{formatCents(state.market.position.avgPriceCents)}</span>
                </div>
                <div className="bofd-row">
                  <span>Open order</span>
                  <span>{state.market.openOrder.detected ? `${state.market.openOrder.side ?? '—'} ${state.market.openOrder.shares ?? '—'} sh` : 'None visible'}</span>
                </div>
                <div className="bofd-row">
                  <span>Recovery window</span>
                  <span>{state.analytics.positionRecoveryWindow ? 'Improving' : state.analytics.positionMayBeStuck ? 'Stuck risk' : 'Mixed'}</span>
                </div>
              </section>

              <section className="bofd-card">
                <div className="bofd-card-title">Assistant</div>
                <div className="bofd-toolbar">
                  <input
                    className="bofd-input"
                    placeholder="Ask about fills, exits, hidden liquidity, or tape behavior…"
                    type="text"
                    value={question}
                    onChange={(event) => {
                      setQuestion(event.target.value);
                    }}
                  />
                  <button className="bofd-button" disabled={!question.trim() || assistantPending} type="button" onClick={() => { void submitQuestion(); }}>
                    {assistantPending ? '…' : 'Ask'}
                  </button>
                  <button className="bofd-button" type="button" onClick={() => setMessages([])}>
                    Clear
                  </button>
                </div>
                <div className="bofd-assistant-log bofd-scroll">
                  {messages.length === 0 ? (
                    <div className="bofd-empty">Uses the same bridge assistant config as the extension sidebar.</div>
                  ) : (
                    messages.map((message) => (
                      <div className={`bofd-assistant-item ${message.role}`} key={message.id}>
                        {message.title || message.meta ? (
                          <div className="bofd-assistant-meta">
                            {[message.title, message.meta].filter(Boolean).join(' • ')}
                          </div>
                        ) : null}
                        <p className="bofd-assistant-text">{message.text}</p>
                      </div>
                    ))
                  )}
                </div>
              </section>

              <section className="bofd-card">
                <div className="bofd-card-title">Events</div>
                {state.events.length === 0 ? (
                  <div className="bofd-empty">No events yet.</div>
                ) : (
                  state.events.slice(0, 12).map((eventItem) => (
                    <div className="bofd-row" key={eventItem.id}>
                      <span className="bofd-mono">{new Date(eventItem.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
                      <span>{eventItem.message}</span>
                    </div>
                  ))
                )}
              </section>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}

function mount(): void {
  const style = document.createElement('style');
  style.textContent = dashboardStyles;
  document.head.append(style);
  const root = document.getElementById('root');
  if (!root) return;
  createRoot(root).render(<App />);
}

mount();
