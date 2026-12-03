import { jsonResponse } from './_json-response.js';
import { readJsonBatchFromUpstashWithStatus } from './_upstash-json.js';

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

function extractQuotesArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  if (Array.isArray(val.quotes)) return val.quotes;
  if (Array.isArray(val.items)) return val.items;
  if (Array.isArray(val.coins)) return val.coins;
  if (Array.isArray(val.data)) return val.data;
  return [];
}

function findQuote(list, matchers) {
  for (const m of matchers) {
    const ml = m.toLowerCase();
    const hit = list.find((q) => {
      const sym = String(q?.symbol || q?.ticker || q?.id || '').toLowerCase();
      const name = String(q?.name || '').toLowerCase();
      return sym === ml || name === ml;
    });
    if (hit) {
      const price = Number(hit.price ?? hit.current_price ?? hit.regularMarketPrice ?? hit.value);
      const changePct = Number(
        hit.changePercent ?? hit.change_pct ?? hit.price_change_percentage_24h ?? hit.change ?? 0,
      );
      if (Number.isFinite(price) && price > 0) {
        return {
          price,
          changePct: Number.isFinite(changePct) ? changePct : null,
        };
      }
    }
  }
  return null;
}

function lastFredValue(val) {
  const obs = val?.series?.observations || val?.observations || [];
  if (!Array.isArray(obs) || obs.length === 0) return null;
  for (let i = obs.length - 1; i >= 0; i--) {
    const v = Number(obs[i]?.value);
    if (Number.isFinite(v)) return v;
  }
  return null;
}

