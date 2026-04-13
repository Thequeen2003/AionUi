export interface PriceLevel {
  priceCents: number;
  size: number | null;
  side: 'bid' | 'ask' | 'trade';
  label?: string;
}

export interface OutcomeBookSnapshot {
  asks: PriceLevel[];
  bestAsk: PriceLevel | null;
  bestBid: PriceLevel | null;
  bids: PriceLevel[];
  fillableBuyShares: number | null;
  fillableSellShares: number | null;
  spreadCents: number | null;
}

export interface OutcomeQuoteSnapshot {
  bestAskCents: number | null;
  bestBidCents: number | null;
  lastPriceCents: number | null;
  spreadCents: number | null;
}

export interface RecentFill {
  side: 'buy' | 'sell' | 'unknown';
  outcome: string | null;
  priceCents: number | null;
  size: number | null;
  timestampIso: string | null;
  timestampMs: number | null;
  timestampLabel: string | null;
  usdValue: number | null;
}

export interface PositionState {
  detected: boolean;
  side: 'UP' | 'DOWN' | 'UNKNOWN' | null;
  shares: number | null;
  avgPriceCents: number | null;
  note: string | null;
}

export interface OpenOrderState {
  detected: boolean;
  side: 'UP' | 'DOWN' | 'UNKNOWN' | null;
  priceCents: number | null;
  shares: number | null;
  note: string | null;
}

export interface RawMarketSnapshot {
  capturedAt: number;
  pageUrl: string;
  marketTitle: string | null;
  timerText: string | null;
  sideLabels: string[];
  visibleTexts: string[];
  upPriceText: string | null;
  downPriceText: string | null;
  bestBidText: string | null;
  bestAskText: string | null;
  orderBookBidRows: Array<{ label: string; priceText: string | null; sizeText: string | null }>;
  orderBookAskRows: Array<{ label: string; priceText: string | null; sizeText: string | null }>;
  upOrderBookBidRows?: Array<{ label: string; priceText: string | null; sizeText: string | null }>;
  upOrderBookAskRows?: Array<{ label: string; priceText: string | null; sizeText: string | null }>;
  downOrderBookBidRows?: Array<{ label: string; priceText: string | null; sizeText: string | null }>;
  downOrderBookAskRows?: Array<{ label: string; priceText: string | null; sizeText: string | null }>;
  upBestBidText?: string | null;
  upBestAskText?: string | null;
  downBestBidText?: string | null;
  downBestAskText?: string | null;
  recentTradeRows: Array<{
    label: string;
    priceText: string | null;
    sizeText: string | null;
    sideText?: string | null;
    outcomeText?: string | null;
    timestampText?: string | null;
    usdValueText?: string | null;
  }>;
  positionText: string | null;
  openOrderText: string | null;
  debugNotes: string[];
}

export interface MarketState {
  capturedAt: number;
  pageUrl: string;
  marketTitle: string | null;
  timeRemainingText: string | null;
  timeRemainingSeconds: number | null;
  sideLabels: string[];
  upPriceCents: number | null;
  downPriceCents: number | null;
  bestBidCents: number | null;
  bestAskCents: number | null;
  orderBook: OrderBookSnapshot;
  outcomeBooks: {
    DOWN: OutcomeBookSnapshot;
    UP: OutcomeBookSnapshot;
  };
  outcomeQuotes: {
    DOWN: OutcomeQuoteSnapshot;
    UP: OutcomeQuoteSnapshot;
  };
  recentFills: RecentFill[];
  position: PositionState;
  openOrder: OpenOrderState;
  detectionStatus: 'ready' | 'partial' | 'unavailable';
  raw: RawMarketSnapshot;
}

export interface OrderBookSnapshot {
  bestBid: PriceLevel | null;
  bestAsk: PriceLevel | null;
  bids: PriceLevel[];
  asks: PriceLevel[];
  spreadCents: number | null;
  imbalance: number | null;
}

export interface PriceActionSummary {
  upDeltaCents: number | null;
  downDeltaCents: number | null;
  bestBidDeltaCents: number | null;
  bestAskDeltaCents: number | null;
  movementSpeed: 'calm' | 'moderate' | 'fast';
  rapidDrop: boolean;
  rapidSpike: boolean;
  chop: boolean;
  emotionalTone: 'calm' | 'emotional' | 'mixed';
}

