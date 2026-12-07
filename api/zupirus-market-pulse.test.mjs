import assert from 'node:assert/strict';
import test from 'node:test';
import marketPulse from './market-pulse.js';

const request = () => new Request('https://app.zupirus.com/api/market-pulse');

function mockRedis(t, getResponse) {
  for (const [name, value] of Object.entries({
    UPSTASH_REDIS_REST_URL: 'https://redis.example',
    UPSTASH_REDIS_REST_TOKEN: 'test-token',
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://redis.example/pipeline');
    return getResponse(JSON.parse(init.body));
  });
}

test('Market Pulse preserves spot, percentage units and exact calendar times', async (t) => {
  const asOf = new Date();
  const releaseAt = Date.now() + 60 * 60_000;
  const rows = {
    'market:commodities-bootstrap:v1': {
      quotes: [
        { symbol: 'GC=F', price: 2100, changePct: 1 },
        { symbol: 'XAUUSD=X', price: 2081, regularMarketTime: asOf.getTime() / 1000 },
      ],
    },
    'economic:ecb-fx-rates:v1': {
      rates: { EURUSD: { rate: 1.21, change1d: 0.01, date: asOf.toISOString().slice(0, 10) } },
    },
    'economic:econ-calendar:v1': {
      events: [{ title: 'FOMC', country: 'US', date: new Date(releaseAt).toISOString().slice(0, 10), releaseAt, impact: 'high' }],
    },
  };
  mockRedis(t, (commands) => Response.json(commands.map(([, key]) => ({
    result: key in rows ? JSON.stringify({ _seed: { fetchedAt: asOf.getTime() }, data: rows[key] }) : null,
  }))));

  const response = await marketPulse(request());
  assert.equal(response.status, 200);
  const payload = await response.json();
  const spot = payload.tickers.find((item) => item.id === 'XAUUSD');
  assert.equal(spot.price, 2081);
  assert.equal(spot.changePct, null);
  assert.ok(spot.source);
  assert.equal(spot.asOf, asOf.toISOString());
  const euro = payload.tickers.find((item) => item.id === 'EURUSD');
  assert.ok(Math.abs(euro.changePct - 0.8333333333) < 0.00001);
  assert.equal(payload.calendarStatus, 'ok');
  assert.equal(payload.nextEvent.timestamp, new Date(releaseAt).toISOString());
});

test('Market Pulse labels futures and leaves date-only events without a countdown timestamp', async (t) => {
  const futureDate = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const rows = {
    'market:commodities-bootstrap:v1': { quotes: [{ symbol: 'GC=F', price: 2100 }] },
    'economic:econ-calendar:v1': { events: [{ event: 'Lịch ECB', date: futureDate, impact: 'high' }] },
  };
  mockRedis(t, (commands) => Response.json(commands.map(([, key]) => ({
    result: key in rows ? JSON.stringify(rows[key]) : null,
  }))));

  const response = await marketPulse(request());
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.tickers.some((item) => item.id === 'XAUUSD'), false);
  assert.equal(payload.tickers.find((item) => item.symbol === 'GC=F').label, 'Vàng futures');
  assert.equal(payload.nextEvent.date, futureDate);
  assert.equal(payload.nextEvent.timestamp, null);
});

test('Market Pulse orders nearby releases before later high-impact ones', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-10-05T19:00:00Z'));
  const row = { events: [
    { title: 'FOMC', date: '2026-10-06', impact: 'red', releaseAt: Date.parse('2026-10-06T18:00:00Z') },
    { title: 'ECB', date: '2026-10-05', impact: '3', releaseAt: 0 },
    { title: 'Retail Sales', date: '2026-10-05', time: '15:10-04:00', importance: 2 },
    { title: 'Past', date: '2026-10-05', releaseAt: Date.parse('2026-10-05T18:30:00Z') },
  ] };
  mockRedis(t, (commands) => Response.json(commands.map(([, key]) => ({
    result: key === 'economic:econ-calendar:v1' ? JSON.stringify(row) : null,
  }))));

  const payload = await (await marketPulse(request())).json();
  assert.equal(payload.nextEvent.title, 'Retail Sales');
  assert.equal(payload.nextEvent.timestamp, '2026-10-05T19:10:00.000Z');
  assert.deepEqual(payload.upcomingEvents.map(({ title, impact, precision }) => [title, impact, precision]), [
    ['Retail Sales', 'medium', 'instant'], ['ECB', 'high', 'date'], ['FOMC', 'high', 'instant'],
  ]);
});

