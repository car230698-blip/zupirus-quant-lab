import { jsonResponse } from './_json-response.js';
import { readJsonBatchFromUpstashWithStatus } from './_upstash-json.js';
import {
  asIsoTimestamp,
  extractQuotesArray,
  getEcbChangePct,
  getUpcomingMarketEvents,
  normalizeMarketNumber,
  quoteObservedAt,
  recentFredObservations,
} from './_zupirus-market-data.js';

export const config = { runtime: 'edge' };

const PULSE_KEYS = [
  'market:commodities-bootstrap:v1',
  'market:gold-extended:v1',
  'market:stocks-bootstrap:v1',
  'market:crypto:v1',
  'economic:ecb-fx-rates:v1',
  'economic:fred:v1:DGS10:0',
  'economic:fred:v1:VIXCLS:0',
  'economic:macro-signals:v1',
  'economic:econ-calendar:v1',
];

const MINUTE = 60_000;
const INTRADAY_MAX_AGE = 30 * MINUTE;
const DAILY_MAX_AGE = 4 * 24 * 60 * MINUTE;
const EVENT_RELEASE_WINDOW = 15 * MINUTE;

function normalizeQuote(quote, defaultSource) {
  const price = normalizeMarketNumber(quote?.price ?? quote?.current_price ?? quote?.regularMarketPrice ?? quote?.value);
  if (price === null || price <= 0) return null;
  const declaredSource = quote.priceSource ?? quote.source;
  const observedAt = quoteObservedAt(quote);
  // The Alpha Vantage WTI history has daily observations. The writer encodes
  // the day as UTC midnight, so retain the producer's original date precision.
  const asOf = quote.priceBasis === 'spot' && declaredSource === 'Alpha Vantage'
    ? observedAt?.slice(0, 10) ?? null : observedAt;
  return {
    price,
    changePct: normalizeMarketNumber(quote.changePct ?? quote.changePercent ?? quote.change_pct ?? quote.price_change_percentage_24h ?? quote.change),
    asOf,
    source: typeof declaredSource === 'string' && declaredSource.trim() ? declaredSource : defaultSource,
  };
}

function newestQuote(nowMs, ...quotes) {
  let best = null;
  let bestTime = -Infinity;
  for (const quote of quotes) {
    if (!quote) continue;
    const timestamp = Date.parse(quote.asOf);
    const time = timestamp <= nowMs ? timestamp : -Infinity;
    if (!best || time > bestTime) {
      best = quote;
      bestTime = time;
    }
  }
  return best;
}

function findQuote(list, matchers, source, nowMs) {
  const symbols = new Set(matchers.map((symbol) => symbol.toUpperCase()));
  return newestQuote(nowMs, ...list.flatMap((quote) => {
    if (!symbols.has(String(quote?.symbol || quote?.ticker || quote?.id || '').toUpperCase())) return [];
    const normalized = normalizeQuote(quote, source);
    return normalized ? [{ ...normalized, priceBasis: quote.priceBasis }] : [];
  }));
}

function lastFredQuote(raw, nowMs) {
  const [latest, previous] = recentFredObservations(raw, nowMs, 2);
  if (!latest || latest.value <= 0) return null;
  const change = previous ? latest.value - previous.value : null;
  return {
    price: latest.value,
    asOf: latest.date,
    source: 'FRED',
    changePct: change === null || previous.value <= 0 ? null : change / previous.value * 100,
    ...(change === null ? {} : { changeBps: change * 100 }),
  };
}

function yieldChangeBps({ price, changePct, changeBps }) {
  if (changeBps === undefined) {
    if (changePct === null || changePct <= -100) return null;
    const previousYield = price / (1 + changePct / 100);
    changeBps = (price - previousYield) * 100;
  }
  return Number(changeBps.toFixed(2));
}

function withFreshness(quote, nowMs, maxAgeMs) {
  const observedAt = Date.parse(quote.asOf);
  const asOf = Number.isFinite(observedAt) && observedAt <= nowMs ? quote.asOf : null;
  return {
    price: quote.price,
    changePct: quote.changePct,
    source: quote.source,
    asOf,
    stale: asOf === null ? null : nowMs - observedAt > maxAgeMs,
  };
}

