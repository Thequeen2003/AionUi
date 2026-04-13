import React, { useEffect, useMemo, useState } from 'react';
import type {
  AssistantState,
  BookLadderLevel,
  BookPathStrength,
  ExecutionBookLevel,
  ExecutionRealitySnapshot,
  OutcomeBookTranslation,
  RecentFill,
  TradeCheckSide,
} from '../shared/types';
import { formatCents } from '../utils/format';
import { formatRelativeTime } from '../utils/time';
import { buildBookTranslation } from './bookTranslationEngine';
import { buildExecutionReality } from './executionRealityEngine';
import { parseTradeNumber } from './roundTripEngine';

export type ExecutionTabId = 'display' | 'buys' | 'sells' | 'mismatch' | 'roundtrip' | 'tape' | 'pressure';

const TABS: Array<{ id: ExecutionTabId; label: string }> = [
  { id: 'display', label: 'Display' },
  { id: 'buys', label: 'Buy' },
  { id: 'sells', label: 'Sell' },
  { id: 'mismatch', label: 'Gap' },
  { id: 'roundtrip', label: 'Round-trip' },
  { id: 'tape', label: 'Tape' },
  { id: 'pressure', label: 'Flow' },
];

function mismatchWord(band: string): string {
  if (band === 'very_high') return 'Very high';
  if (band === 'high') return 'High';
  if (band === 'moderate') return 'Moderate';
  return 'Low';
}

function rtQualityWord(q: string): string {
  if (q === 'strong') return 'Strong';
  if (q === 'moderate') return 'Moderate';
  if (q === 'weak') return 'Weak';
  return 'None';
}

function trapWord(t: string): string {
  if (t === 'low') return 'Low';
  if (t === 'medium') return 'Medium';
  return 'High';
}

function pushLabel(p: string): string {
  if (p === 'UP') return 'UP';
  if (p === 'DOWN') return 'DOWN';
  return 'Neutral';
}

function sharePressureShort(s: string): string {
  if (s === 'BUYING') return 'Buying';
  if (s === 'SELLING') return 'Selling';
  return 'Neutral';
}

function confidenceWord(c: string): string {
  if (c === 'low') return 'Low';
  if (c === 'medium') return 'Medium';
  return 'High';
}

function heroClass(tone: 'green' | 'yellow' | 'red' | 'blue'): string {
  if (tone === 'green') return 'bofa-exec-hero bofa-exec-hero-green';
  if (tone === 'yellow') return 'bofa-exec-hero bofa-exec-hero-yellow';
  if (tone === 'red') return 'bofa-exec-hero bofa-exec-hero-red';
  return 'bofa-exec-hero bofa-exec-hero-blue';
}

function yn(v: boolean): string {
  return v ? 'Yes' : 'No';
}

function betterLabel(side: 'UP' | 'DOWN' | 'tie'): string {
  if (side === 'tie') return 'Roughly even';
  return side;
}