export interface FillOpportunitySummary {
  weakSellerOpportunity: boolean;
  aggressiveBuyerOpportunity: boolean;
  exitLiquidityExists: boolean;
  liquidityThin: boolean;
  likelyFlipPossible: boolean;
  tradableWatchZone: boolean;
}

export interface AnalyticsState {
  spreadCents: number | null;
  bidSupportShares: number;
  askResistanceShares: number;
  imbalanceEstimate: number | null;
  fillability: {
    downBuyNowShares: number | null;
    downSellNowShares: number | null;
    upBuyNowShares: number | null;
    upSellNowShares: number | null;
  };
  priceAction: PriceActionSummary;
  fillOpportunity: FillOpportunitySummary;
  positionRecoveryWindow: boolean;
  positionMayBeStuck: boolean;
}

export type SignalKind =
  | 'BUY_LOOKING_FAVORED'
  | 'SELL_LOOKING_FAVORED'
  | 'EXIT_WINDOW_PRESENT'
  | 'NO_CLEAR_LIQUIDITY'
  | 'HIGH_CHOP_STAY_OUT'
  | 'POSITION_MAY_BE_STUCK'
  | 'BUY_ONLY_IF_EXIT_LIQUIDITY_EXISTS'
  | 'WATCH_FOR_PANIC_SELLER'
  | 'WATCH_FOR_FOMO_BUYER'
  | 'WAIT'
  | 'POSSIBLE_FLIP_SETUP'
  | 'LIQUIDITY_TOO_THIN';

export interface SignalState {
  kind: SignalKind;
  reason: string;
  confidence: 'low' | 'medium' | 'high';
  badgeTone: 'green' | 'red' | 'yellow' | 'blue' | 'gray';
}

export interface MarketEvent {
  id: string;
  timestamp: number;
  type:
    | 'market-detected'
    | 'price-spike'
    | 'price-drop'
    | 'spread-widening'
    | 'spread-narrowing'
    | 'bids-strengthening'
    | 'asks-weakening'
    | 'panic-selling'
    | 'buyer-aggression'
    | 'signal-change';
  message: string;
}

export type DirectionalPush = 'UP' | 'DOWN' | 'NEUTRAL';

/** Net aggressive buying vs selling from prints and book share movement. */
export type SharePressure = 'BUYING' | 'SELLING' | 'NEUTRAL';

export interface DirectionalPressureState {
  /** From displayed price + order-book tilt (UP vs DOWN outcome). */
  marketPressure: DirectionalPush;
  /** From share size, bid/ask changes, imbalance, and fills hitting the book. */
  sharePressure: SharePressure;
  confidence: 'low' | 'medium' | 'high';
  /** Forecast horizon label shown in UI (e.g. next 15 seconds). */
  timeWindowLabel: string;
  /** Short combined read: market movement + share flow in plain English. */
  reason: string;
  updatedAt: number;
  /** Seconds until the engine is allowed to refresh (throttled to ~15s). */
  secondsUntilRefresh: number | null;
}

export type TradeCheckSide = 'UP' | 'DOWN';

export type FillTriState = 'yes' | 'no' | 'partial';

export type RoundTripViability = 'bad' | 'weak' | 'good' | 'strong';

export type TrapRiskLevel = 'low' | 'medium' | 'high';

export type RoundTripDecisionKey =
  | 'DO_NOT_ENTER'
  | 'ENTER_SMALL_ONLY'
  | 'GOOD_FLIP_SETUP'
  | 'FULL_ROUND_TRIP'
  | 'HIGH_TRAP'
  | 'EXIT_NOW'
  | 'HOLD_EXIT_WEAK'
  | 'WAIT_INPUT';

export interface TradeCheckInputs {
  side: TradeCheckSide;
  entryCents: number;
  shares: number;
  targetCents: number;
  stopCents: number | null;
}

