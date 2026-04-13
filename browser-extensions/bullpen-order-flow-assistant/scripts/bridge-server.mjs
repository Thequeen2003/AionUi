import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PORT = Number.parseInt(process.env.BOFA_BRIDGE_PORT ?? '44144', 10);
const BULLPEN_BIN = process.env.BOFA_BULLPEN_BIN ?? 'bullpen';
const DEFAULT_LLM_BASE_URL = (process.env.BOFA_LLM_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, '');
const DEFAULT_LLM_API_KEY =
  process.env.OPENAI_API_KEY ?? process.env.MOONSHOT_API_KEY ?? process.env.KIMI_API_KEY ?? '';
const ENV_WANTS_CHAT =
  process.env.BOFA_LLM_API_STYLE === 'chat' ||
  process.env.BOFA_LLM_USE_CHAT === '1' ||
  process.env.BOFA_LLM_USE_CHAT === 'true';
const DEFAULT_API_STYLE = process.env.BOFA_LLM_API_STYLE === 'responses'
  ? 'responses'
  : ENV_WANTS_CHAT
    ? 'chat'
    : 'auto';
const ENV_MODEL_OVERRIDE = (process.env.BOFA_OPENAI_MODEL ?? '').trim();

function isMoonshotBase(baseUrl) {
  return /moonshot\.(ai|cn)/i.test(baseUrl);
}

function defaultModelForBase(baseUrl) {
  return isMoonshotBase(baseUrl) ? 'kimi-k2.5' : 'gpt-4.1-mini';
}

function stringOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function parseAssistantConfig(raw) {
  if (!raw || typeof raw !== 'object') return {};
  return {
    apiKey: stringOrEmpty(raw.apiKey),
    apiStyle:
      raw.apiStyle === 'chat' || raw.apiStyle === 'responses' || raw.apiStyle === 'auto'
        ? raw.apiStyle
        : '',
    baseUrl: stringOrEmpty(raw.baseUrl),
    model: stringOrEmpty(raw.model),
  };
}

function configFromQuery(url) {
  return parseAssistantConfig({
    apiKey: url.searchParams.get('assistantApiKey'),
    apiStyle: url.searchParams.get('assistantApiStyle'),
    baseUrl: url.searchParams.get('assistantBaseUrl'),
    model: url.searchParams.get('assistantModel'),
  });
}

function resolveAssistantRuntime(rawOverride = {}) {
  const override = parseAssistantConfig(rawOverride);
  const baseUrl = (override.baseUrl || DEFAULT_LLM_BASE_URL).replace(/\/$/, '');
  const apiStyle = override.apiStyle || DEFAULT_API_STYLE;
  const useChat =
    apiStyle === 'chat' || (apiStyle === 'auto' && (ENV_WANTS_CHAT || isMoonshotBase(baseUrl)));
  return {
    apiKey: override.apiKey || DEFAULT_LLM_API_KEY,
    apiStyle,
    baseUrl,
    model: override.model || ENV_MODEL_OVERRIDE || defaultModelForBase(baseUrl),
    provider: useChat ? 'chat-completions' : 'openai-responses',
    useChat,
  };
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Content-Type': 'application/json; charset=utf-8',
  });
  response.end(JSON.stringify(payload));
}

