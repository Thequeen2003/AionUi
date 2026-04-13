import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssistantState, PriceLevel, TradeCheckSide } from '../shared/types';
import { formatCents } from '../utils/format';
import { formatRelativeTime } from '../utils/time';
import {
  askBridgeAssistant,
  bridgeHealthUrl,
  loadAssistantBridgeConfig,
  saveAssistantBridgeConfig,
  type AssistantBridgeConfig,
  type BridgeAssistantReply,
} from './assistantClient';
import { inferSlugFromUrl, placeBridgeLimitOrder } from './bridgeClient';
import { getBridgeSlugOverride, setBridgeSlugOverride } from './bridgeClient';
import { quickQuestions } from './copilot';
import { ExecutionRealityPanel } from './ExecutionRealityPanel';
import { buildLiveCopilot } from './liveCopilot';
import { parseTradeNumber, runRoundTripEngine } from './roundTripEngine';

interface SidebarProps {
  collapsed: boolean;
  compactMode: boolean;
  dragging: boolean;
  layoutMode: 'split' | 'stacked';
  draggablePosition: { x: number; y: number };
  panelWidth: number;
  panelHeight: number;
  resizing: boolean;
  onDragStart: (event: React.PointerEvent<HTMLDivElement>) => void;
  onResetPosition: () => void;
  onResizeStart: (event: React.PointerEvent<HTMLDivElement>) => void;
  onSetCompactMode: (next: boolean) => void;
  onSetLayoutMode: (next: 'split' | 'stacked') => void;
  onSetPanelPreset: (preset: 'compact' | 'standard' | 'wide') => void;
  onToggleCollapsed: () => void;
  onToggleDebug: () => void;
  onToggleMock: () => void;
  onCopyRaw: () => void;
  state: AssistantState | null;
}

function spreadText(bid: number | null, ask: number | null): string {
  return bid !== null && ask !== null ? formatCents(Math.max(0, ask - bid)) : '—';
}

function triLabel(tri: 'yes' | 'no' | 'partial'): string {
  if (tri === 'yes') return 'Yes';
  if (tri === 'partial') return 'Partial';
  return 'No';
}

function viabilityWord(v: string): string {
  if (v === 'bad') return 'Bad';
  if (v === 'weak') return 'Weak';
  if (v === 'good') return 'Good';
  return 'Strong';
}

function trapWord(t: string): string {
  if (t === 'low') return 'Low';
  if (t === 'medium') return 'Medium';
  return 'High';
}

function confidenceWord(c: string): string {
  if (c === 'low') return 'Low';
  if (c === 'medium') return 'Medium';
  return 'High';
}

function decisionShellClass(tone: 'green' | 'yellow' | 'red' | 'blue'): string {
  if (tone === 'green') return 'bofa-decision bofa-decision-green';
  if (tone === 'yellow') return 'bofa-decision bofa-decision-yellow';
  if (tone === 'red') return 'bofa-decision bofa-decision-red';
  return 'bofa-decision bofa-decision-blue';
}

function levelWidth(level: PriceLevel, levels: PriceLevel[]): number {
  const max = Math.max(...levels.map((item) => item.size ?? 0), 1);
  return Math.max(12, Math.round(((level.size ?? 0) / max) * 100));
}

function clampPriceCents(value: number): number {
  return Math.max(1, Math.min(99, Math.round(value)));
}

function formatPriceForInput(value: number): string {
  return String(clampPriceCents(value));
}

