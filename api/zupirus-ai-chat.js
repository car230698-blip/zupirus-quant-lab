import { jsonResponse } from './_json-response.js';

export const config = { runtime: 'edge' };

const doFetch = (...args) => globalThis.fetch(...args);

const CONTEXT_KEYS = {
  stocks: 'market:stocks-bootstrap:v1',
  commodities: 'market:commodities-bootstrap:v1',
  crypto: 'market:crypto:v1',
  etfFlows: 'market:etf-flows:v1',
  sectors: 'market:sectors:v2',
  macroSignals: 'economic:macro-signals:v1',
  ecbFx: 'economic:ecb-fx-rates:v1',
  econCalendar: 'economic:econ-calendar:v1',
  energy: 'economic:energy:v1:all',
  fredFedFunds: 'economic:fred:v1:FEDFUNDS:0',
  fredDgs10: 'economic:fred:v1:DGS10:0',
  fredDgs2: 'economic:fred:v1:DGS2:0',
  fredUnrate: 'economic:fred:v1:UNRATE:0',
  fredVix: 'economic:fred:v1:VIXCLS:0',
  predictions: 'prediction:markets-bootstrap:v1',
  correlations: 'correlation:cards-bootstrap:v1',
  iranEvents: 'conflict:iran-events:v1',
  riskScores: 'risk:scores:sebuf:stale:v1',
};

async function redisGetJson(key) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    const res = await doFetch(`${url.replace(/\/$/, '')}/get/${encodeURIComponent(key)}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'User-Agent': 'ZupirusFinanceMonitor/1.0',
      },
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (typeof data?.result === 'string') return JSON.parse(data.result);
    if (data?.result && typeof data.result === 'object') return data.result;
    return null;
  } catch {
    return null;
  }
}

function summarizeQuotes(raw, label, limit = 12) {
  const list = Array.isArray(raw) ? raw : (raw?.quotes || raw?.items || raw?.data || []);
  if (!Array.isArray(list) || list.length === 0) return '';
  const rows = list.slice(0, limit).map((q) => {
    const sym = q.symbol || q.ticker || q.id || q.name || '?';
    const name = q.name && q.name !== sym ? ` (${q.name})` : '';
    const price = q.price ?? q.current_price ?? q.regularMarketPrice ?? q.value;
    const chg = q.change ?? q.changePercent ?? q.change_pct ?? q.price_change_percentage_24h;
    const pStr = typeof price === 'number' ? price.toLocaleString('en-US', { maximumFractionDigits: 4 }) : String(price ?? 'N/A');
    const cStr = typeof chg === 'number' ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%` : '';
    return `${sym}${name}: ${pStr}${cStr ? ` (${cStr})` : ''}`;
  });
  return `${label}: ${rows.join(' | ')}`;
}

function summarizePredictions(raw) {
  const list = Array.isArray(raw) ? raw : (raw?.markets || raw?.items || []);
  if (!Array.isArray(list) || list.length === 0) return '';
  const rows = list.slice(0, 8).map((m) => {
    const title = String(m.title || m.question || '').slice(0, 90);
    const yes = m.yesPrice ?? m.probability ?? m.outcomePrices?.[0];
    const pct = typeof yes === 'number' ? `${yes <= 1 ? Math.round(yes * 100) : Math.round(yes)}%` : '';
    return `${title}${pct ? ` [${pct}]` : ''}`;
  });
  return `Polymarket: ${rows.join(' ; ')}`;
}

function summarizeRiskScores(raw) {
  const list = Array.isArray(raw) ? raw : (raw?.ciiScores || raw?.scores || raw?.countries || []);
  if (!Array.isArray(list) || list.length === 0) return '';
  const top = [...list]
    .sort((a, b) => (Number(b.score ?? b.cii ?? 0)) - (Number(a.score ?? a.cii ?? 0)))
    .slice(0, 8)
    .map((c) => `${c.countryName || c.name || c.countryCode || c.code}: ${Math.round(Number(c.score ?? c.cii ?? 0))}/100`);
  return `Chỉ số Bất ổn Quốc gia (CII cao nhất): ${top.join(', ')}`;
}

function summarizeCorrelations(raw) {
  const list = Array.isArray(raw) ? raw : (raw?.cards || raw?.items || []);
  if (!Array.isArray(list) || list.length === 0) return '';
  const rows = list.slice(0, 6).map((c) => `${c.domain || c.category || 'signal'}: ${String(c.title || c.summary || '').slice(0, 110)}`);
  return `Tín hiệu tương quan Địa chính trị/Kinh tế: ${rows.join(' ; ')}`;
}