export default async function handler(req) {
  const corsHeaders = {
    'Access-Control-Allow-Origin': req.headers.get('origin') || '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-WorldMonitor-Key',
    Vary: 'Origin',
  };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== 'GET') return jsonResponse({ error: 'method_not_allowed' }, 405, corsHeaders);

  const batch = await readJsonBatchFromUpstashWithStatus(PULSE_KEYS, 3_500, true);
  const [commodities, goldExtended, stocks, crypto, ecbFx, fredDgs10, fredVix, macroSignals, econCalendar] =
    batch.map((result) => result.value);
  const calendarStatus = Array.isArray(econCalendar?.events) ? 'ok' : 'unavailable';

  const nowMs = Date.now();
  const commList = extractQuotesArray(commodities);
  const stockList = extractQuotesArray(stocks);
  const cryptoList = extractQuotesArray(crypto);
  const allQuotes = [...commList, ...stockList];
  const drivers = Array.isArray(goldExtended?.drivers) ? goldExtended.drivers : [];
  const ecbEurUsd = ecbFx?.rates?.EURUSD;
  const ecbQuote = normalizeQuote({
    price: ecbEurUsd?.rate,
    observationDate: ecbEurUsd?.date,
    changePct: getEcbChangePct(ecbEurUsd?.rate, ecbEurUsd?.change1d),
  }, 'ECB (tham chiếu)');

  const goldSpot = findQuote(allQuotes, ['XAUUSD=X', 'XAUUSD', 'XAU/USD'], 'Nguồn báo giá spot', nowMs);
  const goldHistory = goldExtended?.gold;
  const goldPrice = normalizeMarketNumber(goldHistory?.price);
  const goldPreviousClose = normalizeMarketNumber(goldHistory?.prevClose);
  const goldFutures = newestQuote(nowMs, findQuote(commList, ['GC=F'], 'Yahoo Finance', nowMs),
    normalizeQuote({
      ...goldHistory,
      changePct: goldPrice !== null && goldPreviousClose !== null && goldPreviousClose > 0
        ? (goldPrice - goldPreviousClose) / goldPreviousClose * 100
        : null,
    }, 'Yahoo Finance'));
  const dxy = newestQuote(nowMs, findQuote(allQuotes, ['DX-Y.NYB', 'DXY'], 'Nguồn báo giá thị trường', nowMs),
    findQuote(drivers, ['DX-Y.NYB'], 'Yahoo Finance', nowMs));
  const liveUs10y = newestQuote(nowMs, findQuote(allQuotes, ['^TNX'], 'Nguồn báo giá thị trường', nowMs),
    findQuote(drivers, ['^TNX'], 'Yahoo Finance', nowMs));
  const us10y = newestQuote(nowMs, liveUs10y, lastFredQuote(fredDgs10, nowMs));
  const liveVix = findQuote(allQuotes, ['^VIX', 'VIX'], 'Yahoo Finance', nowMs);
  const spotEurUsd = findQuote(commList, ['EURUSD=X', 'EURUSD', 'EUR/USD'], 'Yahoo Finance', nowMs);
  const eurUsd = newestQuote(nowMs, spotEurUsd, ecbQuote);
  const vix = newestQuote(nowMs, liveVix, lastFredQuote(fredVix, nowMs));
  const wti = findQuote(commList, ['CL=F', 'WTI'], 'Nguồn báo giá thị trường', nowMs);
  const wtiFutures = wti?.priceBasis === 'futures';

  const rows = [
    [goldSpot ?? goldFutures, { id: goldSpot ? 'XAUUSD' : 'GC', symbol: goldSpot ? 'XAUUSD' : 'GC=F', label: goldSpot ? 'XAU/USD' : 'Vàng futures', decimals: 2, panelId: 'gold-intelligence' }, INTRADAY_MAX_AGE],
    [dxy, { id: 'DXY', symbol: 'DXY', label: 'DXY', decimals: 2, panelId: 'fx' }, INTRADAY_MAX_AGE],
    [us10y, { id: 'US10Y', symbol: 'US10Y', label: 'US10Y', decimals: 2, suffix: '%', panelId: 'yield-curve', changeBps: us10y ? yieldChangeBps(us10y) : null }, us10y === liveUs10y ? INTRADAY_MAX_AGE : DAILY_MAX_AGE],
    [eurUsd, { id: 'EURUSD', symbol: 'EURUSD', label: 'EUR/USD', decimals: 4, panelId: 'fx' }, eurUsd === spotEurUsd ? INTRADAY_MAX_AGE : DAILY_MAX_AGE],
    [findQuote(commList, ['USDJPY=X', 'USDJPY', 'USD/JPY'], 'Yahoo Finance', nowMs), { id: 'USDJPY', symbol: 'USDJPY', label: 'USD/JPY', decimals: 2, panelId: 'fx' }, INTRADAY_MAX_AGE],
    [findQuote(commList, ['GBPUSD=X', 'GBPUSD', 'GBP/USD'], 'Yahoo Finance', nowMs), { id: 'GBPUSD', symbol: 'GBPUSD', label: 'GBP/USD', decimals: 4, panelId: 'fx' }, INTRADAY_MAX_AGE],
    [wti, { id: 'WTI', symbol: wtiFutures ? 'CL=F' : 'WTI', label: wtiFutures ? 'WTI futures' : wti?.priceBasis === 'spot' ? 'WTI spot' : 'WTI', decimals: 2, prefix: '$', panelId: 'energy-complex' }, wti?.priceBasis === 'spot' ? DAILY_MAX_AGE : INTRADAY_MAX_AGE],
    [findQuote(cryptoList, ['btc', 'bitcoin', 'BTC-USD'], 'Nguồn báo giá crypto', nowMs), { id: 'BTC', symbol: 'BTC', label: 'BTC', decimals: 0, prefix: '$', panelId: 'macro-signals' }, INTRADAY_MAX_AGE],
    [vix, { id: 'VIX', symbol: 'VIX', label: 'VIX', decimals: 2, panelId: 'fear-greed' }, vix === liveVix ? INTRADAY_MAX_AGE : DAILY_MAX_AGE],
  ];
  const tickers = rows.flatMap(([quote, ticker, maxAgeMs]) =>
    quote ? [{ ...ticker, ...withFreshness(quote, nowMs, maxAgeMs) }] : []);

  const macroAsOf = asIsoTimestamp(macroSignals?.timestamp);
  const regime = typeof macroSignals?.verdict === 'string' && macroSignals.verdict
    ? {
      verdict: macroSignals.verdict,
      scope: 'btc',
      asOf: macroAsOf,
      bullishCount: normalizeMarketNumber(macroSignals.bullishCount) ?? 0,
      totalCount: normalizeMarketNumber(macroSignals.totalCount) ?? 0,
    }
    : null;
  const upcomingEvents = getUpcomingMarketEvents(econCalendar, nowMs, { recentReleaseWindowMs: EVENT_RELEASE_WINDOW });
  const nextEvent = upcomingEvents[0] ?? null;
  const hasReadError = batch.some((result) => result.status === 'error');
  const hasData = tickers.length > 0 || regime !== null || calendarStatus === 'ok';
  const outage = hasReadError && !hasData;
  const status = !hasData ? 'unavailable'
    : (hasReadError || calendarStatus !== 'ok' || tickers.length < rows.length) ? 'partial' : 'ok';
  const updatedAt = tickers.reduce((latest, ticker) =>
    ticker.asOf && (!latest || ticker.asOf > latest) ? ticker.asOf : latest, null);

  return jsonResponse(
    {
      tickers,
      regime,
      nextEvent,
      upcomingEvents,
      calendarStatus,
      updatedAt,
      generatedAt: new Date(nowMs).toISOString(),
      status,
    },
    outage ? 503 : 200,
    {
      ...corsHeaders,
      'Cache-Control': hasReadError ? 'no-store' : 'public, max-age=30, stale-while-revalidate=60',
    },
  );
}