test('Market Pulse preserves provider time, daily precision and yield basis points', async (t) => {
  const asOf = '2026-10-05T19:00:00.000Z';
  t.mock.method(Date, 'now', () => Date.parse(asOf));
  const rows = {
    'market:crypto:v1': { quotes: [{ symbol: 'BTC', price: 68123, change: 1.5, priceSource: 'CoinPaprika', priceAt: Date.parse(asOf) - 3_600_000 }] },
    'market:commodities-bootstrap:v1': { quotes: [{ symbol: 'CL=F', price: 81.21, priceSource: 'Alpha Vantage', priceBasis: 'spot', priceAt: Date.parse('2026-10-05') }] },
    'economic:fred:v1:DGS10:0': { series: { observations: [
      { date: '2026-10-02', value: 4 },
      { date: '2026-10-05', value: 4.05 },
      { date: '2026-10-06', value: '.' },
    ] } },
  };
  mockRedis(t, (commands) => Response.json(commands.map(([, key]) => ({
    result: key in rows ? JSON.stringify({ _seed: { fetchedAt: Date.parse(asOf) }, data: rows[key] }) : null,
  }))));

  const payload = await (await marketPulse(request())).json();
  const byId = Object.fromEntries(payload.tickers.map((row) => [row.id, row]));
  assert.equal(byId.BTC.source, 'CoinPaprika');
  assert.equal(byId.BTC.asOf, '2026-10-05T18:00:00.000Z');
  assert.equal(byId.BTC.stale, true);
  assert.equal(byId.WTI.asOf, '2026-10-05');
  assert.equal(byId.US10Y.price, 4.05);
  assert.equal(byId.US10Y.changeBps, 5);
  assert.ok(Math.abs(byId.US10Y.changePct - 1.25) < 0.00001);
  assert.equal(payload.updatedAt, byId.BTC.asOf);
});

test('Market Pulse distinguishes a missing calendar from a loaded empty calendar when quotes are available', async (t) => {
  let calendarResult = { error: 'Redis read failed' };
  mockRedis(t, (commands) => Response.json(commands.map(([, key]) => {
    if (key === 'economic:econ-calendar:v1') return calendarResult;
    if (key === 'market:commodities-bootstrap:v1') {
      return { result: JSON.stringify({ quotes: [{ symbol: 'XAUUSD', price: 2081 }] }) };
    }
    return { result: null };
  })));

  for (const [result, status] of [
    [calendarResult, 'unavailable'],
    [{ result: null }, 'unavailable'],
    [{ result: JSON.stringify({ events: [] }) }, 'ok'],
  ]) {
    calendarResult = result;
    const response = await marketPulse(request());
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.calendarStatus, status);
    assert.equal(payload.tickers[0].id, 'XAUUSD');
    assert.deepEqual(payload.upcomingEvents, []);
  }
});

test('Market Pulse reports Redis outages without a fresh data timestamp', async (t) => {
  mockRedis(t, () => new Response(null, { status: 503 }));
  const response = await marketPulse(request());
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.status, 'unavailable');
  assert.equal(payload.updatedAt, null);
  assert.deepEqual(payload.tickers, []);
});

test('Market Pulse preserves a valid empty calendar when the quotes fail', async (t) => {
  mockRedis(t, (commands) => Response.json(commands.map(([, key]) => (
    key === 'economic:econ-calendar:v1'
      ? { result: JSON.stringify({ events: [] }) }
      : { error: 'Redis read failed' }
  ))));
  const response = await marketPulse(request());
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.equal(payload.status, 'partial');
  assert.equal(payload.calendarStatus, 'ok');
  assert.deepEqual(payload.upcomingEvents, []);
});

test('Market Pulse excludes future observations from freshness and updatedAt', async (t) => {
  const now = Date.parse('2026-12-05T10:00:00Z');
  t.mock.method(Date, 'now', () => now);
  mockRedis(t, (commands) => Response.json(commands.map(([, key]) => ({
    result: key === 'market:crypto:v1' ? JSON.stringify({ quotes: [{ symbol: 'BTC', price: 2100, priceAt: now + 86_400_000 }] }) : null,
  }))));
  const payload = await (await marketPulse(request())).json();
  assert.equal(payload.tickers[0].asOf, null);
  assert.equal(payload.tickers[0].stale, null);
  assert.equal(payload.updatedAt, null);
});

test('Market Pulse selects the newest known observation across quote feeds', async (t) => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const rows = {
    'market:stocks-bootstrap:v1': {
      quotes: [{ symbol: '^TNX', price: 3.45, priceAt: '2026-12-01' }],
    },
    'market:gold-extended:v1': {
      drivers: [{ symbol: '^TNX', value: 4.26, priceAt: '2026-12-07T11:55:00Z' }],
    },
    'economic:fred:v1:DGS10:0': {
      observations: [{ value: 4.20, date: '2026-12-04' }, { value: 8.88, date: '2026-12-08' }],
    },
  };
  mockRedis(t, (commands) => Response.json(commands.map(([, key]) => ({
    result: key in rows ? JSON.stringify(rows[key]) : null,
  }))));
  const pulse = await (await marketPulse(request())).json();
  const yieldTicker = pulse.tickers.find(({ id }) => id === 'US10Y');
  assert.equal(yieldTicker.price, 4.26);
  assert.equal(yieldTicker.stale, false);
});
