# Bullpen Order Flow Assistant

Chrome extension for Bullpen market pages. It reads Bullpen CLI data through a small local bridge, then converts that into plain-language order-flow signals, and allows processing of limit orders.

This is not a market prediction bot.

It is built to help the user trade around:
- weak or panic sellers
- aggressive or chasing buyers
- spread and visible exit liquidity
- trapped vs recoverable positions

## What It Does

- Detects the current market slug from the page URL
- Reads UP and DOWN prices from Bullpen CLI
- Reads best bid / best ask from Bullpen CLI
- Reads order-book depth from Bullpen CLI CLOB book
- Reads positions and open orders from Bullpen CLI
- Computes spread, imbalance, chop, spike, drop, and liquidity pressure
- Shows a floating sidebar with:
  - market summary
  - order-book snapshot
  - price action monitor
  - fill opportunity engine
  - position awareness
  - signal box
  - event log
- Includes a companion extension dashboard page for wider tape, ladder, and assistant views
- Includes debug mode and mock mode

## Folder Structure

```text
browser-extensions/bullpen-order-flow-assistant/
  public/
    manifest.json
    icons/
  src/
    dashboard/
      index.tsx
      model.ts
      styles.css
    shared/
      types.ts
    utils/
      format.ts
      time.ts
    content/
      extractor.ts
      parser.ts
      analytics.ts
      signals.ts
      mockData.ts
      store.ts
      sidebar.tsx
      styles.css
      index.tsx
  tests/
    analytics.test.ts
  package.json
  tsconfig.json
  vite.config.ts
  README.md
  docs/mock-ui-states.md
```

## How It Works

### 1. Bridge

`scripts/bridge-server.mjs`

Chrome extensions cannot directly run a local CLI.

So this project uses a small local HTTP bridge that runs on:

`http://127.0.0.1:44144`

It calls Bullpen in read-only mode:
- `bullpen polymarket market`
- `bullpen polymarket price`
- `bullpen polymarket clob book`
- `bullpen polymarket positions`
- `bullpen polymarket orders`

Then it returns one normalized snapshot for the extension.

It also exposes:
- `POST /assistant`

If `OPENAI_API_KEY` is set in the bridge environment, the in-panel assistant becomes a real model-backed assistant grounded on the live Bullpen CLI snapshot for the current market. If not, the extension falls back to a deterministic local answer path instead of breaking.

### 2. Page Context

`src/content/bridgeClient.ts`

The page is only used to determine which market is being viewed now.
The content script derives the market slug from the Bullpen page URL and requests a snapshot from the local bridge.

### 3. Parsing

`src/content/extractor.ts`

The old DOM extractor is still included as a fallback-oriented utility, but the main live flow now comes from Bullpen CLI data rather than page scraping.

### 4. Parsing

`src/content/parser.ts`

The parser converts raw text into normalized structures:
- cents
- size
- order book levels
- recent fills
- position / open order guesses

It also sets a page detection status:
- `ready`
- `partial`
- `unavailable`

### 5. Analytics

`src/content/analytics.ts`

This file turns parsed market state into meaning:
- spread
- top-of-book support vs resistance
- imbalance estimate
- rapid drop detection
- rapid spike detection
- chop detection
- emotional vs calm behavior
- exit-liquidity checks
- position recovery vs stuck heuristics

### 6. Signals

Signals are plain-language recommendations such as:
- `WATCH FOR PANIC SELLER`
- `WATCH FOR FOMO BUYER`
- `EXIT WINDOW PRESENT`
- `HIGH CHOP STAY OUT`
- `LIQUIDITY TOO THIN`
- `WAIT`

Every signal includes a simple English reason.

### 7. Sidebar UI

`src/content/sidebar.tsx`

The sidebar is injected into a shadow root so it does not fight the page CSS.

Features:
- floating dark glass panel
- collapsible
- draggable
- debug toggle
- mock toggle
- copy raw snapshot button
- button to open the companion dashboard tab

### 8. Companion Dashboard

`src/dashboard/index.tsx`

The dashboard is a separate extension page (`dashboard.html`) that works in tandem with the page sidebar:

- opens in its own tab from the extension UI
- shares the same Bullpen bridge
- tracks the same market slug via URL query
- shows wider ladder, tape, events, and assistant panels than the in-page sidebar can fit comfortably

## Setup

### Install dependencies

```bash
cd /Applications/AionUi/browser-extensions/bullpen-order-flow-assistant
npm install
```

### Start the local bridge

```bash
npm run bridge
```

Leave that running while using the extension.

Optional for the real in-panel assistant:

```bash
OPENAI_API_KEY=your_key_here npm run bridge
```

Optional model override:

```bash
OPENAI_API_KEY=your_key_here BOFA_OPENAI_MODEL=gpt-4.1-mini npm run bridge
```

Kimi (Moonshot) uses the OpenAI-compatible chat API, not the Responses API. Point the bridge at Moonshot and it defaults to `kimi-k2.5`:

```bash
BOFA_LLM_BASE_URL=https://api.moonshot.ai/v1 MOONSHOT_API_KEY=your_moonshot_key npm run bridge
```

You can use `OPENAI_API_KEY` instead of `MOONSHOT_API_KEY` if you prefer. Override the model with `BOFA_OPENAI_MODEL=...` when needed.

### Build the extension

```bash
npm run build
```

This creates:

```text
dist/
  manifest.json
  content.js
  icons/
```

## Load Unpacked Extension In Chrome

1. Open Chrome
2. Go to `chrome://extensions`
3. Enable `Developer mode`
4. Click `Load unpacked`
5. Select:

```text
/Applications/AionUi/browser-extensions/bullpen-order-flow-assistant/dist
```

6. Start the bridge:

```bash
cd /Applications/AionUi/browser-extensions/bullpen-order-flow-assistant
npm run bridge
```

7. Open a Bullpen market page
7. The sidebar should appear automatically

## Debug Mode

Use the `Debug On` button in the sidebar to show:
- raw extracted values
- extraction notes

Use `Copy Raw Snapshot` to copy the current DOM-derived snapshot as JSON.

## Mock Mode

Use the `Mock On` button to run the assistant without a live Bullpen page.

Mock data lives in:

`src/content/mockData.ts`

This is useful for:
- UI testing
- analytics iteration
- screenshot / demo workflows

## Selectors That May Need Updating Later

Most likely update points:

- `src/content/bridgeClient.ts`
- `scripts/bridge-server.mjs`

Specifically:
- slug detection from Bullpen page URLs
- bridge response normalization
- Bullpen CLI JSON shape changes

Bullpen CLI shape changes should mostly be isolated there.