function parseJsonBlock(raw) {
  const start = raw.indexOf('{');
  const arrayStart = raw.indexOf('[');
  let begin = -1;
  let openChar = '';
  if (start !== -1 && (arrayStart === -1 || start < arrayStart)) {
    begin = start;
    openChar = '{';
  } else if (arrayStart !== -1) {
    begin = arrayStart;
    openChar = '[';
  }
  if (begin === -1) throw new Error(`Bullpen output did not contain JSON: ${raw.slice(0, 300)}`);

  const closeChar = openChar === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escape = false;

  for (let index = begin; index < raw.length; index += 1) {
    const char = raw[index];
    if (escape) {
      escape = false;
      continue;
    }
    if (char === '\\') {
      escape = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (char === openChar) depth += 1;
    if (char === closeChar) depth -= 1;
    if (depth === 0) return raw.slice(begin, index + 1);
  }
  throw new Error('Bullpen output JSON block was incomplete.');
}

async function runBullpen(args) {
  const { stdout, stderr } = await execFileAsync(BULLPEN_BIN, args, { maxBuffer: 1024 * 1024 * 8 });
  const raw = `${stdout}\n${stderr}`.trim();
  return JSON.parse(parseJsonBlock(raw));
}

function parseNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseStringArray(value) {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value !== 'string') return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function clampInt(value, min, max) {
  const num = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

function clampNumber(value, min, max) {
  const num = parseNumber(value);
  if (num === null) return null;
  if (num < min || num > max) return null;
  return num;
}

function priceDecimalFromCents(cents) {
  return (cents / 100).toFixed(2);
}

function normalizeBook(book, outcomeName) {
  const bids = Array.isArray(book.bids) ? book.bids.map((level) => ({
    priceCents: Math.round((parseNumber(level.price) ?? 0) * 100),
    size: parseNumber(level.size),
    side: 'bid',
    label: `${outcomeName} bid`,
  })) : [];
  const asks = Array.isArray(book.asks) ? book.asks.map((level) => ({
    priceCents: Math.round((parseNumber(level.price) ?? 0) * 100),
    size: parseNumber(level.size),
    side: 'ask',
    label: `${outcomeName} ask`,
  })) : [];
  return { bids, asks };
}

function normalizeTrades(trades) {
  if (!Array.isArray(trades)) return [];
  return trades
    .map((trade) => {
      const price = parseNumber(trade.price);
      return {
        outcome: trade.outcome ?? null,
        priceCents: price !== null ? Math.round(price * 100) : null,
        shares: parseNumber(trade.shares),
        side: trade.side ?? null,
        timestamp: typeof trade.timestamp === 'string' ? trade.timestamp : null,
        usdValue: parseNumber(trade.usd_value),
      };
    })
    .filter((trade) => trade.side || trade.outcome || trade.timestamp || trade.priceCents !== null);
}

async function buildSnapshot(slug) {
  const [market, price, positions, orders, recentTrades] = await Promise.all([
    runBullpen(['polymarket', 'market', slug, '--output', 'json', '--read-only']),
    runBullpen(['polymarket', 'price', slug, '--output', 'json', '--read-only']),
    runBullpen(['polymarket', 'positions', '--output', 'json', '--read-only']),
    runBullpen(['polymarket', 'orders', '--output', 'json', '--read-only']),
    runBullpen(['polymarket', 'trades', slug, '--limit', '40', '--output', 'json', '--read-only']).catch((error) => {
      return {
        __error: error instanceof Error ? error.message : String(error),
      };
    }),
  ]);

  const tokenIds = parseStringArray(market.clob_token_ids);
  const outcomes = Array.isArray(price.outcomes) ? price.outcomes : [];
  const debugNotes = [];
  const books = await Promise.all(
    outcomes.map(async (outcome) => {
      try {
        return {
          outcome: outcome.outcome,
          tokenId: outcome.token_id,
          book: await runBullpen(['polymarket', 'clob', 'book', outcome.token_id, '--output', 'json', '--read-only']),
        };
      } catch (error) {
        debugNotes.push(
          `book_failed:${outcome.outcome}:${error instanceof Error ? error.message : String(error)}`
        );
        return {
          outcome: outcome.outcome,
          tokenId: outcome.token_id,
          book: { bids: [], asks: [] },
        };
      }
    }),
  );

  const upOutcome = outcomes.find((item) => String(item.outcome).toLowerCase() === 'up') ?? outcomes[0] ?? null;
  const downOutcome = outcomes.find((item) => String(item.outcome).toLowerCase() === 'down') ?? outcomes[1] ?? null;
  const upBook = books.find((item) => item.tokenId === upOutcome?.token_id)?.book ?? { bids: [], asks: [] };
  const downBook = books.find((item) => item.tokenId === downOutcome?.token_id)?.book ?? { bids: [], asks: [] };
  const position = Array.isArray(positions.positions)
    ? positions.positions.find((item) => item.slug === slug) ?? null
    : null;
  const openOrders = Array.isArray(orders) ? orders.filter((item) => item.slug === slug || item.market_slug === slug) : [];
  const tradeList = Array.isArray(recentTrades)
    ? normalizeTrades(recentTrades)
    : [];
  if (!Array.isArray(recentTrades) && recentTrades?.__error) {
    debugNotes.push(`trades_failed:${recentTrades.__error}`);
  }

  return {
    capturedAt: Date.now(),
    source: 'bullpen-cli',
    marketTitle: market.question ?? price.question ?? slug,
    marketSlug: slug,
    timerText: null,
    sideLabels: Array.isArray(market.outcomes) ? market.outcomes : parseStringArray(market.outcomes),
    upPriceCents: upOutcome ? Math.round((parseNumber(upOutcome.last_trade ?? upOutcome.midpoint ?? upOutcome.best_bid) ?? 0) * 100) : null,
    downPriceCents: downOutcome ? Math.round((parseNumber(downOutcome.last_trade ?? downOutcome.midpoint ?? downOutcome.best_bid) ?? 0) * 100) : null,
    bestBidCents: upOutcome ? Math.round((parseNumber(upOutcome.best_bid) ?? 0) * 100) : null,
    bestAskCents: upOutcome ? Math.round((parseNumber(upOutcome.best_ask) ?? 0) * 100) : null,
    spreadCents: upOutcome && parseNumber(upOutcome.spread) !== null ? Math.round(parseNumber(upOutcome.spread) * 100) : null,
    orderBook: {
      up: normalizeBook(upBook, 'Up'),
      down: normalizeBook(downBook, 'Down'),
    },
    rawQuotes: outcomes,
    tokenIds,
    position: position
      ? {
          detected: true,
          side: String(position.outcome ?? '').toUpperCase(),
          shares: parseNumber(position.shares),
          avgPriceCents: Math.round((parseNumber(position.avg_price) ?? 0) * 100),
          note: position.market ?? null,
        }
      : {
          detected: false,
          side: null,
          shares: null,
          avgPriceCents: null,
          note: null,
        },
    openOrders: openOrders.map((item) => ({
      id: item.id ?? null,
      side: item.side ?? null,
      outcome: item.outcome ?? null,
      priceCents: parseNumber(item.price) !== null ? Math.round(parseNumber(item.price) * 100) : null,
      shares: parseNumber(item.size ?? item.shares),
      status: item.status ?? null,
    })),
    recentTrades: tradeList,
    debugNotes: [`bridge_port=${PORT}`, `token_count=${tokenIds.length}`, ...debugNotes],
  };
}

function collectTopLevels(levels, count = 24) {
  return levels.slice(0, count).map((level) => ({
    priceCents: level.priceCents,
    size: level.size,
  }));
}

function buildAssistantContext(snapshot) {
  return {
    marketTitle: snapshot.marketTitle,
    marketSlug: snapshot.marketSlug,
    upPriceCents: snapshot.upPriceCents,
    downPriceCents: snapshot.downPriceCents,
    upBook: {
      topBids: collectTopLevels(snapshot.orderBook.up.bids),
      topAsks: collectTopLevels(snapshot.orderBook.up.asks),
    },
    downBook: {
      topBids: collectTopLevels(snapshot.orderBook.down.bids),
      topAsks: collectTopLevels(snapshot.orderBook.down.asks),
    },
    position: snapshot.position,
    openOrders: snapshot.openOrders,
    recentTrades: snapshot.recentTrades,
    debugNotes: snapshot.debugNotes,
  };
}

function topLevelText(level) {
  return level ? `${level.priceCents}c for ${level.size ?? 'n/a'} shares` : 'no visible level';
}

function deterministicAssistant(question, snapshot) {
  const normalized = question.toLowerCase();
  const upTopBid = snapshot.orderBook.up.bids[0] ?? null;
  const upTopAsk = snapshot.orderBook.up.asks[0] ?? null;
  const downTopBid = snapshot.orderBook.down.bids[0] ?? null;
  const downTopAsk = snapshot.orderBook.down.asks[0] ?? null;
  const openOrders = snapshot.openOrders ?? [];

  if (/(fill|satisf|will.*fill|can.*fill)/i.test(normalized)) {
    return {
      title: 'Fillability Read',
      answer: `UP top ask is ${topLevelText(upTopAsk)} and UP top bid is ${topLevelText(upTopBid)}. DOWN top ask is ${topLevelText(downTopAsk)} and DOWN top bid is ${topLevelText(downTopBid)}. If your size is larger than those visible resting shares, the order may only partially fill or may not fill right away.`,
      provider: 'deterministic',
    };
  }

  if (/(order|old shares|why did.*fill|display)/i.test(normalized)) {
    return {
      title: 'Why Your Order Can Fill Off Display',
      answer: `The display price is only a simplified quote. Your actual fills come from resting orders in the book. Right now the bridge sees UP top ask ${topLevelText(upTopAsk)} and DOWN top bid ${topLevelText(downTopBid)}. If someone is sitting there waiting, your order can match even if the big display price never centered on that number.`,
      provider: 'deterministic',
    };
  }

  if (/(open orders|what orders|working)/i.test(normalized)) {
    return {
      title: 'Open Order Context',
      answer: openOrders.length > 0
        ? `You currently have ${openOrders.length} open order(s) on this market. The first visible one is ${openOrders[0].side ?? 'unknown'} ${openOrders[0].outcome ?? 'unknown'} at ${openOrders[0].priceCents ?? 'n/a'}c for ${openOrders[0].shares ?? 'n/a'} shares.`
        : 'I do not see open orders for this market from Bullpen right now.',
      provider: 'deterministic',
    };
  }

  if (/(buy\s+shares?\s+here|buy\s+here|where\s+(?:do\s+i\s+|should\s+i\s+)?buy|should\s+i\s+buy\s+(?:shares?\s+)?here|ok(?:ay)?\s+buy\s+shares?\s+here)/i.test(normalized)) {
    return {
      title: 'Buy Shares Here (Levels)',
      answer: `To buy shares you lift the ask on that outcome. From this snapshot: UP top ask is ${topLevelText(upTopAsk)}; DOWN top ask is ${topLevelText(downTopAsk)}. Displayed UP is ${snapshot.upPriceCents ?? 'n/a'}c and DOWN is ${snapshot.downPriceCents ?? 'n/a'}c. If you need more size than the visible ask shows, you may only get a partial fill until more liquidity appears.`,
      provider: 'deterministic',
    };
  }

  if (/(sell\s+shares?\s+here|sell\s+here|where\s+(?:do\s+i\s+|should\s+i\s+)?sell|should\s+i\s+sell\s+(?:shares?\s+)?here|ok(?:ay)?\s+sell\s+shares?\s+here)/i.test(normalized)) {
    return {
      title: 'Sell Shares Here (Levels)',
      answer: `To sell shares you hit the bid on that outcome. From this snapshot: UP top bid is ${topLevelText(upTopBid)}; DOWN top bid is ${topLevelText(downTopBid)}. If your size is larger than what is resting, you may walk the bid or only partially fill.`,
      provider: 'deterministic',
    };
  }

  return {
    title: 'Market Read',
    answer: `UP is ${snapshot.upPriceCents ?? 'n/a'}c and DOWN is ${snapshot.downPriceCents ?? 'n/a'}c. UP top ask is ${topLevelText(upTopAsk)} while DOWN top bid is ${topLevelText(downTopBid)}. Ask about buy/sell levels (buy shares here / sell shares here), fills, exits, or open orders.`,
    provider: 'deterministic',
  };
}

const ASSISTANT_SYSTEM_PROMPT =
  'You are a live order-book translator for Bullpen. Use ONLY prices and sizes from the snapshot JSON — no invented trades, no example fills, no hypothetical “if you” stories, no emotional language. For UP and for DOWN, state clearly: resting asks are sellers offering to you; resting bids are buyers taking from you. List every rung you were given with price and size; then restate entry (cheapest ask) and exit (best bid) using those exact values. Compare sides using only snapshot sums (e.g. first three rungs, cumulative min of buyable vs sellable). If data is missing, say so. Never suggest clicking or placing trades; never guarantee execution.';

async function chatCompletionAssistant(question, snapshot, runtime) {
  const response = await fetch(`${runtime.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${runtime.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: runtime.model,
      messages: [
        { role: 'system', content: ASSISTANT_SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Question: ${question}\n\nBullpen snapshot:\n${JSON.stringify(buildAssistantContext(snapshot), null, 2)}`,
        },
      ],
      temperature: 0.2,
    }),
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(`Chat completion failed with ${response.status}: ${errBody.slice(0, 500)}`);
  }

  const payload = await response.json();
  const text = String(payload.choices?.[0]?.message?.content ?? '').trim();

  return {
    title: 'Assistant',
    answer: text || 'I could not generate a grounded answer from the current snapshot.',
    provider: 'chat-completions',
  };
}

