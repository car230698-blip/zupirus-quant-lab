import { jsonResponse } from './_json-response.js';

export const config = { runtime: 'edge' };

const ALLOWED_SYMBOLS = {
  XAUUSD: 'Vàng giao ngay (XAU/USD — nhạy cảm với lãi suất Fed, lợi suất TPCP Mỹ 10Y, DXY, lạm phát CPI/PCE, nhu cầu trú ẩn địa chính trị và NHTW mua vàng)',
  DXY: 'Chỉ số Đô la Mỹ (DXY — nhạy cảm với chính sách Fed, CPI/PCE/NFP Mỹ, lợi suất TPCP Mỹ, thuế quan và dòng tiền trú ẩn)',
  EURUSD: 'Tỷ giá EUR/USD (chênh lệch lãi suất ECB vs Fed, CPI/PMI Khu vực Euro & Mỹ, giá năng lượng châu Âu)',
  USDJPY: 'Tỷ giá USD/JPY (chênh lệch lợi suất Mỹ-Nhật, quyết định lãi suất BoJ, can thiệp tỷ giá Bộ Tài chính Nhật, khẩu vị rủi ro)',
  GBPUSD: 'Tỷ giá GBP/USD (chính sách BoE vs Fed, lạm phát/GDP/việc làm Anh và Mỹ)',
  AUDUSD: 'Tỷ giá AUD/USD (chính sách RBA vs Fed, kinh tế Trung Quốc, giá quặng sắt/hàng hoá và khẩu vị rủi ro toàn cầu)',
  USDCAD: 'Tỷ giá USD/CAD (chính sách BoC vs Fed, giá dầu WTI/Brent và dữ liệu việc làm Canada/Mỹ)',
  USOIL: 'Dầu thô WTI/Brent (căng thẳng Trung Đông/eo biển Hormuz/Biển Đỏ, sản lượng OPEC+, tồn kho EIA, nhu cầu Trung Quốc & Mỹ)',
  BTCUSD: 'Bitcoin (BTC/USD — thanh khoản toàn cầu, lãi suất Fed, dòng tiền ETF Bitcoin, quy định pháp lý crypto và khẩu vị rủi ro)',
};

const CACHE_TTL_SEC = 900; // 15 minutes
const doFetch = (...args) => globalThis.fetch(...args);

function simpleHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

async function redisGet(key) {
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
    if (typeof data?.result === 'string') {
      return JSON.parse(data.result);
    }
    return null;
  } catch {
    return null;
  }
}