export default async function handler(req) {
  const corsHeaders = {
    'Access-Control-Allow-Origin': req.headers.get('origin') || '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-WorldMonitor-Key',
  };
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== 'GET') return jsonResponse({ error: 'method_not_allowed' }, 405, corsHeaders);

  const batch = await readJsonBatchFromUpstashWithStatus(PULSE_KEYS, 3_500, true);
  const [
    commoditiesRes,
    goldExtRes,
    stocksRes,
    cryptoRes,
    ecbFxRes,
    fredDgs10Res,
    fredVixRes,
    macroSigRes,
    econCalRes,
  ] = batch.map((b) => b.value);

  const commList = extractQuotesArray(commoditiesRes);
  const stockList = extractQuotesArray(stocksRes);
  const cryptoList = extractQuotesArray(cryptoRes);
  const allQuotes = [...commList, ...stockList];

  const drivers = Array.isArray(goldExtRes?.drivers) ? goldExtRes.drivers : [];
  const dxyDriver = drivers.find((d) => String(d?.symbol || '').includes('DX-Y') || String(d?.label || '').includes('DXY'));
  const tnxDriver = drivers.find((d) => String(d?.symbol || '').includes('TNX') || String(d?.label || '').includes('10Y'));

  const xau =
    findQuote(commList, ['GC=F', 'XAUUSD=X', 'XAUUSD', 'gold']) ||
    (Number.isFinite(Number(goldExtRes?.gold?.price))
      ? {
          price: Number(goldExtRes.gold.price),
          changePct: goldExtRes?.gold?.prevClose
            ? ((Number(goldExtRes.gold.price) - Number(goldExtRes.gold.prevClose)) / Number(goldExtRes.gold.prevClose)) * 100
            : null,
        }
      : null);

  const dxy =
    (dxyDriver && Number.isFinite(Number(dxyDriver.value))
      ? { price: Number(dxyDriver.value), changePct: Number.isFinite(Number(dxyDriver.changePct)) ? Number(dxyDriver.changePct) : null }
      : null) || findQuote(allQuotes, ['DX-Y.NYB', 'DXY']);

  const fred10y = lastFredValue(fredDgs10Res);
  const us10y =
    (tnxDriver && Number.isFinite(Number(tnxDriver.value))
      ? { price: Number(tnxDriver.value), changePct: Number.isFinite(Number(tnxDriver.changePct)) ? Number(tnxDriver.changePct) : null }
      : null) ||
    findQuote(allQuotes, ['^TNX']) ||
    (fred10y !== null ? { price: fred10y, changePct: null } : null);

  const ecbRates = ecbFxRes?.rates || {};
  const eurusd =
    findQuote(commList, ['EURUSD=X', 'EUR/USD']) ||
    (Number.isFinite(Number(ecbRates?.EURUSD?.rate))
      ? { price: Number(ecbRates.EURUSD.rate), changePct: Number.isFinite(Number(ecbRates.EURUSD.change1d)) ? Number(ecbRates.EURUSD.change1d) * 100 : null }
      : null);

  const usdjpy = findQuote(commList, ['USDJPY=X', 'USD/JPY']);
  const gbpusd = findQuote(commList, ['GBPUSD=X', 'GBP/USD']);
  const wti = findQuote(commList, ['CL=F', 'WTI']);
  const btc = findQuote(cryptoList, ['btc', 'bitcoin', 'BTC-USD']);
  const fredVix = lastFredValue(fredVixRes);
  const vix = findQuote(allQuotes, ['^VIX', 'VIX']) || (fredVix !== null ? { price: fredVix, changePct: null } : null);

  const tickers = [
    xau && { id: 'XAUUSD', label: 'XAU/USD', price: xau.price, changePct: xau.changePct, decimals: 2, panelId: 'gold-intelligence' },
    dxy && { id: 'DXY', label: 'DXY', price: dxy.price, changePct: dxy.changePct, decimals: 2, panelId: 'fx' },
    us10y && { id: 'US10Y', label: 'US10Y', price: us10y.price, changePct: us10y.changePct, decimals: 2, suffix: '%', panelId: 'yield-curve' },
    eurusd && { id: 'EURUSD', label: 'EUR/USD', price: eurusd.price, changePct: eurusd.changePct, decimals: 4, panelId: 'fx' },
    usdjpy && { id: 'USDJPY', label: 'USD/JPY', price: usdjpy.price, changePct: usdjpy.changePct, decimals: 2, panelId: 'fx' },
    gbpusd && { id: 'GBPUSD', label: 'GBP/USD', price: gbpusd.price, changePct: gbpusd.changePct, decimals: 4, panelId: 'fx' },
    wti && { id: 'WTI', label: 'WTI', price: wti.price, changePct: wti.changePct, decimals: 2, prefix: '$', panelId: 'energy-complex' },
    btc && { id: 'BTC', label: 'BTC', price: btc.price, changePct: btc.changePct, decimals: 0, prefix: '$', panelId: 'macro-signals' },
    vix && { id: 'VIX', label: 'VIX', price: vix.price, changePct: vix.changePct, decimals: 2, panelId: 'fear-greed' },
  ].filter(Boolean);

  let regime = null;
  if (macroSigRes && typeof macroSigRes === 'object' && macroSigRes.verdict) {
    regime = {
      verdict: String(macroSigRes.verdict),
      bullishCount: Number(macroSigRes.bullishCount ?? 0),
      totalCount: Number(macroSigRes.totalCount ?? 7),
    };
  }

  // Next upcoming calendar event
  let nextEvent = null;
  const calEvents = Array.isArray(econCalRes?.events) ? econCalRes.events : [];
  const nowMs = Date.now();
  const upcoming = calEvents
    .map((ev) => {
      const rawDt = ev?.date && ev?.time ? `${ev.date}T${ev.time}` : (ev?.date || '');
      const ts = Date.parse(rawDt);
      return { ev, ts };
    })
    .filter((x) => Number.isFinite(x.ts) && x.ts > nowMs - 15 * 60_000)
    .sort((a, b) => a.ts - b.ts);

  const highUpcoming = upcoming.find((x) => /high|3|red/i.test(String(x.ev?.impact || x.ev?.importance || ''))) || upcoming[0];
  if (highUpcoming) {
    nextEvent = {
      title: String(highUpcoming.ev.event || highUpcoming.ev.title || '').slice(0, 60),
      country: String(highUpcoming.ev.country || '').slice(0, 8),
      timestamp: new Date(highUpcoming.ts).toISOString(),
      estimate: highUpcoming.ev.estimate ?? '',
      previous: highUpcoming.ev.previous ?? '',
    };
  }

  return jsonResponse(
    {
      tickers,
      regime,
      nextEvent,
      updatedAt: new Date().toISOString(),
    },
    200,
    {
      ...corsHeaders,
      'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
    },
  );
}