async function buildLiveSystemSnapshot() {
  const entries = await Promise.all(
    Object.entries(CONTEXT_KEYS).map(async ([k, redisKey]) => [k, await redisGetJson(redisKey)]),
  );
  const data = Object.fromEntries(entries);
  const lines = [];

  const s1 = summarizeQuotes(data.stocks, 'Chứng khoán & Chỉ số', 12);
  if (s1) lines.push(s1);
  const s2 = summarizeQuotes(data.commodities, 'Hàng hoá (Vàng, Dầu, Kim loại)', 10);
  if (s2) lines.push(s2);
  const s3 = summarizeQuotes(data.crypto, 'Tiền mã hoá', 8);
  if (s3) lines.push(s3);

  if (data.macroSignals && typeof data.macroSignals === 'object') {
    const ms = data.macroSignals;
    const verdict = ms.verdict || ms.summary || '';
    const sigs = ms.signals ? JSON.stringify(ms.signals).slice(0, 400) : '';
    if (verdict || sigs) lines.push(`Tín hiệu vĩ mô / Bitcoin Market Conditions: verdict=${verdict} ${sigs}`);
  }

  // FRED key US macro rates
  const fredParts = [];
  for (const [label, key] of [
    ['FedFunds', 'fredFedFunds'],
    ['US10Y', 'fredDgs10'],
    ['US2Y', 'fredDgs2'],
    ['US Unemp', 'fredUnrate'],
    ['VIX', 'fredVix'],
  ]) {
    const f = data[key];
    const obs = Array.isArray(f?.observations) ? f.observations : (Array.isArray(f?.data) ? f.data : []);
    const last = obs[obs.length - 1] || f?.latest;
    const val = last?.value ?? f?.value;
    if (val !== undefined && val !== null) fredParts.push(`${label}: ${val}${last?.date ? ` (${last.date})` : ''}`);
  }
  if (fredParts.length > 0) lines.push(`Chỉ số Vĩ mô Mỹ (FRED): ${fredParts.join(' | ')}`);

  // ECB FX rates
  if (data.ecbFx && typeof data.ecbFx === 'object') {
    const rates = data.ecbFx.rates || data.ecbFx.latest?.rates || data.ecbFx;
    if (rates && typeof rates === 'object') {
      const fxPairs = ['USD', 'JPY', 'GBP', 'AUD', 'CAD', 'CHF', 'CNY']
        .filter((c) => rates[c] !== undefined)
        .map((c) => `EUR/${c}=${rates[c]}`);
      if (fxPairs.length > 0) lines.push(`Tỷ giá FX (ECB): ${fxPairs.join(' | ')}`);
    }
  }

  // Energy prices (EIA)
  if (data.energy && typeof data.energy === 'object') {
    const prices = Array.isArray(data.energy.prices) ? data.energy.prices : (Array.isArray(data.energy.items) ? data.energy.items : []);
    if (prices.length > 0) {
      lines.push(`Năng lượng (EIA): ${prices.slice(0, 6).map((p) => `${p.name || p.commodity}: ${p.price ?? p.value} ${p.unit || ''}`).join(' | ')}`);
    }
  }

  // Economic calendar highlights
  if (data.econCalendar) {
    const evs = Array.isArray(data.econCalendar) ? data.econCalendar : (data.econCalendar.events || data.econCalendar.items || []);
    if (evs.length > 0) {
      const topEvs = evs.slice(0, 8).map((e) => `${e.country || ''} ${e.event || e.title || ''} (${e.date || e.time || ''}${e.actual !== undefined ? `, thực tế=${e.actual}` : ''}${e.forecast !== undefined ? `, dự báo=${e.forecast}` : ''})`);
      lines.push(`Lịch kinh tế nổi bật: ${topEvs.join(' ; ')}`);
    }
  }

  const s4 = summarizeRiskScores(data.riskScores);
  if (s4) lines.push(s4);
  const s5 = summarizeCorrelations(data.correlations);
  if (s5) lines.push(s5);
  const s6 = summarizePredictions(data.predictions);
  if (s6) lines.push(s6);

  if (data.iranEvents) {
    const evs = Array.isArray(data.iranEvents) ? data.iranEvents : (data.iranEvents.events || []);
    if (evs.length > 0) {
      lines.push(`Sự kiện Trung Đông/Iran gần đây (${evs.length} sự kiện): ${evs.slice(0, 4).map((e) => String(e.title || e.description || '').slice(0, 90)).join(' ; ')}`);
    }
  }

  return lines.join('\n');
}