function formatTapeShares(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (Math.abs(value) >= 100) return `${Math.round(value)}`;
  if (Math.abs(value) >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

function printLine(fill: RecentFill): string {
  const side = fill.side === 'buy' ? 'BUY' : fill.side === 'sell' ? 'SELL' : 'PRINT';
  const outcome = fill.outcome ? ` ${fill.outcome.toUpperCase()}` : '';
  const shares = fill.size !== null ? `${formatTapeShares(fill.size)} sh` : 'n/a';
  const price = fill.priceCents !== null ? ` @ ${formatCents(fill.priceCents)}` : '';
  const usd = fill.usdValue !== null ? ` · $${fill.usdValue.toFixed(2)}` : '';
  return `${side}${outcome} ${shares}${price}${usd}`;
}

function buildTapeConsole(fills: RecentFill[]): Array<{
  buyShares: number;
  prints: RecentFill[];
  secondKey: string;
  secondLabel: string;
  sellShares: number;
}> {
  const grouped = new Map<string, {
    buyShares: number;
    prints: RecentFill[];
    secondKey: string;
    secondLabel: string;
    sellShares: number;
  }>();

  const sorted = [...fills]
    .filter((fill) => fill.timestampMs !== null || fill.timestampLabel !== null)
    .sort((left, right) => (right.timestampMs ?? 0) - (left.timestampMs ?? 0));

  for (const fill of sorted.slice(0, 40)) {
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

  return [...grouped.values()].slice(0, 12);
}

function pathStrengthWord(s: BookPathStrength): string {
  if (s === 'strong') return 'strong';
  if (s === 'partial') return 'partial';
  return 'weak';
}

/** Up to 100 rungs shown, 10 per tab (1–10, 11–20, …). */
const LADDER_MAX_RUNGS = 100;
const LADDER_DISTANCE_TABS = 4;
const LADDER_RUNGS_PER_DISTANCE_TAB = Math.ceil(LADDER_MAX_RUNGS / LADDER_DISTANCE_TABS);

function BookLadderPaged({
  rows,
  outcomeSide,
  ledgerKey,
  sectionTitle,
}: {
  rows: BookLadderLevel[];
  outcomeSide: 'UP' | 'DOWN';
  ledgerKey: 'entry' | 'exit';
  sectionTitle: string;
}): React.ReactElement {
  const capped = useMemo(() => rows.slice(0, LADDER_MAX_RUNGS), [rows]);
  const [distanceTab, setDistanceTab] = useState(0);
  const distanceTabCount = Math.min(LADDER_DISTANCE_TABS, Math.max(1, Math.ceil(capped.length / LADDER_RUNGS_PER_DISTANCE_TAB) || 1));

  useEffect(() => {
    setDistanceTab(0);
  }, [outcomeSide, ledgerKey]);

  useEffect(() => {
    if (distanceTab >= distanceTabCount) {
      setDistanceTab(Math.max(0, distanceTabCount - 1));
    }
  }, [distanceTab, distanceTabCount]);

  const start = distanceTab * LADDER_RUNGS_PER_DISTANCE_TAB;
  const pageRows = capped.slice(start, start + LADDER_RUNGS_PER_DISTANCE_TAB);
  const last = capped[capped.length - 1];

  return (
    <div className="bofa-bt-ladder-block">
      <div className="bofa-bt-ladder-h">{sectionTitle}</div>
      {capped.length === 0 ? (
        <div className="bofa-bt-ladder-empty">
          {ledgerKey === 'entry' ? 'No visible ask rungs' : 'No visible bid rungs'}
        </div>
      ) : (
        <>
          <div className="bofa-rung-tabs" role="tablist" aria-label={`${sectionTitle} distance pages`}>
            {Array.from({ length: distanceTabCount }, (_, i) => {
              const lo = i * LADDER_RUNGS_PER_DISTANCE_TAB + 1;
              const hi = Math.min((i + 1) * LADDER_RUNGS_PER_DISTANCE_TAB, capped.length);
              return (
                <button
                  aria-selected={distanceTab === i}
                  className={`bofa-rung-tab ${distanceTab === i ? 'on' : ''}`}
                  key={`${ledgerKey}-${outcomeSide}-${lo}-${hi}`}
                  role="tab"
                  type="button"
                  onClick={() => {
                    setDistanceTab(i);
                  }}
                >
                  {lo}–{hi}
                </button>
              );
            })}
          </div>
          {rows.length > LADDER_MAX_RUNGS ? (
            <p className="bofa-bt-ladder-cap-note">
              Showing rungs 1–{LADDER_MAX_RUNGS} of {rows.length} (tap tabs to scan by distance).
            </p>
          ) : null}
          <div className="bofa-bt-ladder-scroll bofa-custom-scroll">
            {pageRows.map((row, idx) => {
              const rungNo = start + idx + 1;
              return (
                <div
                  className="bofa-bt-ladder-row"
                  key={`${ledgerKey}-${outcomeSide}-${row.priceCents}-${start + idx}`}
                >
                  <span className="bofa-bt-rung-num bofa-mono" title="Rung # in this ladder">
                    {rungNo}
                  </span>
                  <span className="bofa-mono">{formatCents(row.priceCents)}</span>
                  <span className="bofa-bt-ladder-dash">—</span>
                  <span className="bofa-mono">{row.shares}</span>
                  <span className="bofa-bt-ladder-cum bofa-mono">cum {row.cumulative}</span>
                </div>
              );
            })}
          </div>
          {last ? (
            <div className="bofa-bt-ladder-footer bofa-mono">
              Full ladder cumulative through {formatCents(last.priceCents)}: {last.cumulative} shares
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function OutcomeOrderBookBlock({ outcome }: { outcome: OutcomeBookTranslation }): React.ReactElement {
  const fb = outcome.fullBook;
  const [showAllLevels, setShowAllLevels] = useState(false);

  const topBuyable = fb.entryLadder.slice(0, 5);
  const topSellable = fb.exitLadder.slice(0, 5);

  return (
    <article className="bofa-bt-order-section">
      <div className="bofa-bt-order-head">
        <h3 className="bofa-bt-order-title">{outcome.side}</h3>
        <span className="bofa-bt-path-pill bofa-mono" title="From visible cumulative depth only">
          {pathStrengthWord(fb.pathStrength)}
        </span>
      </div>

      <p className="bofa-bt-side-lede">Live resting ladder only — compact translation, not a prediction.</p>

      <div className="bofa-bt-ladder-block">
        <div className="bofa-bt-ladder-h">1 · Buyable levels (you buy from sellers)</div>
        {topBuyable.length === 0 ? (
          <div className="bofa-bt-ladder-empty">No visible sellers (asks) in this snapshot.</div>
        ) : (
          <>
            {topBuyable.map((row, idx) => (
              <div className="bofa-bt-ladder-row" key={`buyable-top-${outcome.side}-${row.priceCents}-${idx}`}>
                <span className="bofa-bt-rung-num bofa-mono" title="Nearest-first level">
                  {idx + 1}
                </span>
                <span className="bofa-mono">{formatCents(row.priceCents)}</span>
                <span className="bofa-bt-ladder-dash">—</span>
                <span className="bofa-mono">{row.shares} sh</span>
              </div>
            ))}
            <div className="bofa-bt-ladder-footer bofa-mono">Visible buyable total: {fb.cumulativeEntryVisible} sh</div>
          </>
        )}
      </div>

      <div className="bofa-bt-ladder-block">
        <div className="bofa-bt-ladder-h">2 · Sellable levels (you sell to buyers)</div>
        {topSellable.length === 0 ? (
          <div className="bofa-bt-ladder-empty">No visible buyers (bids) in this snapshot.</div>
        ) : (
          <>
            {topSellable.map((row, idx) => (
              <div className="bofa-bt-ladder-row" key={`sellable-top-${outcome.side}-${row.priceCents}-${idx}`}>
                <span className="bofa-bt-rung-num bofa-mono" title="Nearest-first level">
                  {idx + 1}
                </span>
                <span className="bofa-mono">{formatCents(row.priceCents)}</span>
                <span className="bofa-bt-ladder-dash">—</span>
                <span className="bofa-mono">{row.shares} sh</span>
              </div>
            ))}
            <div className="bofa-bt-ladder-footer bofa-mono">Visible sellable total: {fb.cumulativeExitVisible} sh</div>
          </>
        )}
      </div>

      <div className="bofa-actions-row">
        <button
          className="bofa-copy"
          type="button"
          onClick={() => {
            setShowAllLevels((v) => !v);
          }}
        >
          {showAllLevels ? 'Hide full ladder' : 'Show full ladder'}
        </button>
      </div>

      {showAllLevels ? (
        <>
          <BookLadderPaged ledgerKey="entry" outcomeSide={outcome.side} rows={fb.entryLadder} sectionTitle="Buyable asks (full ladder)" />
          <BookLadderPaged ledgerKey="exit" outcomeSide={outcome.side} rows={fb.exitLadder} sectionTitle="Sellable bids (full ladder)" />
        </>
      ) : null}

      <div className="bofa-bt-plain-wrap bofa-bt-translator-open">
        <div className="bofa-bt-plain-label">3 · What this means</div>
        {fb.counterpartyPlainEnglish.map((line, index) => (
          <p className="bofa-bt-plain-line" key={`${outcome.side}-pe-${index}`}>
            {line}
          </p>
        ))}
      </div>

      {outcome.offDisplaySummary ? (
        <p className="bofa-bt-off-display bofa-bt-off-display-tight">{outcome.offDisplaySummary}</p>
      ) : null}
      <p className="bofa-bt-meaning bofa-bt-meaning-tight">{outcome.meaningLine}</p>

    </article>
  );
}

function DepthTableBuy({ levels, needLabel }: { levels: ExecutionBookLevel[]; needLabel: string }): React.ReactElement {
  return (
    <div className="bofa-exec-depth-wrap">
      <div className="bofa-exec-depth-head">
        <span>Price</span>
        <span>Available</span>
        <span>Cum lift</span>
        <span>{needLabel}</span>
      </div>
      <div className="bofa-custom-scroll">
        {levels.map((row, index) => (
          <div className="bofa-exec-depth-row" key={`b-${index}-${row.priceCents}`}>
            <span className="bofa-mono">{formatCents(row.priceCents)}</span>
            <span className="bofa-mono">{row.sizeAtLevel !== null ? `${Math.round(row.sizeAtLevel)} sh` : '—'}</span>
            <span className="bofa-mono dim">{Math.round(row.cumulativeInside)}</span>
            <span className={row.completesFullNeed === true ? 'bofa-exec-full-ok' : row.completesFullNeed === false ? 'bofa-exec-full-no' : 'bofa-exec-full-na'}>
              {row.completesFullNeed === null ? '—' : row.completesFullNeed ? '✓' : '·'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function DepthTableSell({ levels, needLabel }: { levels: ExecutionBookLevel[]; needLabel: string }): React.ReactElement {
  return (
    <div className="bofa-exec-depth-wrap">
      <div className="bofa-exec-depth-head">
        <span>Price</span>
        <span>Buyers for</span>
        <span>Cum hit</span>
        <span>{needLabel}</span>
      </div>
      <div className="bofa-custom-scroll">
        {levels.map((row, index) => (
          <div className="bofa-exec-depth-row" key={`s-${index}-${row.priceCents}`}>
            <span className="bofa-mono">{formatCents(row.priceCents)}</span>
            <span className="bofa-mono">{row.sizeAtLevel !== null ? `${Math.round(row.sizeAtLevel)} sh` : '—'}</span>
            <span className="bofa-mono dim">{Math.round(row.cumulativeInside)}</span>
            <span className={row.completesFullNeed === true ? 'bofa-exec-full-ok' : row.completesFullNeed === false ? 'bofa-exec-full-no' : 'bofa-exec-full-na'}>
              {row.completesFullNeed === null ? '—' : row.completesFullNeed ? '✓' : '·'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function TradeWalkBlock({ exec }: { exec: ExecutionRealitySnapshot }): React.ReactElement | null {
  const tw = exec.tradeWalk;
  if (!tw) {
    return (
      <p className="bofa-exec-hint bofa-exec-hint-tight">
        Optional: enter a share count to see whether that exact size completes on the visible ladder.
      </p>
    );
  }

  const best = exec.bestFillableBuyCents;
  const tier = tw.sellAtOrAboveSecondTier;

  return (
    <div className="bofa-exec-walk">
      <div className="bofa-exec-walk-title">Size check (optional)</div>
      <div className="bofa-exec-kv">
        <span>Need</span>
        <span className="bofa-mono">{tw.needShares} shares</span>
      </div>
      <div className="bofa-exec-kv">
        <span>{best !== null ? `Can buy at ${best}¢ now` : 'Can buy at best ask now'}</span>
        <span className={tw.fullNeedAtBestAskOnly ? 'bofa-exec-yes' : 'bofa-exec-warn'}>
          {tw.fullNeedAtBestAskOnly ? `Full ${tw.needShares}` : `${tw.sharesAtBestAskOnly} only`}
        </span>
      </div>
      <div className="bofa-exec-kv">
        <span>Complete full buy walking asks</span>
        <span className={tw.canCompleteFullBuyWalk ? 'bofa-exec-yes' : 'bofa-exec-no'}>
          {tw.canCompleteFullBuyWalk
            ? tw.buyCompletesThroughPriceCents !== null
              ? `Yes · through ${formatCents(tw.buyCompletesThroughPriceCents)}`
              : 'Yes'
            : 'No (visible depth)'}
        </span>
      </div>
      <div className="bofa-exec-kv">
        <span>Complete full sell walking bids</span>
        <span className={tw.canCompleteFullSellWalk ? 'bofa-exec-yes' : 'bofa-exec-no'}>
          {tw.canCompleteFullSellWalk
            ? tw.worstBidHitForFullSellCents !== null
              ? `Yes · down to ${formatCents(tw.worstBidHitForFullSellCents)}`
              : 'Yes'
            : 'No (visible depth)'}
        </span>
      </div>
      {tier ? (
        <div className="bofa-exec-kv">
          <span>{`Sell full ${tw.needShares} at bids ≥ ${tier.thresholdCents}¢`}</span>
          <span className={tier.satisfiesFullNeed ? 'bofa-exec-yes' : 'bofa-exec-no'}>
            {yn(tier.satisfiesFullNeed)} ({Math.round(tier.cumulativeShares)} sh resting)
          </span>
        </div>
      ) : null}
    </div>
  );
}

interface ExecutionRealityPanelProps {
  state: AssistantState;
  focusSide: TradeCheckSide;
  onFocusSide: (side: TradeCheckSide) => void;
}

export function ExecutionRealityPanel(props: ExecutionRealityPanelProps): React.ReactElement {
  const { state, focusSide, onFocusSide } = props;
  const [bookSideTab, setBookSideTab] = useState<'UP' | 'DOWN' | 'COMPARE'>('UP');
  const [tab, setTab] = useState<ExecutionTabId>('mismatch');
  const [needRaw, setNeedRaw] = useState('');

  const book = useMemo(() => buildBookTranslation(state), [state]);

  const setBookTab = (next: 'UP' | 'DOWN' | 'COMPARE'): void => {
    setBookSideTab(next);
    if (next === 'UP' || next === 'DOWN') {
      onFocusSide(next);
    }
  };

  const tradeNeed = useMemo(() => parseTradeNumber(needRaw), [needRaw]);
  const tradeNeedArg = tradeNeed !== null && tradeNeed > 0 ? tradeNeed : undefined;
  const exec = useMemo(
    () => buildExecutionReality(state, focusSide, tradeNeedArg),
    [state, focusSide, tradeNeedArg],
  );
  const tapeConsole = useMemo(() => buildTapeConsole(state.market.recentFills), [state.market.recentFills]);
  const needColLabel = tradeNeedArg !== undefined ? `Full ${tradeNeedArg}` : 'Full size';

  const tabBody = (() => {
    switch (tab) {
      case 'display':
        return (
          <div className="bofa-exec-tab-inner">
            <p className="bofa-exec-lead">Headline display prices (may differ from top-of-book).</p>
            <div className="bofa-exec-kv">
              <span>Display UP</span>
              <span className="bofa-mono">{exec.displayUpCents !== null ? formatCents(exec.displayUpCents) : '—'}</span>
            </div>
            <div className="bofa-exec-kv">
              <span>Display DOWN</span>
              <span className="bofa-mono">{exec.displayDownCents !== null ? formatCents(exec.displayDownCents) : '—'}</span>
            </div>
            <div className="bofa-exec-kv bofa-exec-kv-strong">
              <span>Ladder focus ({focusSide})</span>
              <span className="bofa-mono">{exec.displayFocusCents !== null ? formatCents(exec.displayFocusCents) : '—'}</span>
            </div>
          </div>
        );
      case 'buys':
        return (
          <div className="bofa-exec-tab-inner">
            <p className="bofa-exec-lead">Raw ask ladder for {focusSide} (lift = buy).</p>
            <TradeWalkBlock exec={exec} />
            {exec.fillableBuys.length === 0 ? (
              <div className="bofa-empty">No ask depth detected.</div>
            ) : (
              <DepthTableBuy levels={exec.fillableBuys} needLabel={needColLabel} />
            )}
          </div>
        );
      case 'sells':
        return (
          <div className="bofa-exec-tab-inner">
            <p className="bofa-exec-lead">Raw bid ladder for {focusSide} (hit = sell).</p>
            <TradeWalkBlock exec={exec} />
            {exec.fillableSells.length === 0 ? (
              <div className="bofa-empty">No bid depth detected.</div>
            ) : (
              <DepthTableSell levels={exec.fillableSells} needLabel={needColLabel} />
            )}
          </div>
        );
      case 'mismatch':
        return (
          <div className="bofa-exec-tab-inner">
            <div className="bofa-exec-kv">
              <span>Display ({focusSide})</span>
              <span className="bofa-mono">{exec.displayFocusCents !== null ? formatCents(exec.displayFocusCents) : '—'}</span>
            </div>
            <div className="bofa-exec-kv">
              <span>Best lift (ask)</span>
              <span className="bofa-mono">{exec.bestFillableBuyCents !== null ? formatCents(exec.bestFillableBuyCents) : '—'}</span>
            </div>
            <div className="bofa-exec-kv">
              <span>Best hit (bid)</span>
              <span className="bofa-mono">{exec.bestFillableSellCents !== null ? formatCents(exec.bestFillableSellCents) : '—'}</span>
            </div>
            <div className="bofa-exec-kv">
              <span>Buy gap (display − ask)</span>
              <span className={`bofa-mono ${exec.buyGapCents !== null && exec.buyGapCents > 3 ? 'bofa-exec-gap-pos' : ''}`}>
                {exec.buyGapCents !== null ? `${exec.buyGapCents > 0 ? '+' : ''}${exec.buyGapCents}¢` : '—'}
              </span>
            </div>
            <div className="bofa-exec-kv">
              <span>Sell gap (bid − display)</span>
              <span className={`bofa-mono ${exec.sellGapCents !== null && exec.sellGapCents > 3 ? 'bofa-exec-gap-pos' : ''}`}>
                {exec.sellGapCents !== null ? `${exec.sellGapCents > 0 ? '+' : ''}${exec.sellGapCents}¢` : '—'}
              </span>
            </div>
            <div className="bofa-exec-kv bofa-exec-kv-strong">
              <span>Display mismatch</span>
              <span>{mismatchWord(exec.mismatchBand)}</span>
            </div>
            <p className="bofa-exec-hint">Main read is above — this tab is for headline vs executable price.</p>
          </div>
        );
      case 'roundtrip':
        return (
          <div className="bofa-exec-tab-inner">
            <TradeWalkBlock exec={exec} />
            <div className="bofa-exec-kv">
              <span>Best ask (probe size)</span>
              <span className="bofa-mono">
                {exec.roundTrip.entryCents !== null ? formatCents(exec.roundTrip.entryCents) : '—'}
                {exec.roundTrip.entryShares !== null ? ` · ${Math.round(exec.roundTrip.entryShares)} sh` : ''}
              </span>
            </div>
            <div className="bofa-exec-kv">
              <span>Best bid</span>
              <span className="bofa-mono">{exec.roundTrip.bestResaleCents !== null ? formatCents(exec.roundTrip.bestResaleCents) : '—'}</span>
            </div>
            <div className="bofa-exec-kv">
              <span>Bid above ask?</span>
              <span className={exec.roundTrip.canResellAboveEntry ? 'bofa-exec-yes' : 'bofa-exec-no'}>
                {exec.roundTrip.canResellAboveEntry ? 'Yes' : 'No'}
              </span>
            </div>
            <div className="bofa-exec-kv">
              <span>Profitable exit shares (probe)</span>
              <span className="bofa-mono">{Math.round(exec.roundTrip.profitableSharesVisible)}</span>
            </div>
            <div className="bofa-exec-kv">
              <span>Round-trip quality</span>
              <span>{rtQualityWord(exec.roundTrip.quality)}</span>
            </div>
            <div className="bofa-exec-kv bofa-exec-kv-strong">
              <span>Trap risk</span>
              <span className={`trap-${exec.roundTrip.trapRisk}`}>{trapWord(exec.roundTrip.trapRisk)}</span>
            </div>
          </div>
        );
      case 'pressure':
        return (
          <div className="bofa-exec-tab-inner">
            <div className="bofa-exec-kv">
              <span>Next {exec.pressure.timeWindowLabel} pressure</span>
              <span className={`bofa-exec-push ${exec.pressure.push15s === 'UP' ? 'up' : exec.pressure.push15s === 'DOWN' ? 'down' : ''}`}>
                {pushLabel(exec.pressure.push15s)}
              </span>
            </div>
            <div className="bofa-exec-kv">
              <span>Share flow</span>
              <span>{sharePressureShort(exec.pressure.sharePressure)}</span>
            </div>
            <div className="bofa-exec-kv">
              <span>Confidence</span>
              <span>{confidenceWord(exec.pressure.confidence)}</span>
            </div>
            <p className="bofa-exec-pressure-why">{exec.pressure.reason}</p>
          </div>
        );
      case 'tape':
        return (
          <div className="bofa-exec-tab-inner">
            <p className="bofa-exec-lead">Recent trades grouped by second so buys and sells are visible as a running console.</p>
            {tapeConsole.length === 0 ? (
              <div className="bofa-empty">No recent trade prints from Bullpen yet.</div>
            ) : (
              <div className="bofa-tape-console">
                {tapeConsole.map((bucket) => (
                  <div className="bofa-tape-second" key={bucket.secondKey}>
                    <div className="bofa-tape-second-head">
                      <span className="bofa-mono">{bucket.secondLabel}</span>
                      <span className="bofa-tape-chip buy">Buy {formatTapeShares(bucket.buyShares)} sh</span>
                      <span className="bofa-tape-chip sell">Sell {formatTapeShares(bucket.sellShares)} sh</span>
                    </div>
                    <div className="bofa-tape-print-list">
                      {bucket.prints.map((fill, index) => (
                        <div
                          className={`bofa-tape-print ${fill.side === 'buy' ? 'buy' : fill.side === 'sell' ? 'sell' : ''}`}
                          key={`${bucket.secondKey}-${fill.timestampIso ?? fill.timestampLabel ?? index}-${index}`}
                        >
                          <span className="bofa-mono">{printLine(fill)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      default:
        return null;
    }
  })();

  return (
    <section className="bofa-card bofa-exec-shell">
      <div className="bofa-exec-top">
        <div>
          <div className="bofa-exec-badge">Live book</div>
          <div className="bofa-exec-sub">{book.statusLine}</div>
        </div>
      </div>

      {!book.ready ? (
        <div className="bofa-bt-empty">
          <p className="bofa-exec-lead">Open a market page so UP/DOWN books can load.</p>
        </div>
      ) : (
        <>
          <div className="bofa-bt-callout bofa-bt-callout-compact">
            <p className="bofa-bt-callout-one">{book.executableExplainerLine}</p>
          </div>

          <div className="bofa-bt-display-bar">
            <span className="bofa-bt-display-bar-label">DISPLAY</span>
            <span className="bofa-mono bofa-bt-display-bar-val">
              UP {book.up.displayPriceCents !== null ? formatCents(book.up.displayPriceCents) : '—'} / DOWN{' '}
              {book.down.displayPriceCents !== null ? formatCents(book.down.displayPriceCents) : '—'}
            </span>
          </div>

          <div className="bofa-sq-tabs bofa-sq-tabs-book" role="tablist" aria-label="Outcome book">
            <button
              className={`bofa-sq-tab ${bookSideTab === 'UP' ? 'on' : ''}`}
              type="button"
              role="tab"
              aria-selected={bookSideTab === 'UP'}
              onClick={() => {
                setBookTab('UP');
              }}
            >
              UP
            </button>
            <button
              className={`bofa-sq-tab ${bookSideTab === 'DOWN' ? 'on' : ''}`}
              type="button"
              role="tab"
              aria-selected={bookSideTab === 'DOWN'}
              onClick={() => {
                setBookTab('DOWN');
              }}
            >
              DOWN
            </button>
            <button
              className={`bofa-sq-tab ${bookSideTab === 'COMPARE' ? 'on' : ''}`}
              type="button"
              role="tab"
              aria-selected={bookSideTab === 'COMPARE'}
              onClick={() => {
                setBookTab('COMPARE');
              }}
            >
              Compare
            </button>
          </div>

          <p className="bofa-bt-full-book-hint">Tap UP or DOWN for that side. Compare = UP vs DOWN entry/exit from the same snapshot.</p>

          {bookSideTab === 'UP' ? <OutcomeOrderBookBlock outcome={book.up} /> : null}
          {bookSideTab === 'DOWN' ? <OutcomeOrderBookBlock outcome={book.down} /> : null}

          {bookSideTab === 'COMPARE' ? (
            <>
              <div className="bofa-bt-compare">
                <div className="bofa-bt-compare-row">
                  <span>Stronger entry side (more ask depth, first 3 rungs)</span>
                  <span className="bofa-mono">{betterLabel(book.betterEntrySide)}</span>
                </div>
                <div className="bofa-bt-compare-row">
                  <span>Stronger exit side (more bid depth, first 3 rungs)</span>
                  <span className="bofa-mono">{betterLabel(book.betterExitSide)}</span>
                </div>
              </div>

              <div className={`bofa-bt-interpret ${heroClass('blue')}`}>
                <div className="bofa-bt-interpret-label">Same snapshot, both sides</div>
                <ul className="bofa-bt-interpret-bullets">
                  {book.crossBookPathBullets.map((line, index) => (
                    <li key={`cb-${index}`}>{line}</li>
                  ))}
                </ul>
                <div className="bofa-bt-interpret-title">{book.interpretationTitle}</div>
                <p className="bofa-bt-interpret-body">{book.interpretationBody}</p>
              </div>

              <p className="bofa-bt-tape">
                <span className="bofa-bt-tape-label">Prints / flow</span>{' '}
                <span className="bofa-bt-tape-body">{book.tapeLine}</span>
                <span className="bofa-bt-tape-hint"> — separate from resting bids/asks above</span>
              </p>
              <details className="bofa-bt-mechanics-details">
                <summary className="bofa-bt-mechanics-summary">Why headline can differ</summary>
                <p className="bofa-bt-callout-sub">{book.displayMechanicsLine}</p>
              </details>
            </>
          ) : null}
        </>
      )}

      <details className="bofa-bt-advanced">
        <summary className="bofa-bt-advanced-summary">More — depth tables, size check</summary>
        <div className="bofa-bt-advanced-inner">
          <div className={heroClass(exec.opportunityTone)}>
            <div className="bofa-exec-hero-label">Mismatch signal</div>
            <div className="bofa-exec-hero-title">{exec.opportunityType}</div>
            <p className="bofa-exec-hero-line">{exec.opportunityLine}</p>
          </div>

          <div className="bofa-exec-need-row bofa-exec-need-row-adv">
            <label className="bofa-exec-need-label" htmlFor="bofa-exec-need">
              Optional size (shares)
            </label>
            <input
              className="bofa-exec-need-input bofa-mono"
              id="bofa-exec-need"
              inputMode="numeric"
              onChange={(e) => {
                setNeedRaw(e.target.value);
              }}
              placeholder="Shares"
              type="text"
              value={needRaw}
            />
          </div>

          <div className="bofa-bt-focus-row">
            <span className="bofa-bt-focus-label">Ladder focus</span>
            <div className="bofa-seg bofa-seg-compact">
              <button
                className={`bofa-seg-btn ${focusSide === 'UP' ? 'on' : ''}`}
                type="button"
                onClick={() => {
                  onFocusSide('UP');
                }}
              >
                UP
              </button>
              <button
                className={`bofa-seg-btn ${focusSide === 'DOWN' ? 'on' : ''}`}
                type="button"
                onClick={() => {
                  onFocusSide('DOWN');
                }}
              >
                DOWN
              </button>
            </div>
          </div>

          <div className="bofa-exec-tabs" role="tablist">
            {TABS.map((item) => (
              <button
                key={item.id}
                className={`bofa-exec-tab ${tab === item.id ? 'on' : ''}`}
                role="tab"
                type="button"
                aria-selected={tab === item.id}
                onClick={() => {
                  setTab(item.id);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="bofa-exec-tab-panel" role="tabpanel">
            {tabBody}
          </div>
        </div>
      </details>

      <div className="bofa-exec-footer">
        <span className="bofa-pill-muted">Book {formatRelativeTime(state.lastUpdatedAt)}</span>
      </div>
    </section>
  );
}
