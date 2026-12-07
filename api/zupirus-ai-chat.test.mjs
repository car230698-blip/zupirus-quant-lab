import assert from 'node:assert/strict';
import test from 'node:test';
import { __resetRateLimitForTest } from './_rate-limit.js';
import chat from './zupirus-ai-chat.js';

const appOrigin = 'https://app.zupirus.com';
const redisOrigin = 'https://redis.example';
const modelUrl = 'https://llm.example/v1/chat/completions';
const ecbKey = 'economic:ecb-fx-rates:v1';
const commoditiesKey = 'market:commodities-bootstrap:v1';
const goldKey = 'market:gold-extended:v1';

function request({
  origin = appOrigin,
  body = JSON.stringify({ messages: [{ role: 'user', content: 'Tóm tắt EUR/JPY' }] }),
} = {}) {
  return new Request(`${appOrigin}/api/zupirus-ai-chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Real-IP': '192.0.2.42' },
    body,
  });
}

function withSettings(t) {
  for (const [name, value] of Object.entries({
    UPSTASH_REDIS_REST_URL: redisOrigin,
    UPSTASH_REDIS_REST_TOKEN: 'test-token',
    LLM_API_URL: modelUrl,
    LLM_API_KEY: 'test-key',
    LLM_MODEL: 'test-model',
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  t.after(__resetRateLimitForTest);
}

function stubChatUpstreams(t, snapshot, modelResponse) {
  const keys = [];
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : await input.json();
    if (url === modelUrl) {
      requests.push(body);
      return modelResponse(init.signal);
    }
    assert.equal(new URL(url).origin, redisOrigin);
    if (Array.isArray(body) && body.every(([command]) => command === 'GET')) {
      keys.push(...body.map(([, key]) => key));
      return Response.json(body.map(([, key]) => ({
        result: snapshot[key] ? JSON.stringify(snapshot[key]) : null,
      })));
    }
    return Response.json([{ result: [5, 10] }]);
  });
  return { keys, requests };
}

test('chat validates browser origin and caps the request body before upstream calls', async (t) => {
  withSettings(t);
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Invalid request reached an upstream'));
  assert.equal((await chat(request({ origin: 'https://unrelated.example' }))).status, 403);
  const oversized = JSON.stringify({ messages: [{ role: 'user', content: 'x'.repeat(100_000) }] });
  assert.equal((await chat(request({ body: oversized }))).status, 413);
  assert.equal(fetch.mock.callCount(), 0);
});

test('chat stops before model invocation when the per-client quota is exhausted', async (t) => {
  withSettings(t);
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    assert.equal(new URL(url).origin, redisOrigin);
    return Response.json([{ result: [-1, 10] }]);
  });
  assert.equal((await chat(request())).status, 429);
});

test('chat separates data from instructions and describes available source coverage', async (t) => {
  withSettings(t);
  const rateLimitCalls = [];
  let modelRequest;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : await input.json();
    if (url === modelUrl) {
      modelRequest = body;
      return Response.json({ choices: [{ message: { content: 'Tỷ giá tham chiếu ECB.' } }] });
    }
    assert.equal(new URL(url).origin, redisOrigin);
    if (Array.isArray(body) && body.every(([command]) => command === 'GET')) {
      return Response.json(body.map(([, key]) => ({
        result: key === 'economic:ecb-fx-rates:v1'
          ? JSON.stringify({ rates: { EURJPY: { rate: 161, change1d: 1 } } })
          : null,
      })));
    }
    rateLimitCalls.push(JSON.stringify(body));
    return Response.json([{ result: [5, 10] }]);
  });

  const response = await chat(request());
  assert.equal(response.status, 200);
  assert.ok(rateLimitCalls.some((body) => body.includes('zupirus-ai-chat-ip')));
  assert.ok(rateLimitCalls.some((body) => body.includes('zupirus-ai-chat-service')));
  assert.doesNotMatch(modelRequest.messages[0].content, /EURJPY=161/);
  assert.match(modelRequest.messages.slice(1).map(({ content }) => content).join('\n'), /EURJPY=161.*\+0\.63%/);
  const data = await response.json();
  assert.equal(data.snapshotSources, 1);
  assert.equal(data.snapshotStatus, 'partial');
  assert.deepEqual(data.actions, []);
});

test('chat reads scoped FX sources and prefers exact pair evidence and headlines', async (t) => {
  t.mock.method(Date, 'now', () => Date.parse('2026-12-04T16:00:00Z'));
  withSettings(t);
  const { keys, requests } = stubChatUpstreams(t, {
    [ecbKey]: { rates: { EURUSD: { rate: 1.1 }, EURJPY: { rate: 161, date: '2026-12-04' } } },
    [commoditiesKey]: { quotes: [
      { symbol: 'EURJPY=X', price: 161.25, priceSource: 'Yahoo Finance', priceAt: '2026-12-04T14:35:00Z' },
      { symbol: 'GC=F', price: 4420 },
    ] },
  }, () => Response.json({ choices: [{ message: { content: 'Tỷ giá EUR/JPY.' } }] }));
  const response = await chat(request({ body: JSON.stringify({
    messages: [{ role: 'user', content: 'Phân tích EUR/JPY' }],
    headlines: [
      { title: 'Giá dầu Brent tăng', source: 'Energy Desk', pubDate: '2026-12-04' },
      { title: 'BOJ kỳ vọng tăng lãi suất', source: 'Economy Desk', pubDate: '2026-12-04' },
      { title: 'EUR/JPY biến động mạnh', source: 'FX Desk', pubDate: '2026-12-03' },
      { title: 'ECB cập nhật tỷ giá', source: 'ECB', pubDate: '2026-12-04' },
      { title: 'eur/jpy biến động mạnh', source: 'Mirror', pubDate: '2026-12-04' },
    ],
  }) }));
  assert.equal(response.status, 200);
  assert.ok(keys.includes(ecbKey));
  assert.ok(keys.includes(commoditiesKey));
  assert.ok(!keys.some((key) => /news:digest|market:crypto|market:stocks/.test(key)));

  const { referenceData } = JSON.parse(requests[0].messages.at(-1).content);
  assert.deepEqual(referenceData.headlines.map(({ title }) => title), [
    'EUR/JPY biến động mạnh', 'BOJ kỳ vọng tăng lãi suất', 'ECB cập nhật tỷ giá',
  ]);
  assert.match(referenceData.snapshotExcerpts[0].summary, /EURJPY=161 \[2026-12-04\]/);
  assert.match(referenceData.snapshotExcerpts[1].summary, /EURJPY=X: 161\.25 \[Yahoo Finance · 2026-12-04T14:35:00\.000Z\]/);
  assert.doesNotMatch(referenceData.snapshotExcerpts[1].summary, /GC=F/);
  assert.equal((await response.json()).replyMode, 'model');
});

test('chat inherits the topic in a follow-up and returns labeled evidence during a model outage', async (t) => {
  withSettings(t);
  const { keys } = stubChatUpstreams(t, {
    [goldKey]: { gold: { price: 4400 }, updatedAt: '2026-12-04T13:00:00Z' },
  }, () => new Response(null, { status: 503 }));

  const response = await chat(request({ body: JSON.stringify({
    messages: [
      { role: 'user', content: 'Giá vàng XAUUSD ra sao?' },
      { role: 'assistant', content: 'Đang theo dõi vàng.' },
      { role: 'user', content: 'Vì sao vậy?' },
    ],
  }) }));
  assert.equal(response.status, 200);
  assert.ok(keys.includes(goldKey));
  assert.ok(!keys.includes(ecbKey));
  const data = await response.json();
  assert.equal(data.replyMode, 'snapshot');
  assert.equal(data.model, null);
  assert.equal(data.snapshotSources, 1);
  assert.deepEqual(data.actions, []);
  assert.match(data.reply, /Trợ lý AI tạm thời chưa phản hồi/);
  assert.match(data.reply, /Hợp đồng vàng GC=F=4400.*Cập nhật bản tổng hợp 2026-12-04/);
});

test('chat does not retrieve financial context for a greeting or fabricate fallback data', async (t) => {
  withSettings(t);
  const { keys, requests } = stubChatUpstreams(t, {
    [ecbKey]: { rates: { EURJPY: { rate: 161 } } },
  }, () => new Response(null, { status: 503 }));
  const greeting = await chat(request({ body: JSON.stringify({
    messages: [{ role: 'user', content: 'Xin chào bạn!' }],
  }) }));
  assert.equal(greeting.status, 502);
  assert.deepEqual(keys, []);
  assert.deepEqual(JSON.parse(requests[0].messages.at(-1).content).referenceData.snapshotExcerpts, []);
});

for (const [ageMs, expected] of [[365 * 86_400_000, false], [-60_000, false], [60_000, true]]) {
  test(`chat reports whether the selected price observation is live (age ${ageMs})`, async (t) => {
    const now = Date.parse('2026-12-05T10:00:00Z');
    t.mock.method(Date, 'now', () => now);
    withSettings(t);
    stubChatUpstreams(t, {
      [commoditiesKey]: { quotes: [{ symbol: 'EURJPY=X', price: 161, priceAt: now - ageMs }] },
    }, () => Response.json({ choices: [{ message: { content: 'EUR/JPY.' } }] }));

    const response = await chat(request());
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.snapshotSources, 1);
    assert.equal(payload.hasLiveSnapshot, expected);
  });
}

test('chat derives requested FX directions from dated observations', async (t) => {
  withSettings(t);
  t.mock.method(Date, 'now', () => Date.parse('2026-12-07T12:00:00Z'));
  stubChatUpstreams(t, {
    [ecbKey]: { rates: { EURJPY: { rate: 160, date: '2026-12-04' }, EURUSD: { rate: 1.12, date: '2026-12-04' } } },
    [commoditiesKey]: { quotes: [
      { symbol: 'USDJPY=X', price: 145, priceAt: '2026-12-07T11:55:00Z' },
      { symbol: 'USDINR=X', price: 86, priceAt: '2026-12-07T11:55:00Z' },
    ] },
  }, () => new Response(null, { status: 503 }));
  const response = await chat(request({ body: JSON.stringify({
    messages: [{ role: 'user', content: 'JPY/USD và USD/INR' }],
  }) }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.replyMode, 'snapshot');
  assert.match(body.reply, /JPYUSD=0\.007.*tính từ tỷ giá EUR/);
  assert.match(body.reply, /JPYUSD=X: 0\.00689655/);
  assert.match(body.reply, /USDINR=X: 86/);
});

test('chat excludes future FRED data and checks the digest when browser news is old', async (t) => {
  withSettings(t);
  t.mock.method(Date, 'now', () => Date.parse('2026-12-07T12:00:00Z'));
  const { keys, requests } = stubChatUpstreams(t, {
    'economic:fred:v1:DGS10:0': { observations: [
      { value: 4.03, date: '2026-12-04' }, { value: 9.99, date: '2099-12-01' },
    ] },
    'news:digest:v1:finance:vi': { categories: { rates: { items: [
      { title: 'Fed cập nhật chính sách', publishedAt: '2026-12-07T11:00:00Z' },
    ] } } },
  }, () => Response.json({ choices: [{ message: { content: 'Tóm tắt dữ liệu.' } }] }));
  const response = await chat(request({ body: JSON.stringify({
    messages: [{ role: 'user', content: 'Tin Fed hiện tại?' }],
    headlines: ['Fed A', 'Fed B', 'Fed C'].map((title) => ({ title, pubDate: '2001-01-01' })),
  }) }));
  assert.equal(response.status, 200);
  assert.ok(keys.includes('news:digest:v1:finance:vi'));
  const { referenceData } = JSON.parse(requests[0].messages.at(-1).content);
  assert.equal(referenceData.headlines[0].title, 'Fed cập nhật chính sách');
  assert.match(JSON.stringify(referenceData.snapshotExcerpts), /4\.03%/);
  assert.doesNotMatch(JSON.stringify(referenceData.snapshotExcerpts), /9\.99%/);
});

test('chat has a bounded model deadline that leaves time for the snapshot', async (t) => {
  withSettings(t);
  const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms) => originalTimeout(ms > 20_000 && ms < 28_000 ? 30 : ms));
  const keepAlive = setTimeout(() => {}, 1_000);
  t.after(() => clearTimeout(keepAlive));
  stubChatUpstreams(t, {
    [ecbKey]: { rates: { EURJPY: { rate: 160 } } },
  }, (signal) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const response = await chat(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).replyMode, 'snapshot');
});