export interface RoundTripTradeResult {
  inputs: TradeCheckInputs;
  canBuyNow: FillTriState;
  canSellNow: FillTriState;
  canSellAtTarget: FillTriState;
  /** Shares of your size that can be sold into bids at or above target (walked book). */
  exitableSharesAtTargetForSize: number;
  /** Shares filled when lifting asks up to entry limit (walked book). */
  filledBuyShares: number;
  sharesAtTargetOrAbove: number;
  sharesAtBreakevenOrAbove: number;
  sharesBelowEntry: number;
  trapRisk: TrapRiskLevel;
  roundTripViability: RoundTripViability;
  decision: string;
  /** One plain sentence, e.g. "DO NOT ENTER — 7 DOWN at 69¢ can fill, but …" */
  decisionLine: string;
  decisionKey: RoundTripDecisionKey;
  decisionTone: 'green' | 'yellow' | 'red' | 'blue';
  confidence: 'low' | 'medium' | 'high';
  explanation: string;
  whyBullets: string[];
  profitableBidLevels: Array<{ priceCents: number; size: number | null }>;
  bestAsk: number | null;
  bestBid: number | null;
}

export interface AssistantState {
  market: MarketState;
  analytics: AnalyticsState;
  signal: SignalState;
  directionalPressure: DirectionalPressureState;
  events: MarketEvent[];
  lastUpdatedAt: number;
  debugMode: boolean;
  mockMode: boolean;
  recentUpPrices: number[];
}

/** Live execution headline from display-vs-book mismatch + round-trip reality. */
export type ExecutionOpportunityHeadline =
  | 'STRONG_OFF_DISPLAY'
  | 'HIDDEN_EXIT_WINDOW'
  | 'DISPLAY_MISLEADING'
  | 'ENTRY_FILLABLE_EXIT_WEAK'
  | 'ROUND_TRIP_AVAILABLE'
  | 'BOOK_THIN_CAUTION'
  | 'DISPLAY_ALIGNED'
  | 'WAITING_FOR_BOOK';

export type ExecutionMismatchBand = 'low' | 'moderate' | 'high' | 'very_high';

export type LiveRoundTripQuality = 'strong' | 'moderate' | 'weak' | 'none';

/** One visible book level with depth context (price is meaningless without size). */
export interface ExecutionBookLevel {
  priceCents: number;
  /** Shares resting at this exact price (null if unknown). */
  sizeAtLevel: number | null;
  /**
   * Buys: cumulative shares liftable from best ask through this ask (cheapest → this row).
   * Sells: cumulative shares sellable by hitting bids from best bid through this bid row.
   */
  cumulativeInside: number;
  /** Set when `tradeNeedShares` is provided: whether cumulative through this row covers the full need. */
  completesFullNeed: boolean | null;
}

/** Walk analysis for a concrete share count (entry / exit planning). */
export interface ExecutionTradeSizeWalk {
  needShares: number;
  /** Shares shown at the single best ask only. */
  sharesAtBestAskOnly: number;
  /** Entire `needShares` fills at the best ask only. */
  fullNeedAtBestAskOnly: boolean;
  /** Cheapest ask price at which cumulative lifted size reaches `needShares`; null if visible asks cannot. */
  buyCompletesThroughPriceCents: number | null;
  /** Whether the full buy size can be completed somewhere on the visible ask ladder. */
  canCompleteFullBuyWalk: boolean;
  /**
   * When market-selling `needShares` best-first, the worst (lowest) bid price you touch.
   * Null if the visible bid ladder cannot absorb the full size.
   */
  worstBidHitForFullSellCents: number | null;
  canCompleteFullSellWalk: boolean;
  /**
   * Liquidity sitting on bids at or above `thresholdCents` (inclusive).
   * Threshold is the 2nd distinct bid price on the book when present (matches “above 90¢” style reads).
   */
  sellAtOrAboveSecondTier: {
    thresholdCents: number;
    cumulativeShares: number;
    satisfiesFullNeed: boolean;
  } | null;
}

/** Plain-English read of touch liquidity for one outcome (UP/DOWN). */
export type BookTouchQuality = 'strong' | 'medium' | 'weak';

/** Strength of two-way depth across the full visible ladder (structural, not profit). */
export type BookPathStrength = 'strong' | 'partial' | 'weak';

/** One rung on the visible entry (ask) or exit (bid) ladder. */
export interface BookLadderLevel {
  priceCents: number;
  shares: number;
  cumulative: number;
}