export default async function handler(req) {
  const corsHeaders = {
    'Access-Control-Allow-Origin': req.headers.get('origin') || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-WorldMonitor-Key',
  };

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'method_not_allowed' }, 405, corsHeaders);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'invalid_json' }, 400, corsHeaders);
  }

  const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
  const messages = rawMessages
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-10)
    .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 2000) }));

  if (messages.length === 0) {
    return jsonResponse({ error: 'empty_messages' }, 400, corsHeaders);
  }

  const rawHeadlines = Array.isArray(body?.headlines) ? body.headlines : [];
  const headlinesText = rawHeadlines
    .filter((h) => h && typeof h.title === 'string' && h.title.trim())
    .slice(0, 30)
    .map((h, i) => `${i + 1}. [${h.source || 'News'}${h.pubDate ? ` · ${String(h.pubDate).slice(0, 16)}` : ''}] ${String(h.title).trim().slice(0, 200)}`)
    .join('\n');

  const dashboardSummary = typeof body?.dashboardContext === 'string' ? body.dashboardContext.slice(0, 1200) : '';

  const llmUrl = process.env.LLM_API_URL || 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
  const llmKey = process.env.LLM_API_KEY || process.env.GEMINI_API_KEY || '';
  const llmModel = process.env.LLM_MODEL || 'gemini-3-flash-preview';

  if (!llmKey) {
    return jsonResponse({ error: 'llm_not_configured' }, 503, corsHeaders);
  }

  const liveSnapshot = await buildLiveSystemSnapshot();

  const systemPrompt = [
    'Bạn là **Trợ lý AI Zupirus** — một AI Agent chuyên sâu về Tài chính toàn cầu, Forex, Vàng (XAUUSD), Dầu (WTI/Brent), Crypto, Vĩ mô (Fed/ECB/BoJ/FRED) và Địa chính trị, được tích hợp trực tiếp vào hệ thống dashboard `app.zupirus.com`.',
    `Thời điểm hệ thống hiện tại (UTC): ${new Date().toISOString()}`,
    '',
    '=== DỮ LIỆU LIVE TỪ HỆ THỐNG REDIS CỦA APP.ZUPIRUS.COM ===',
    liveSnapshot || '(Chưa có snapshot Redis)',
    '',
    dashboardSummary ? `=== TRẠNG THÁI DASHBOARD HIỆN TẠI ===\n${dashboardSummary}\n` : '',
    '=== TIN TỨC KINH TẾ & ĐỊA CHÍNH TRỊ MỚI NHẤT TRÊN HỆ THỐNG ===',
    headlinesText || '(Chưa có tin tức đính kèm)',
    '',
    '=== NGUYÊN TẮC TRẢ LỜI ===',
    '1. Trả lời bằng **tiếng Việt** tự nhiên, sắc bén, súc tích, có cấu trúc rõ ràng (dùng gạch đầu dòng, in đậm ý chính).',
    '2. Luôn bám sát DỮ LIỆU LIVE và TIN TỨC thực tế ở trên. Khi người dùng hỏi về một mã cụ thể (ví dụ XAUUSD, EURUSD, USDJPY, DXY, USOIL, BTCUSD), hãy:',
    '   - Nêu rõ xu hướng tác động tổng hợp (**TĂNG / GIẢM / GIẰNG CO 2 CHIỀU / TRUNG LẬP**) và mức độ tác động.',
    '   - Liệt kê cụ thể các tin tức/số liệu đang tác động trực tiếp kèm cơ chế truyền dẫn (ví dụ: lợi suất Mỹ, Fed, DXY, căng thẳng Hormuz/Trung Đông...).',
    '   - Trích dẫn nguồn tin hoặc con số thực có trong dữ liệu hệ thống, tuyệt đối KHÔNG bịa giá hay tin không có.',
    '3. Nếu một dữ liệu chưa có trong snapshot hiện tại, hãy nói thẳng là chưa có thay vì đoán mò.',
  ].join('\n');

  const candidateModels = [...new Set([
    llmModel,
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-3.1-flash-lite',
  ].filter(Boolean))];

  let llmRes = null;
  let usedModel = llmModel;
  let lastStatus = 502;
  let lastErr = '';

  for (const model of candidateModels) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const res = await doFetch(llmUrl, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${llmKey}`,
          'Content-Type': 'application/json',
          'User-Agent': 'ZupirusFinanceMonitor/1.0',
        },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          messages: [{ role: 'system', content: systemPrompt }, ...messages],
        }),
      });
      clearTimeout(timer);
      if (res.ok) {
        llmRes = res;
        usedModel = model;
        break;
      }
      lastStatus = res.status;
      lastErr = await res.text().catch(() => '');
      if (![404, 429, 500, 502, 503, 504].includes(res.status)) break;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }

  if (!llmRes) {
    return jsonResponse({ error: 'llm_upstream_error', status: lastStatus, detail: lastErr.slice(0, 200) }, 502, corsHeaders);
  }

  try {
    const llmJson = await llmRes.json();
    const reply = String(llmJson?.choices?.[0]?.message?.content || '').trim();
    return jsonResponse({
      reply: reply || 'Không nhận được phản hồi từ AI.',
      model: usedModel,
      contextHeadlines: rawHeadlines.length,
      hasLiveSnapshot: liveSnapshot.length > 0,
      timestamp: new Date().toISOString(),
    }, 200, corsHeaders);
  } catch (err) {
    return jsonResponse({ error: 'parse_failed', detail: err instanceof Error ? err.message : String(err) }, 502, corsHeaders);
  }
}