function Ladder({
  levels,
  title,
  tone,
}: {
  levels: PriceLevel[];
  title: string;
  tone: 'bid' | 'ask';
}): React.ReactElement {
  if (levels.length === 0) {
    return (
      <div>
        <div className="bofa-mini-title">{title}</div>
        <div className="bofa-empty">No levels</div>
      </div>
    );
  }

  return (
    <div>
      <div className="bofa-mini-title">{title}</div>
      <div className="bofa-ladder">
        {levels.map((level) => (
          <div className="bofa-ladder-row" key={`${title}-${level.priceCents}-${level.label ?? ''}`}>
            <div className="bofa-ladder-price bofa-mono">{formatCents(level.priceCents)}</div>
            <div className="bofa-ladder-bar-wrap">
              <div
                className={`bofa-ladder-bar ${tone === 'bid' ? 'bofa-ladder-bar-bid' : 'bofa-ladder-bar-ask'}`}
                style={{ width: `${levelWidth(level, levels)}%` }}
              />
            </div>
            <div className="bofa-ladder-size bofa-mono">{level.size ?? '—'}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

type MainSidebarTab = 'book' | 'trade' | 'ask' | 'more';

export function Sidebar(props: SidebarProps): React.ReactElement {
  const { state } = props;
  const [mainTab, setMainTab] = useState<MainSidebarTab>('book');
  const [execFocusSide, setExecFocusSide] = useState<TradeCheckSide>('UP');
  const lastMarketKeyRef = useRef<string | null>(null);
  const [tcSide, setTcSide] = useState<TradeCheckSide>('UP');
  const [tcEntry, setTcEntry] = useState('');
  const [tcShares, setTcShares] = useState('');
  const [tcTarget, setTcTarget] = useState('');
  const [tcStop, setTcStop] = useState('');
  const [loEnabled, setLoEnabled] = useState(false);
  const [loSide, setLoSide] = useState<TradeCheckSide>('UP');
  const [loAction, setLoAction] = useState<'buy' | 'sell'>('buy');
  const [loPriceCents, setLoPriceCents] = useState('');
  const [loShares, setLoShares] = useState('');
  const [loConfirm, setLoConfirm] = useState(false);
  const [loPending, setLoPending] = useState(false);
  const [loStatus, setLoStatus] = useState<string | null>(null);
  const [bridgeSlug, setBridgeSlug] = useState('');
  const [bridgeHealth, setBridgeHealth] = useState<string>('—');
  const [assistantConfig, setAssistantConfig] = useState<AssistantBridgeConfig>(loadAssistantBridgeConfig);
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<
    Array<{
      id: string;
      role: 'user' | 'assistant';
      text: string;
      title?: string;
      meta?: string;
    }>
  >([]);
  const [assistantPending, setAssistantPending] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);

  const style: React.CSSProperties = {
    transform: `translate(${props.draggablePosition.x}px, ${props.draggablePosition.y}px)`,
    width: props.collapsed ? 245 : props.panelWidth,
    maxHeight: 'calc(100vh - 36px)',
    ...(props.collapsed ? {} : { height: props.panelHeight }),
  };

  useEffect(() => {
    if (!state) return;
    const key = `${state.market.pageUrl}::${state.market.marketTitle ?? ''}`;
    if (lastMarketKeyRef.current !== key) {
      lastMarketKeyRef.current = key;
      setExecFocusSide(buildLiveCopilot(state).preferredSide);
    }
  }, [state]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem('bofa-orders-enabled');
      if (raw === '1') setLoEnabled(true);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    setBridgeSlug(getBridgeSlugOverride() ?? '');
  }, []);

  useEffect(() => {
    saveAssistantBridgeConfig(assistantConfig);
  }, [assistantConfig]);

  useEffect(() => {
    let alive = true;
    const run = async (): Promise<void> => {
      try {
        const res = await fetch(bridgeHealthUrl(assistantConfig));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as { ok?: boolean; assistant?: unknown; model?: unknown };
        const assistant = String(json.assistant ?? 'unknown');
        const model = json.model ? String(json.model) : '';
        if (!alive) return;
        setBridgeHealth(model ? `${assistant} · ${model}` : assistant);
      } catch {
        if (!alive) return;
        setBridgeHealth('offline');
      }
    };
    void run();
    const id = window.setInterval(() => {
      void run();
    }, 4000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [assistantConfig]);

  const roundTrip = useMemo(() => {
    if (!state) return null;
    const entry = parseTradeNumber(tcEntry);
    const shares = parseTradeNumber(tcShares);
    const target = parseTradeNumber(tcTarget);
    const stopRaw = tcStop.trim();
    const stopParsed = stopRaw === '' ? null : parseTradeNumber(tcStop);
    return runRoundTripEngine(
      state.market,
      {
        side: tcSide,
        entryCents: entry ?? 0,
        shares: shares ?? 0,
        targetCents: target ?? 0,
        stopCents: stopParsed,
      },
      state,
    );
  }, [state, tcSide, tcEntry, tcShares, tcTarget, tcStop]);

  const manualOverrideActive = Boolean(roundTrip && roundTrip.decisionKey !== 'WAIT_INPUT');
  const ladderSide = manualOverrideActive ? tcSide : execFocusSide;

  const placeholder = useMemo(
    () =>
      state
        ? 'Ask about round-trip fill, exit at target, or trap risk…'
        : 'Waiting for market data…',
    [state],
  );

  const submitQuestion = async (nextQuestion: string): Promise<void> => {
    const trimmed = nextQuestion.trim();
    if (!trimmed || !state) return;
    const baseId = `${Date.now()}`;
    const pendingId = `${baseId}-assistant-pending`;
    setAssistantPending(true);
    setMessages((current) => [
      ...current.slice(-5),
      { id: `${baseId}-user`, role: 'user', text: trimmed },
      {
        id: pendingId,
        role: 'assistant',
        title: 'Thinking',
        text: 'Reading the live Bullpen snapshot…',
        meta: 'live bridge',
      },
    ]);
    setQuestion('');

    let reply: BridgeAssistantReply;
    try {
      reply = await askBridgeAssistant(state, trimmed, assistantConfig);
    } finally {
      setAssistantPending(false);
    }

    const metaBits = [
      reply.provider === 'openai' || reply.provider === 'openai-responses' || reply.provider === 'chat-completions'
        ? 'live model'
        : reply.provider === 'local-fallback'
          ? 'fallback'
          : reply.provider,
      reply.groundedOn?.marketTitle ? `grounded on ${reply.groundedOn.marketTitle}` : null,
    ].filter(Boolean);

    setMessages((current) =>
      current.map((message) =>
        message.id === pendingId
          ? {
              id: `${baseId}-assistant`,
              role: 'assistant',
              text: reply.answer,
              title: reply.title,
              meta: metaBits.join(' • '),
            }
          : message,
      ),
    );
  };

  const book = state ? (ladderSide === 'UP' ? state.market.outcomeBooks.UP : state.market.outcomeBooks.DOWN) : null;

  const orderPreview = useMemo(() => {
    if (!state) return null;
    const price = parseTradeNumber(loPriceCents);
    const shares = parseTradeNumber(loShares);
    if (price === null || shares === null) return null;
    if (price < 1 || price > 99) return null;
    if (shares <= 0) return null;
    const outcomeLabel =
      state.market.sideLabels.find((s) => s.trim().toLowerCase() === loSide.toLowerCase()) ??
      state.market.sideLabels[loSide === 'UP' ? 0 : 1] ??
      loSide;
    return {
      outcomeLabel,
      priceCents: price,
      shares,
      action: loAction,
      side: loSide,
    };
  }, [state, loAction, loPriceCents, loShares, loSide]);

  const orderBookForOrderSide = state ? state.market.outcomeBooks[loSide] : null;

  const orderQuickPicks = useMemo(() => {
    if (!orderBookForOrderSide) return [];
    const bestAsk = orderBookForOrderSide.asks[0]?.priceCents ?? null;
    const bestBid = orderBookForOrderSide.bids[0]?.priceCents ?? null;
    const picks: Array<{
      action: 'buy' | 'sell';
      label: string;
      priceCents: number;
    }> = [];

    if (bestAsk !== null) {
      picks.push({ action: 'buy', label: `Buy @ ask ${bestAsk}¢`, priceCents: bestAsk });
      picks.push({ action: 'buy', label: `Buy @ ask+1 ${clampPriceCents(bestAsk + 1)}¢`, priceCents: clampPriceCents(bestAsk + 1) });
    }
    if (bestBid !== null) {
      picks.push({ action: 'sell', label: `Sell @ bid ${bestBid}¢`, priceCents: bestBid });
      picks.push({ action: 'sell', label: `Sell @ bid-1 ${clampPriceCents(bestBid - 1)}¢`, priceCents: clampPriceCents(bestBid - 1) });
    }

    return picks;
  }, [orderBookForOrderSide]);

  const priceChips = useMemo(() => {
    if (!orderBookForOrderSide) return [];
    const levels = loAction === 'buy' ? orderBookForOrderSide.asks : orderBookForOrderSide.bids;
    return levels.slice(0, 4).map((level) => ({
      label: `${loAction === 'buy' ? 'Ask' : 'Bid'} ${level.priceCents}¢`,
      priceCents: level.priceCents,
      shares: level.size,
    }));
  }, [loAction, orderBookForOrderSide]);

  const applyOrderPreset = (args: {
    action?: 'buy' | 'sell';
    priceCents: number;
    shares?: number | null;
    side?: TradeCheckSide;
  }): void => {
    if (args.side) setLoSide(args.side);
    if (args.action) setLoAction(args.action);
    setLoPriceCents(formatPriceForInput(args.priceCents));
    if (args.shares && args.shares > 0 && !loShares.trim()) {
      setLoShares(String(Math.max(1, Math.floor(args.shares))));
    }
    setLoStatus(null);
  };

  const openDashboard = (): void => {
    const slug =
      getBridgeSlugOverride() ?? inferSlugFromUrl(state?.market.pageUrl ?? window.location.href);
    const query = slug ? `?slug=${encodeURIComponent(slug)}` : '';
    const url =
      typeof chrome !== 'undefined' && chrome.runtime?.getURL
        ? chrome.runtime.getURL(`dashboard.html${query}`)
        : `dashboard.html${query}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div
      className={`bofa-shell ${props.collapsed ? 'bofa-collapsed' : ''} ${props.dragging ? 'bofa-dragging' : ''} ${props.resizing ? 'bofa-resizing' : ''} ${props.compactMode ? 'bofa-compact' : ''} ${props.layoutMode === 'stacked' ? 'bofa-layout-stacked' : ''}`}
      style={style}
    >
      <div
        className="bofa-header"
        title="Drag to move panel"
        onPointerDown={(event) => {
          if ((event.target as HTMLElement).closest('button')) return;
          props.onDragStart(event);
        }}
      >
        <div className="bofa-header-left">
          <div className="bofa-title-row">
            <div className="bofa-title">Order Flow Copilot</div>
            <div className="bofa-live-pill">
              <span className={`bofa-live-dot ${state ? 'bofa-live-on' : ''}`} />
              Live
            </div>
          </div>
          <div className="bofa-market-line">{state?.market.marketTitle ?? 'Detecting market…'}</div>
        </div>
        <div className="bofa-header-right">
          <div className="bofa-timer bofa-mono">{state?.market.timeRemainingText ?? '—:—'}</div>
          <button className="bofa-icon-button" type="button" onClick={props.onToggleCollapsed}>
            {props.collapsed ? 'Open' : 'Hide'}
          </button>
        </div>
      </div>

      {!props.collapsed && (
        <>
        <div
          className="bofa-body"
          ref={bodyRef}
          onScroll={(event) => {
            setShowScrollTop(event.currentTarget.scrollTop > 64);
          }}
        >
          <div className="bofa-sq-tabs bofa-main-sq-tabs" role="tablist" aria-label="Panel sections">
            <button
              aria-selected={mainTab === 'book'}
              className={`bofa-sq-tab ${mainTab === 'book' ? 'on' : ''}`}
              type="button"
              role="tab"
              onClick={() => {
                setMainTab('book');
              }}
            >
              Book
            </button>
            <button
              aria-selected={mainTab === 'trade'}
              className={`bofa-sq-tab ${mainTab === 'trade' ? 'on' : ''}`}
              type="button"
              role="tab"
              onClick={() => {
                setMainTab('trade');
              }}
            >
              Trade
            </button>
            <button
              aria-selected={mainTab === 'ask'}
              className={`bofa-sq-tab ${mainTab === 'ask' ? 'on' : ''}`}
              type="button"
              role="tab"
              onClick={() => {
                setMainTab('ask');
              }}
            >
              Ask
            </button>
            <button
              aria-selected={mainTab === 'more'}
              className={`bofa-sq-tab ${mainTab === 'more' ? 'on' : ''}`}
              type="button"
              role="tab"
              onClick={() => {
                setMainTab('more');
              }}
            >
              More
            </button>
          </div>

          {mainTab === 'book' && state ? (
            <ExecutionRealityPanel focusSide={execFocusSide} onFocusSide={setExecFocusSide} state={state} />
          ) : null}
          {mainTab === 'book' && !state ? <div className="bofa-empty">Waiting for market data…</div> : null}

          {mainTab === 'trade' && (
          <section className="bofa-card bofa-trade-card">
              <div className="bofa-section-title">Manual trade check</div>
              <p className="bofa-trade-hint">
                Optional: enter side, entry ¢, shares, target — checks that plan against the Book tab snapshot.
              </p>
              <div className="bofa-trade-grid">
              <label className="bofa-field">
                <span className="bofa-field-label">Side</span>
                <div className="bofa-seg">
                  <button
                    className={`bofa-seg-btn ${tcSide === 'UP' ? 'on' : ''}`}
                    type="button"
                    onClick={() => {
                      setTcSide('UP');
                    }}
                  >
                    UP
                  </button>
                  <button
                    className={`bofa-seg-btn ${tcSide === 'DOWN' ? 'on' : ''}`}
                    type="button"
                    onClick={() => {
                      setTcSide('DOWN');
                    }}
                  >
                    DOWN
                  </button>
                </div>
              </label>
              <label className="bofa-field">
                <span className="bofa-field-label">Entry ¢</span>
                <input
                  className="bofa-field-input bofa-mono"
                  inputMode="numeric"
                  onChange={(e) => {
                    setTcEntry(e.target.value);
                  }}
                  placeholder="69"
                  type="text"
                  value={tcEntry}
                />
              </label>
              <label className="bofa-field">
                <span className="bofa-field-label">Shares</span>
                <input
                  className="bofa-field-input bofa-mono"
                  inputMode="numeric"
                  onChange={(e) => {
                    setTcShares(e.target.value);
                  }}
                  placeholder="7"
                  type="text"
                  value={tcShares}
                />
              </label>
              <label className="bofa-field">
                <span className="bofa-field-label">Target exit ¢</span>
                <input
                  className="bofa-field-input bofa-mono"
                  inputMode="numeric"
                  onChange={(e) => {
                    setTcTarget(e.target.value);
                  }}
                  placeholder="72"
                  type="text"
                  value={tcTarget}
                />
              </label>
              <label className="bofa-field bofa-field-wide">
                <span className="bofa-field-label">Stop ¢ (optional)</span>
                <input
                  className="bofa-field-input bofa-mono"
                  inputMode="numeric"
                  onChange={(e) => {
                    setTcStop(e.target.value);
                  }}
                  placeholder="—"
                  type="text"
                  value={tcStop}
                />
              </label>
            </div>

            {roundTrip && (
              <div className="bofa-trade-quick">
                <div className="bofa-tq-row">
                  <span>Can buy now</span>
                  <span className={`bofa-tq-val bofa-mono ${roundTrip.canBuyNow === 'yes' ? 'ok' : roundTrip.canBuyNow === 'partial' ? 'mid' : 'bad'}`}>
                    {triLabel(roundTrip.canBuyNow)}
                  </span>
                </div>
                <div className="bofa-tq-row">
                  <span>Can sell now</span>
                  <span className={`bofa-tq-val bofa-mono ${roundTrip.canSellNow === 'yes' ? 'ok' : roundTrip.canSellNow === 'partial' ? 'mid' : 'bad'}`}>
                    {triLabel(roundTrip.canSellNow)}
                  </span>
                </div>
                <div className="bofa-tq-row">
                  <span>Can sell at target</span>
                  <span className={`bofa-tq-val bofa-mono ${roundTrip.canSellAtTarget === 'yes' ? 'ok' : roundTrip.canSellAtTarget === 'partial' ? 'mid' : 'bad'}`}>
                    {triLabel(roundTrip.canSellAtTarget)}
                  </span>
                </div>
                {roundTrip.decisionKey !== 'WAIT_INPUT' && (
                  <div className="bofa-tq-row">
                    <span>Exitable at target (your size)</span>
                    <span className="bofa-tq-val bofa-mono">{Math.round(roundTrip.exitableSharesAtTargetForSize)} sh</span>
                  </div>
                )}
                <div className="bofa-tq-row">
                  <span>Shares ≥ target</span>
                  <span className="bofa-tq-val bofa-mono">{Math.round(roundTrip.sharesAtTargetOrAbove)}</span>
                </div>
                <div className="bofa-tq-row">
                  <span>Shares ≥ entry (BE)</span>
                  <span className="bofa-tq-val bofa-mono">{Math.round(roundTrip.sharesAtBreakevenOrAbove)}</span>
                </div>
                <div className="bofa-tq-row">
                  <span>Shares &lt; entry (loss)</span>
                  <span className="bofa-tq-val bofa-mono">{Math.round(roundTrip.sharesBelowEntry)}</span>
                </div>
              </div>
            )}
          </section>
          )}

          {mainTab === 'trade' && (
            <section className="bofa-card bofa-order-pad">
              <div className="bofa-section-title">Limit buy / sell</div>
              <p className="bofa-trade-hint">
                Sends a Bullpen CLI `limit-buy` or `limit-sell` from the extension through the local bridge.
              </p>

              <div className="bofa-kv-row">
                <span>Enable</span>
                <button
                  className={`bofa-sq-tab ${loEnabled ? 'on' : ''}`}
                  type="button"
                  onClick={() => {
                    const next = !loEnabled;
                    setLoEnabled(next);
                    setLoConfirm(false);
                    setLoStatus(null);
                    try {
                      localStorage.setItem('bofa-orders-enabled', next ? '1' : '0');
                    } catch {
                      /* ignore */
                    }
                  }}
                >
                  {loEnabled ? 'On' : 'Off'}
                </button>
              </div>

              <div className="bofa-trade-grid">
                <label className="bofa-field">
                  <span className="bofa-field-label">Side</span>
                  <div className="bofa-seg">
                    <button
                      className={`bofa-seg-btn ${loSide === 'UP' ? 'on' : ''}`}
                      type="button"
                      onClick={() => setLoSide('UP')}
                    >
                      UP
                    </button>
                    <button
                      className={`bofa-seg-btn ${loSide === 'DOWN' ? 'on' : ''}`}
                      type="button"
                      onClick={() => setLoSide('DOWN')}
                    >
                      DOWN
                    </button>
                  </div>
                </label>

                <label className="bofa-field">
                  <span className="bofa-field-label">Action</span>
                  <div className="bofa-seg">
                    <button
                      className={`bofa-seg-btn ${loAction === 'buy' ? 'on' : ''}`}
                      type="button"
                      onClick={() => setLoAction('buy')}
                    >
                      Buy
                    </button>
                    <button
                      className={`bofa-seg-btn ${loAction === 'sell' ? 'on' : ''}`}
                      type="button"
                      onClick={() => setLoAction('sell')}
                    >
                      Sell
                    </button>
                  </div>
                </label>

                <label className="bofa-field">
                  <span className="bofa-field-label">Limit ¢</span>
                  <input
                    className="bofa-field-input bofa-mono"
                    inputMode="numeric"
                    onChange={(e) => setLoPriceCents(e.target.value)}
                    placeholder="69"
                    type="text"
                    value={loPriceCents}
                  />
                </label>

                <label className="bofa-field">
                  <span className="bofa-field-label">Shares</span>
                  <input
                    className="bofa-field-input bofa-mono"
                    inputMode="numeric"
                    onChange={(e) => setLoShares(e.target.value)}
                    placeholder="7"
                    type="text"
                    value={loShares}
                  />
                </label>

                <label className="bofa-field bofa-field-wide">
                  <span className="bofa-field-label">Confirm</span>
                  <button
                    className={`bofa-sq-tab ${loConfirm ? 'on' : ''}`}
                    type="button"
                    onClick={() => {
                      if (!loEnabled) return;
                      setLoConfirm((v) => !v);
                    }}
                    title={loEnabled ? 'Arms the submit button for one click' : 'Enable orders first'}
                  >
                    {loConfirm ? 'Armed' : 'Tap to arm'}
                  </button>
                </label>
              </div>

              {orderQuickPicks.length > 0 ? (
                <div className="bofa-order-presets">
                  {orderQuickPicks.map((preset) => (
                    <button
                      className={`bofa-chip ${loAction === preset.action && loPriceCents === String(preset.priceCents) ? 'bofa-chip-active' : ''}`}
                      key={`${preset.action}-${preset.priceCents}`}
                      type="button"
                      onClick={() => {
                        applyOrderPreset({
                          action: preset.action,
                          priceCents: preset.priceCents,
                        });
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              ) : null}

              {priceChips.length > 0 ? (
                <div className="bofa-order-levels">
                  <div className="bofa-mini-title">
                    {loAction === 'buy' ? `Tap visible asks (${loSide})` : `Tap visible bids (${loSide})`}
                  </div>
                  <div className="bofa-order-level-list">
                    {priceChips.map((chip) => (
                      <button
                        className="bofa-order-level"
                        key={`${loAction}-${chip.priceCents}-${chip.shares ?? 'na'}`}
                        type="button"
                        onClick={() => {
                          applyOrderPreset({
                            priceCents: chip.priceCents,
                            shares: chip.shares,
                          });
                        }}
                      >
                        <span className="bofa-mono">{chip.label}</span>
                        <span className="bofa-mono dim">{chip.shares ?? '—'} sh</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {orderPreview ? (
                <div className="bofa-decision-meta">
                  <span className="bofa-pill-muted bofa-mono">
                    {orderPreview.action.toUpperCase()} {orderPreview.outcomeLabel} {orderPreview.shares} sh @{' '}
                    {formatCents(orderPreview.priceCents)}
                  </span>
                </div>
              ) : (
                <div className="bofa-empty">Enter valid limit ¢ (1–99) and shares (&gt;0) to preview.</div>
              )}

              <div className="bofa-kv-row">
                <span>Status</span>
                <span className="bofa-mono">{loStatus ?? '—'}</span>
              </div>

              <button
                className="bofa-icon-button"
                type="button"
                disabled={!state || !loEnabled || !loConfirm || !orderPreview || loPending}
                onClick={async () => {
                  if (!state || !orderPreview) return;
                  setLoPending(true);
                  setLoStatus('Submitting…');
                  try {
                    const res = await placeBridgeLimitOrder({
                      sideLabels: state.market.sideLabels,
                      side: orderPreview.side,
                      action: orderPreview.action,
                      priceCents: orderPreview.priceCents,
                      shares: orderPreview.shares,
                    });
                    if (res.ok) {
                      const action = res.request?.action ?? orderPreview.action;
                      const outcome = res.request?.outcome ?? orderPreview.outcomeLabel;
                      const shares = res.request?.shares ?? orderPreview.shares;
                      const priceCents = res.request?.priceCents ?? orderPreview.priceCents;
                      setLoStatus(`Submitted ${String(action).toUpperCase()} ${outcome} ${shares} sh @ ${priceCents}¢`);
                      setLoConfirm(false);
                    } else {
                      setLoStatus(`Failed: ${res.error}`);
                    }
                  } finally {
                    setLoPending(false);
                  }
                }}
                title="Uses local bridge: bullpen polymarket limit-buy/limit-sell"
              >
                Submit limit order
              </button>
            </section>
          )}

          {mainTab === 'trade' && roundTrip && state && manualOverrideActive && (
            <section className={decisionShellClass(roundTrip.decisionTone)}>
              <div className="bofa-decision-kicker">Manual override</div>
              <p className="bofa-decision-line">{roundTrip.decisionLine || roundTrip.explanation}</p>
              <div className="bofa-trap-exit-row">
                <div className="bofa-trap-exit-block">
                  <div className="bofa-trap-exit-label">Trap risk</div>
                  <div className={`bofa-trap-exit-val trap-${roundTrip.trapRisk}`}>{trapWord(roundTrip.trapRisk)}</div>
                </div>
                <div className="bofa-trap-exit-block">
                  <div className="bofa-trap-exit-label">Exitability</div>
                  <div className={`bofa-trap-exit-val ex-${roundTrip.roundTripViability}`}>{viabilityWord(roundTrip.roundTripViability)}</div>
                </div>
                <div className="bofa-trap-exit-block">
                  <div className="bofa-trap-exit-label">Confidence</div>
                  <div className="bofa-trap-exit-val">{confidenceWord(roundTrip.confidence)}</div>
                </div>
              </div>
              <div className="bofa-decision-meta">
                <span className="bofa-pill-muted">Book snapshot {formatRelativeTime(state.lastUpdatedAt)}</span>
              </div>
            </section>
          )}

          {mainTab === 'trade' && state && book && (
            <section className="bofa-card">
              <div className="bofa-section-title">Entry / exit levels ({ladderSide})</div>
              {!manualOverrideActive && (
                <div className="bofa-ladder-focus">Uses Book tab focus ({execFocusSide}) · change side here or in Book → Depth</div>
              )}
              <div className="bofa-kv-row">
                <span>Best ask</span>
                <span className="bofa-mono">{formatCents(roundTrip?.bestAsk ?? state.market.outcomeQuotes[ladderSide].bestAskCents)}</span>
              </div>
              <div className="bofa-kv-row">
                <span>Best bid</span>
                <span className="bofa-mono">{formatCents(roundTrip?.bestBid ?? state.market.outcomeQuotes[ladderSide].bestBidCents)}</span>
              </div>
              <div className="bofa-kv-row">
                <span>Spread</span>
                <span className="bofa-mono">{spreadText(state.market.outcomeQuotes[ladderSide].bestBidCents, state.market.outcomeQuotes[ladderSide].bestAskCents)}</span>
              </div>
              {manualOverrideActive && roundTrip && roundTrip.profitableBidLevels.length > 0 && (
                <div className="bofa-profit-bids">
                  <div className="bofa-mini-title">Nearest bids at or above your entry</div>
                  <ul className="bofa-bullet-list">
                    {roundTrip.profitableBidLevels.map((row) => (
                      <li key={`${row.priceCents}-${row.size}`}>
                        <span className="bofa-mono">{formatCents(row.priceCents)}</span>
                        <span className="bofa-mono dim"> · {row.size ?? '—'} sh</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="bofa-columns">
                <Ladder levels={book.bids} title="Bids" tone="bid" />
                <Ladder levels={book.asks} title="Asks" tone="ask" />
              </div>
            </section>
          )}

          {mainTab === 'trade' && manualOverrideActive && roundTrip && roundTrip.whyBullets.length > 0 && (
            <section className="bofa-card bofa-why-card">
              <div className="bofa-section-title">Why</div>
              <ul className="bofa-why-list">
                {roundTrip.whyBullets.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </section>
          )}

          {mainTab === 'ask' && (
          <section className="bofa-card">
            <div className="bofa-section-title">Assistant</div>
            <div className="bofa-kv-row">
              <span>Status</span>
              <span className="bofa-mono">{bridgeHealth}</span>
            </div>
            <div className="bofa-assistant-chips">
              {quickQuestions.map((item) => (
                <button
                  className="bofa-chip"
                  disabled={!state || assistantPending}
                  key={item}
                  type="button"
                  onClick={() => {
                    void submitQuestion(item);
                  }}
                >
                  {item}
                </button>
              ))}
            </div>
            <form
              className="bofa-assistant-form"
              onSubmit={(event) => {
                event.preventDefault();
                void submitQuestion(question);
              }}
            >
              <input
                className="bofa-assistant-input"
                disabled={!state || assistantPending}
                onChange={(event) => {
                  setQuestion(event.target.value);
                }}
                placeholder={placeholder}
                value={question}
              />
              <button className="bofa-copy" disabled={!state || !question.trim() || assistantPending} type="submit">
                {assistantPending ? '…' : 'Ask'}
              </button>
            </form>
            <details className="bofa-assistant-settings">
              <summary className="bofa-assistant-settings-summary">Connect model</summary>
              <div className="bofa-trade-grid bofa-assistant-grid">
                <label className="bofa-field bofa-field-wide">
                  <span className="bofa-field-label">Base URL</span>
                  <input
                    className="bofa-field-input bofa-mono"
                    onChange={(event) => {
                      setAssistantConfig((current) => ({
                        ...current,
                        baseUrl: event.target.value,
                      }));
                    }}
                    placeholder="https://api.moonshot.ai/v1"
                    type="text"
                    value={assistantConfig.baseUrl}
                  />
                </label>
                <label className="bofa-field bofa-field-wide">
                  <span className="bofa-field-label">API key</span>
                  <input
                    className="bofa-field-input bofa-mono"
                    onChange={(event) => {
                      setAssistantConfig((current) => ({
                        ...current,
                        apiKey: event.target.value,
                      }));
                    }}
                    placeholder="sk-..."
                    type="password"
                    value={assistantConfig.apiKey}
                  />
                </label>
                <label className="bofa-field">
                  <span className="bofa-field-label">Model</span>
                  <input
                    className="bofa-field-input bofa-mono"
                    onChange={(event) => {
                      setAssistantConfig((current) => ({
                        ...current,
                        model: event.target.value,
                      }));
                    }}
                    placeholder="kimi-k2.5"
                    type="text"
                    value={assistantConfig.model}
                  />
                </label>
                <label className="bofa-field">
                  <span className="bofa-field-label">API style</span>
                  <div className="bofa-seg">
                    {(['auto', 'chat', 'responses'] as const).map((mode) => (
                      <button
                        className={`bofa-seg-btn ${assistantConfig.apiStyle === mode ? 'on' : ''}`}
                        key={mode}
                        type="button"
                        onClick={() => {
                          setAssistantConfig((current) => ({
                            ...current,
                            apiStyle: mode,
                          }));
                        }}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </label>
              </div>
              <div className="bofa-actions-row">
                <button
                  className="bofa-copy"
                  type="button"
                  onClick={() => {
                    setAssistantConfig({
                      apiKey: assistantConfig.apiKey,
                      apiStyle: 'chat',
                      baseUrl: assistantConfig.baseUrl || 'https://api.moonshot.ai/v1',
                      model: 'kimi-k2.5',
                    });
                  }}
                >
                  Use Kimi 2.5
                </button>
                <button
                  className="bofa-copy"
                  type="button"
                  onClick={() => {
                    setAssistantConfig({
                      apiKey: '',
                      apiStyle: 'auto',
                      baseUrl: '',
                      model: '',
                    });
                  }}
                >
                  Clear model
                </button>
              </div>
              <div className="bofa-empty">
                Add any OpenAI-compatible endpoint here. For Moonshot/Kimi, the preset fills the usual base URL, `kimi-k2.5`, and chat mode.
              </div>
            </details>
            <div className="bofa-assistant-log">
              {messages.length === 0 ? (
                <div className="bofa-empty">Book-grounded answers only — never places trades.</div>
              ) : (
                messages.slice().reverse().map((message) => (
                  <div className={`bofa-assistant-message ${message.role === 'assistant' ? 'assistant' : 'user'}`} key={message.id}>
                    {message.title ? <div className="bofa-assistant-title">{message.title}</div> : null}
                    {message.meta ? <div className="bofa-assistant-meta">{message.meta}</div> : null}
                    <div className="bofa-assistant-pre">{message.text}</div>
                  </div>
                ))
              )}
            </div>
          </section>
          )}

          {mainTab === 'more' && state && (
            <section className="bofa-card">
              <div className="bofa-section-title">Position</div>
              <div className="bofa-kv-row">
                <span>Held side</span>
                <span>{state.market.position.detected ? state.market.position.side ?? '—' : 'Not visible'}</span>
              </div>
              <div className="bofa-kv-row">
                <span>Avg entry</span>
                <span className="bofa-mono">
                  {state.market.position.avgPriceCents !== null ? formatCents(state.market.position.avgPriceCents) : '—'}
                </span>
              </div>
              <div className="bofa-kv-row">
                <span>Exitable now ({ladderSide})</span>
                <span className="bofa-mono">
                  {ladderSide === 'UP'
                    ? state.analytics.fillability.upSellNowShares ?? '—'
                    : state.analytics.fillability.downSellNowShares ?? '—'}{' '}
                  sh
                </span>
              </div>
              <div className="bofa-kv-row">
                <span>Exit at / above target (visible)</span>
                <span className="bofa-mono">{roundTrip ? `${Math.round(roundTrip.sharesAtTargetOrAbove)} sh` : '—'}</span>
              </div>
              <div className="bofa-kv-row">
                <span>Exit quality</span>
                <span>{state.analytics.positionRecoveryWindow ? 'Exit path improving' : state.analytics.positionMayBeStuck ? 'Thin / stuck risk' : 'Mixed'}</span>
              </div>
            </section>
          )}

          {mainTab === 'more' && (
            <section className="bofa-card">
              <div className="bofa-section-title">Layout</div>
              <div className="bofa-mini-title">Size</div>
              <div className="bofa-actions-row">
                <button className="bofa-copy" type="button" onClick={() => props.onSetPanelPreset('compact')}>
                  Compact
                </button>
                <button className="bofa-copy" type="button" onClick={() => props.onSetPanelPreset('standard')}>
                  Standard
                </button>
                <button className="bofa-copy" type="button" onClick={() => props.onSetPanelPreset('wide')}>
                  Wide
                </button>
              </div>
              <div className="bofa-mini-title">Orientation</div>
              <div className="bofa-actions-row">
                <button
                  className={`bofa-copy ${props.layoutMode === 'stacked' ? 'bofa-copy-active' : ''}`}
                  type="button"
                  onClick={() => props.onSetLayoutMode('stacked')}
                >
                  Stacked
                </button>
                <button
                  className={`bofa-copy ${props.layoutMode === 'split' ? 'bofa-copy-active' : ''}`}
                  type="button"
                  onClick={() => props.onSetLayoutMode('split')}
                >
                  Split
                </button>
                <button
                  className={`bofa-copy ${props.compactMode ? 'bofa-copy-active' : ''}`}
                  type="button"
                  onClick={() => props.onSetCompactMode(!props.compactMode)}
                >
                  {props.compactMode ? 'Compact On' : 'Compact Off'}
                </button>
              </div>
              <div className="bofa-actions-row">
                <button className="bofa-copy" type="button" onClick={props.onResetPosition}>
                  Reset position
                </button>
                <button className="bofa-copy" type="button" onClick={openDashboard}>
                  Open dashboard
                </button>
              </div>
              <div className="bofa-empty">
                Compact shrinks spacing. Stacked puts wide sections one above another so scrolling feels easier.
              </div>
            </section>
          )}

          {mainTab === 'more' && (
            <section className="bofa-card">
              <div className="bofa-section-title">Bridge</div>
              <div className="bofa-kv-row">
                <span>Status</span>
                <span className="bofa-mono">{bridgeHealth}</span>
              </div>
              <label className="bofa-field bofa-field-wide">
                <span className="bofa-field-label">Market slug override (optional)</span>
                <input
                  className="bofa-field-input bofa-mono"
                  onChange={(e) => {
                    setBridgeSlug(e.target.value);
                  }}
                  placeholder="will-bitcoin-hit-100k"
                  type="text"
                  value={bridgeSlug}
                />
              </label>
              <div className="bofa-actions-row">
                <button
                  className="bofa-copy"
                  type="button"
                  onClick={() => {
                    setBridgeSlugOverride(bridgeSlug);
                    setBridgeSlug(getBridgeSlugOverride() ?? '');
                  }}
                >
                  Save slug
                </button>
                <button
                  className="bofa-copy"
                  type="button"
                  onClick={() => {
                    setBridgeSlugOverride('');
                    setBridgeSlug('');
                  }}
                >
                  Clear
                </button>
              </div>
              <div className="bofa-empty">
                If the assistant falls back, set this to the exact Bullpen/Polymarket slug for the current market.
              </div>
            </section>
          )}

          {mainTab === 'more' && (
          <section className="bofa-card bofa-events-compact">
            <div className="bofa-section-title">Events</div>
            {state && state.events.length > 0 ? (
              <div className="bofa-event-list bofa-event-compact">
                {state.events.slice(0, 6).map((eventItem) => (
                  <div className="bofa-event" key={eventItem.id}>
                    <div className="bofa-event-time bofa-mono">
                      {new Date(eventItem.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                    </div>
                    <div className="bofa-event-message">{eventItem.message}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="bofa-empty">No events yet.</div>
            )}
          </section>
          )}

          {mainTab === 'more' && (
          <section className="bofa-card bofa-debug-card">
            <div className="bofa-section-title">Inspect</div>
            <div className="bofa-actions-row">
              <button className="bofa-copy" type="button" onClick={props.onToggleMock}>
                {state?.mockMode ? 'Mock On' : 'Mock Off'}
              </button>
              <button className="bofa-copy" type="button" onClick={props.onToggleDebug}>
                {state?.debugMode ? 'Debug On' : 'Debug Off'}
              </button>
              <button className="bofa-copy" type="button" onClick={props.onCopyRaw}>
                Copy Raw
              </button>
            </div>
            {state?.debugMode ? (
              <pre className="bofa-debug">
                {JSON.stringify(
                  {
                    notes: state.market.raw.debugNotes,
                    extracted: {
                      marketTitle: state.market.raw.marketTitle,
                      timerText: state.market.raw.timerText,
                      upPriceText: state.market.raw.upPriceText,
                      downPriceText: state.market.raw.downPriceText,
                      bestBidText: state.market.raw.bestBidText,
                      bestAskText: state.market.raw.bestAskText,
                    },
                  },
                  null,
                  2,
                )}
              </pre>
            ) : (
              <div className="bofa-empty">Debug off.</div>
            )}
          </section>
          )}
        </div>

        {showScrollTop ? (
          <button
            aria-label="Scroll panel to top"
            className="bofa-scroll-top-btn"
            type="button"
            onClick={() => {
              bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          >
            ↑
          </button>
        ) : null}
        </>
      )}

      {!props.collapsed ? (
        <div
          aria-hidden
          className="bofa-resize-handle"
          title="Drag corner to resize"
          onPointerDown={(event) => {
            event.stopPropagation();
            (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
            props.onResizeStart(event);
          }}
        />
      ) : null}
    </div>
  );
}