/** Full visible book relay + interpreted paths for one outcome. */
export interface OutcomeFullBookRelay {
  /** Lift resting asks, cheapest first — where you buy. */
  entryLadder: BookLadderLevel[];
  /** Hit resting bids, best bid first — where you sell. */
  exitLadder: BookLadderLevel[];
  cumulativeEntryVisible: number;
  cumulativeExitVisible: number;
  cheapestEntryCents: number | null;
  highestExitCents: number | null;
  /** min(top ask size, top bid size) — two-way depth at the touch only. */
  touchTwoWayShares: number;
  /** min(total visible entry cum, total visible exit cum) — ladder-wide structural ceiling. */
  fullLadderTwoWayCap: number;
  /** Ask price through which `fullLadderTwoWayCap` is liftable (walking asks). */
  entryThroughPriceForCapCents: number | null;
  /** Bid price through which `fullLadderTwoWayCap` is hittable (walking bids down from best). */
  exitThroughPriceForCapCents: number | null;
  pathStrength: BookPathStrength;
  pathNotes: string[];
  /** Who is on the other side of each side of the book, using live rungs (no fixed example prices). */
  counterpartyPlainEnglish: string[];
}

export interface OutcomeBookTranslation {
  side: 'UP' | 'DOWN';
  /** Headline / summary price for this outcome from the page (not necessarily best bid or ask). */
  displayPriceCents: number | null;
  buyNowPriceCents: number | null;
  buyNowShares: number | null;
  sellNowPriceCents: number | null;
  sellNowShares: number | null;
  /** display − best ask. Positive ⇒ headline above where you can lift. */
  displayMinusBestAskCents: number | null;
  /** best bid − display. Positive ⇒ bids rest above the headline. */
  bestBidMinusDisplayCents: number | null;
  /** When display disagrees with touch by a few cents or more. */
  offDisplaySummary: string | null;
  entryQuality: BookTouchQuality;
  exitQuality: BookTouchQuality;
  meaningLine: string;
  /** Every visible rung + cumulatives + path read (not limited to top of book). */
  fullBook: OutcomeFullBookRelay;
}

export interface BookTranslationSnapshot {
  ready: boolean;
  statusLine: string;
  /** One-line anchor: executable book vs headline widget. */
  executableExplainerLine: string;
  /** Why the UI number can differ (midpoint, last trade when spread wide, etc.). */
  displayMechanicsLine: string;
  /** True if either outcome shows a material display-vs-touch gap. */
  hasOffDisplayGap: boolean;
  up: OutcomeBookTranslation;
  down: OutcomeBookTranslation;
  betterEntrySide: 'UP' | 'DOWN' | 'tie';
  betterExitSide: 'UP' | 'DOWN' | 'tie';
  interpretationTitle: string;
  interpretationBody: string;
  /** Cross-outcome ladder summary bullets (full visible book, not top-of-book only). */
  crossBookPathBullets: string[];
  tapeLine: string;
}

export interface ExecutionRealitySnapshot {
  focusSide: TradeCheckSide;
  displayUpCents: number | null;
  displayDownCents: number | null;
  displayFocusCents: number | null;
  fillableBuys: ExecutionBookLevel[];
  fillableSells: ExecutionBookLevel[];
  bestFillableBuyCents: number | null;
  bestFillableSellCents: number | null;
  buyGapCents: number | null;
  sellGapCents: number | null;
  mismatchBand: ExecutionMismatchBand;
  opportunityType: string;
  opportunityHeadline: ExecutionOpportunityHeadline;
  opportunityLine: string;
  opportunityTone: 'green' | 'yellow' | 'red' | 'blue';
  /** Present when caller passed a positive integer trade size. */
  tradeWalk: ExecutionTradeSizeWalk | null;
  roundTrip: {
    entryCents: number | null;
    entryShares: number | null;
    bestResaleCents: number | null;
    canResellAboveEntry: boolean;
    profitableSharesVisible: number;
    quality: LiveRoundTripQuality;
    trapRisk: TrapRiskLevel;
  };
  pressure: {
    push15s: DirectionalPush;
    sharePressure: SharePressure;
    confidence: 'low' | 'medium' | 'high';
    reason: string;
    timeWindowLabel: string;
  };
}