async function openAiResponsesAssistant(question, snapshot, runtime) {
  const response = await fetch(`${runtime.baseUrl}/responses`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${runtime.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: runtime.model,
      input: [
        {
          role: 'system',
          content: [
            {
              type: 'input_text',
              text: ASSISTANT_SYSTEM_PROMPT,
            },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: `Question: ${question}\n\nBullpen snapshot:\n${JSON.stringify(buildAssistantContext(snapshot), null, 2)}`,
            },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI Responses request failed with ${response.status}`);
  }

  const payload = await response.json();
  const text = Array.isArray(payload.output)
    ? payload.output
        .flatMap((item) => item.content ?? [])
        .filter((item) => item.type === 'output_text')
        .map((item) => item.text)
        .join('\n')
        .trim()
    : '';

  return {
    title: 'Assistant',
    answer: text || 'I could not generate a grounded answer from the current snapshot.',
    provider: 'openai-responses',
  };
}

async function modelAssistant(question, snapshot, runtime) {
  return runtime.useChat
    ? chatCompletionAssistant(question, snapshot, runtime)
    : openAiResponsesAssistant(question, snapshot, runtime);
}

const server = http.createServer(async (request, response) => {
  if (!request.url) {
    sendJson(response, 400, { error: 'missing-url' });
    return;
  }

  if (request.method === 'OPTIONS') {
    sendJson(response, 200, { ok: true });
    return;
  }

  const url = new URL(request.url, `http://127.0.0.1:${PORT}`);

  if (url.pathname === '/health') {
    const runtime = resolveAssistantRuntime(configFromQuery(url));
    sendJson(response, 200, {
      ok: true,
      source: 'bullpen-cli-bridge',
      assistant: runtime.apiKey ? runtime.provider : 'deterministic',
      model: runtime.apiKey ? runtime.model : null,
      baseUrl: runtime.apiKey ? runtime.baseUrl : null,
    });
    return;
  }

  if (url.pathname === '/assistant' && request.method === 'POST') {
    let rawBody = '';
    request.on('data', (chunk) => {
      rawBody += String(chunk);
    });
    request.on('end', async () => {
      try {
        const body = JSON.parse(rawBody || '{}');
        const slug = body.slug;
        const question = String(body.question ?? '').trim();
        const runtime = resolveAssistantRuntime(body.assistantConfig);
        if (!slug || !question) {
          sendJson(response, 400, { error: 'missing-slug-or-question' });
          return;
        }
        const snapshot = await buildSnapshot(slug);
        const reply = runtime.apiKey
          ? await modelAssistant(question, snapshot, runtime)
          : deterministicAssistant(question, snapshot);
        sendJson(response, 200, {
          ...reply,
          groundedOn: {
            marketTitle: snapshot.marketTitle,
            marketSlug: snapshot.marketSlug,
            capturedAt: snapshot.capturedAt,
          },
        });
      } catch (error) {
        sendJson(response, 500, {
          error: 'assistant-failed',
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    });
    return;
  }

  if (url.pathname === '/order' && request.method === 'POST') {
    let rawBody = '';
    request.on('data', (chunk) => {
      rawBody += String(chunk);
    });
    request.on('end', async () => {
      try {
        const body = JSON.parse(rawBody || '{}');
        const slug = String(body.slug ?? '').trim();
        const outcome = String(body.outcome ?? '').trim();
        const action = String(body.action ?? '').trim().toLowerCase();
        const priceCents = clampInt(body.priceCents, 1, 99);
        const shares = clampNumber(body.shares, 0.000001, 1e12);

        if (!slug || !outcome) {
          sendJson(response, 400, { error: 'missing-slug-or-outcome' });
          return;
        }
        if (action !== 'buy' && action !== 'sell') {
          sendJson(response, 400, { error: 'invalid-action' });
          return;
        }
        if (priceCents === null) {
          sendJson(response, 400, { error: 'invalid-price-cents' });
          return;
        }
        if (shares === null) {
          sendJson(response, 400, { error: 'invalid-shares' });
          return;
        }

        const cmd = action === 'buy' ? 'limit-buy' : 'limit-sell';
        const price = priceDecimalFromCents(priceCents);
        const result = await runBullpen([
          'polymarket',
          cmd,
          '--price',
          price,
          '--shares',
          String(shares),
          slug,
          outcome,
          '--yes',
          '--output',
          'json',
        ]);

        sendJson(response, 200, {
          ok: true,
          request: {
            slug,
            outcome,
            action,
            priceCents,
            shares,
          },
          result,
        });
      } catch (error) {
        sendJson(response, 500, {
          error: 'order-failed',
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    });
    return;
  }

  if (url.pathname !== '/snapshot') {
    sendJson(response, 404, { error: 'not-found' });
    return;
  }

  const slug = url.searchParams.get('slug');
  if (!slug) {
    sendJson(response, 400, { error: 'missing-slug' });
    return;
  }

  try {
    const snapshot = await buildSnapshot(slug);
    sendJson(response, 200, snapshot);
  } catch (error) {
    sendJson(response, 500, {
      error: 'snapshot-failed',
      reason: error instanceof Error ? error.message : String(error),
    });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[bofa-bridge] listening http://127.0.0.1:${PORT}`);
});

server.on('error', (error) => {
  if (error && error.code === 'EADDRINUSE') {
    console.error(`[bofa-bridge] port ${PORT} already in use (EADDRINUSE).`);
    console.error(`[bofa-bridge] If you already have a bridge running, keep it and stop this one.`);
    console.error(`[bofa-bridge] Or start on a different port: BOFA_BRIDGE_PORT=44145 npm run bridge`);
    process.exit(1);
  }
  console.error('[bofa-bridge] server error', error);
  process.exit(1);
});
