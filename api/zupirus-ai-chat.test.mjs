import assert from 'node:assert/strict';
import test from 'node:test';
import { __resetRateLimitForTest } from './_rate-limit.js';
import chat from './zupirus-ai-chat.js';

const appOrigin = 'https://app.zupirus.com';
const redisOrigin = 'https://redis.example';
const modelUrl = 'https://llm.example/v1/chat/completions';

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
