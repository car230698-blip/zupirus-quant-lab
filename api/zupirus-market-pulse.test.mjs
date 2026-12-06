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

test('Market Pulse reports Redis outages without a fresh data timestamp', async (t) => {
  mockRedis(t, () => new Response(null, { status: 503 }));
  const response = await marketPulse(request());
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.status, 'unavailable');
  assert.equal(payload.updatedAt, null);
  assert.deepEqual(payload.tickers, []);
});