async function redisSet(key, value, ttlSec) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return;
  try {
    await doFetch(`${url.replace(/\/$/, '')}/set/${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'ZupirusFinanceMonitor/1.0',
      },
      body: JSON.stringify({ value: JSON.stringify(value), ex: ttlSec }),
    });
  } catch {
    // Non-fatal cache write error
  }
}

function extractJsonObject(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('Invalid JSON returned by LLM');
  }
}

function normalizeBias(val) {
  const s = String(val || '').toUpperCase();
  if (s === 'BULLISH' || s === 'BEARISH' || s === 'MIXED' || s === 'NEUTRAL') return s;
  return 'NEUTRAL';
}

function normalizeImpact(val) {
  const s = String(val || '').toUpperCase();
  if (s === 'HIGH' || s === 'MEDIUM' || s === 'LOW') return s;
  return 'LOW';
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

  const symbol = String(body?.symbol || 'XAUUSD').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!ALLOWED_SYMBOLS[symbol]) {
    return jsonResponse({ error: 'unsupported_symbol', supported: Object.keys(ALLOWED_SYMBOLS) }, 400, corsHeaders);
  }

  const force = Boolean(body?.force);
  const rawHeadlines = Array.isArray(body?.headlines) ? body.headlines : [];
  const headlines = rawHeadlines
    .filter((h) => h && typeof h.title === 'string' && h.title.trim().length > 6)
    .slice(0, 22)
    .map((h, idx) => ({
      index: idx,
      title: String(h.title).trim().slice(0, 220),
      source: String(h.source || 'News').trim().slice(0, 60),
      link: typeof h.link === 'string' ? h.link.trim() : '',
      pubDate: typeof h.pubDate === 'string' ? h.pubDate : '',
      category: typeof h.category === 'string' ? h.category : '',
    }));

  if (headlines.length === 0) {
    return jsonResponse({
      symbol,
      overallBias: 'NEUTRAL',
      impactLevel: 'LOW',
      confidence: 0,
      summary: `Hiện chưa có tin tức kinh tế hoặc địa chính trị nổi bật liên quan trực tiếp đến ${symbol} trong nguồn dữ liệu hiện tại.`,
      bullishDrivers: [],
      bearishDrivers: [],
      items: [],
      analyzedCount: 0,
      cached: false,
      updatedAt: new Date().toISOString(),
    }, 200, corsHeaders);
  }

  const fingerprint = simpleHash(`${symbol}|${headlines.map((h) => h.title).join('|')}`);
  const cacheKey = `forex-ai-impact:v1:${symbol}:${fingerprint}`;

  if (!force) {
    const cached = await redisGet(cacheKey);
    if (cached && cached.symbol === symbol) {
      return jsonResponse({ ...cached, cached: true }, 200, {
        ...corsHeaders,
        'Cache-Control': 'private, max-age=120',
      });
    }
  }

  const llmUrl = process.env.LLM_API_URL || 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
  const llmKey = process.env.LLM_API_KEY || process.env.GEMINI_API_KEY || '';
  const llmModel = process.env.LLM_MODEL || 'gemini-3-flash-preview';

  if (!llmKey) {
    return jsonResponse({ error: 'llm_not_configured' }, 503, corsHeaders);
  }

  const numberedList = headlines
    .map((h) => `[${h.index}] (${h.source}${h.category ? ` · ${h.category}` : ''}) ${h.title}`)
    .join('\n');

  const systemPrompt = [
    'Bạn là chuyên gia phân tích vĩ mô, Forex và Hàng hoá cấp tổ chức (Macro & FX Strategist).',
    'Nhiệm vụ: đánh giá tác động thực tế của danh sách tin tức kinh tế & địa chính trị bên dưới lên mã tài sản được yêu cầu.',
    'Quy tắc bắt buộc:',
    '1. Chỉ giữ lại những tin THỰC SỰ có cơ chế tác động hợp lý lên mã đang xét; bỏ qua các tin nhiễu hoặc không liên quan.',
    '2. Phân biệt chính xác chiều tác động (ví dụ: USD mạnh / lợi suất Mỹ tăng / Fed diều hâu -> BEARISH cho XAUUSD và EURUSD, BULLISH cho DXY và USDJPY; căng thẳng địa chính trị / chiến sự / Hormuz -> BULLISH cho XAUUSD và USOIL).',
    '3. Viết hoàn toàn bằng tiếng Việt chuyên nghiệp, ngắn gọn, đi thẳng vào cơ chế truyền dẫn giá.',
    '4. CHỈ trả về JSON hợp lệ theo đúng schema, không thêm markdown hay văn bản thừa.',
  ].join('\n');

  const userPrompt = [
    `Mã phân tích: ${symbol} — ${ALLOWED_SYMBOLS[symbol]}`,
    '',
    'Danh sách tin tức mới nhất:',
    numberedList,
    '',
    'Trả về JSON theo đúng cấu trúc:',
    '{',
    '  "overallBias": "BULLISH" | "BEARISH" | "NEUTRAL" | "MIXED",',
    '  "impactLevel": "HIGH" | "MEDIUM" | "LOW",',
    '  "confidence": 0-100,',
    '  "summary": "2-3 câu tóm tắt bức tranh tác động tin tức hiện tại lên mã này",',
    '  "bullishDrivers": ["1-3 yếu tố chính đang hỗ trợ TĂNG"],',
    '  "bearishDrivers": ["1-3 yếu tố chính đang gây áp lực GIẢM"],',
    '  "items": [',
    '    {',
    '      "index": 0,',
    '      "direction": "BULLISH" | "BEARISH" | "NEUTRAL",',
    '      "impact": "HIGH" | "MEDIUM" | "LOW",',
    '      "horizon": "SHORT" | "MEDIUM",',
    '      "mechanism": "1 câu giải thích cơ chế tác động cụ thể lên ' + symbol + '"',
    '    }',
    '  ]',
    '}',
  ].join('\n');

  const candidateModels = [...new Set([
    llmModel,
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-3.1-flash-lite',
  ].filter(Boolean))];

  try {
    let llmRes = null;
    let lastStatus = 502;
    let lastErrTxt = '';

    for (const model of candidateModels) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20_000);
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
            temperature: 0.2,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          }),
        });
        clearTimeout(timer);
        if (res.ok) {
          llmRes = res;
          break;
        }
        lastStatus = res.status;
        lastErrTxt = await res.text().catch(() => '');
        // Retry with next fallback model on transient 503/429/404/500
        if (![404, 429, 500, 502, 503, 504].includes(res.status)) break;
      } catch (fetchErr) {
        clearTimeout(timer);
        lastErrTxt = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
      }
    }

    if (!llmRes) {
      return jsonResponse({ error: 'llm_upstream_error', status: lastStatus, detail: lastErrTxt.slice(0, 200) }, 502, corsHeaders);
    }

    const llmJson = await llmRes.json();
    const content = llmJson?.choices?.[0]?.message?.content;
    const parsed = extractJsonObject(content);

    const byIndex = new Map(headlines.map((h) => [h.index, h]));
    const items = (Array.isArray(parsed?.items) ? parsed.items : [])
      .map((it) => {
        const src = byIndex.get(Number(it?.index));
        if (!src) return null;
        return {
          index: src.index,
          title: src.title,
          source: src.source,
          link: src.link,
          pubDate: src.pubDate,
          direction: normalizeBias(it?.direction),
          impact: normalizeImpact(it?.impact),
          horizon: String(it?.horizon || 'SHORT').toUpperCase() === 'MEDIUM' ? 'MEDIUM' : 'SHORT',
          mechanism: String(it?.mechanism || '').trim().slice(0, 260),
        };
      })
      .filter(Boolean)
      .slice(0, 12);

    const impactRank = { HIGH: 0, MEDIUM: 1, LOW: 2 };
    items.sort((a, b) => (impactRank[a.impact] ?? 2) - (impactRank[b.impact] ?? 2));

    const result = {
      symbol,
      overallBias: normalizeBias(parsed?.overallBias),
      impactLevel: normalizeImpact(parsed?.impactLevel),
      confidence: Math.max(0, Math.min(100, Math.round(Number(parsed?.confidence) || 60))),
      summary: String(parsed?.summary || '').trim(),
      bullishDrivers: (Array.isArray(parsed?.bullishDrivers) ? parsed.bullishDrivers : [])
        .map((s) => String(s).trim())
        .filter(Boolean)
        .slice(0, 3),
      bearishDrivers: (Array.isArray(parsed?.bearishDrivers) ? parsed.bearishDrivers : [])
        .map((s) => String(s).trim())
        .filter(Boolean)
        .slice(0, 3),
      items,
      analyzedCount: headlines.length,
      cached: false,
      updatedAt: new Date().toISOString(),
    };

    await redisSet(cacheKey, result, CACHE_TTL_SEC);

    return jsonResponse(result, 200, {
      ...corsHeaders,
      'Cache-Control': 'private, max-age=120',
    });
  } catch (err) {
    return jsonResponse(
      { error: 'analysis_failed', detail: err instanceof Error ? err.message : String(err) },
      502,
      corsHeaders,
    );
  }
}
