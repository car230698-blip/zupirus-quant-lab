import { jsonResponse } from './_json-response.js';
import { readJsonBatchFromUpstashWithStatus } from './_upstash-json.js';

export const config = { runtime: 'edge' };

const doFetch = (...args) => globalThis.fetch(...args);

const CONTEXT_KEY_ENTRIES = [
  ['stocks', 'market:stocks-bootstrap:v1'],
  ['commodities', 'market:commodities-bootstrap:v1'],
  ['goldExtended', 'market:gold-extended:v1'],
  ['crypto', 'market:crypto:v1'],
  ['etfFlows', 'market:etf-flows:v1'],
  ['cot', 'market:cot:v1'],
  ['fearGreed', 'market:fear-greed:v1'],
  ['macroSignals', 'economic:macro-signals:v1'],
  ['ecbFx', 'economic:ecb-fx-rates:v1'],
  ['econCalendar', 'economic:econ-calendar:v1'],
  ['energy', 'economic:energy:v1:all'],
  ['fredFedFunds', 'economic:fred:v1:FEDFUNDS:0'],
  ['fredSofr', 'economic:fred:v1:SOFR:0'],
  ['fredDgs10', 'economic:fred:v1:DGS10:0'],
  ['fredDgs2', 'economic:fred:v1:DGS2:0'],
  ['fredSpread10y2y', 'economic:fred:v1:T10Y2Y:0'],
  ['fredCpi', 'economic:fred:v1:CPIAUCSL:0'],
  ['fredUnrate', 'economic:fred:v1:UNRATE:0'],
  ['fredVix', 'economic:fred:v1:VIXCLS:0'],
  ['chokepoints', 'supply_chain:chokepoints:v4'],
  ['predictions', 'prediction:markets-bootstrap:v1'],
  ['correlations', 'correlation:cards-bootstrap:v1'],
  ['riskScores', 'risk:scores:sebuf:stale:v14'],
  ['digestVi', 'news:digest:v1:finance:vi'],
  ['digestEn', 'news:digest:v1:finance:en'],
];

const ALLOWED_PANELS = new Set([
  'gold-intelligence',
  'economic-calendar',
  'yield-curve',
  'cot-positioning',
  'supply-chain',
  'hormuz-tracker',
  'macro-signals',
  'fx',
  'cii',
  'polymarket',
  'fear-greed',
  'energy-complex',
]);

const ALLOWED_LAYERS = new Set([
  'stockExchanges',
  'financialCenters',
  'centralBanks',
  'tradeRoutes',
  'waterways',
  'pipelines',
  'conflicts',
  'hotspots',
  'bases',
  'military',
  'ciiChoropleth',
]);

function extractList(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw.quotes)) return raw.quotes;
  if (Array.isArray(raw.items)) return raw.items;
  if (Array.isArray(raw.coins)) return raw.coins;
  if (Array.isArray(raw.data)) return raw.data;
  return [];
}

function formatQuoteItem(q) {
  const sym = q.symbol || q.ticker || q.id || q.name || '?';
  const name = q.name && q.name !== sym ? ` (${q.name})` : '';
  const price = q.price ?? q.current_price ?? q.regularMarketPrice ?? q.value;
  const chg = q.changePercent ?? q.change_pct ?? q.price_change_percentage_24h ?? q.change;
  const pStr = typeof price === 'number' ? price.toLocaleString('en-US', { maximumFractionDigits: 4 }) : String(price ?? 'N/A');
  const cStr = typeof chg === 'number' ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%` : '';
  return `${sym}${name}: ${pStr}${cStr ? ` (${cStr})` : ''}`;
}

function summarizePriorityQuotes(raw, label, prioritySymbols, fallbackLimit = 12) {
  const list = extractList(raw);
  if (list.length === 0) return '';
  let picked = [];
  if (prioritySymbols && prioritySymbols.length > 0) {
    const wanted = new Set(prioritySymbols.map((s) => s.toLowerCase()));
    picked = list.filter((q) => {
      const sym = String(q.symbol || q.ticker || q.id || '').toLowerCase();
      return wanted.has(sym);
    });
  }
  if (picked.length < 6) {
    for (const q of list) {
      if (picked.length >= fallbackLimit) break;
      if (!picked.includes(q)) picked.push(q);
    }
  }
  return `${label}: ${picked.map(formatQuoteItem).join(' | ')}`;
}

function lastFredObs(raw) {
  const obs = raw?.series?.observations || raw?.observations || [];
  if (!Array.isArray(obs) || obs.length === 0) return null;
  for (let i = obs.length - 1; i >= 0; i--) {
    if (obs[i]?.value !== undefined && obs[i]?.value !== '.') {
      return { value: obs[i].value, date: obs[i].date || '' };
    }
  }
  return null;
}

function parseTrailingActions(rawReply) {
  const text = String(rawReply || '');
  const match = text.match(/<!--ZUPIRUS_ACTIONS:(\[[\s\S]*?\])-->/);
  if (!match) return { cleanReply: text.trim(), actions: [] };

  const cleanReply = text.replace(match[0], '').trim();
  let parsed = [];
  try {
    parsed = JSON.parse(match[1]);
  } catch {
    return { cleanReply, actions: [] };
  }
  if (!Array.isArray(parsed)) return { cleanReply, actions: [] };

  const validActions = [];
  for (const act of parsed.slice(0, 4)) {
    if (!act || typeof act !== 'object') continue;
    const type = String(act.type || '');
    const label = String(act.label || '').trim().slice(0, 50);
    if ((type === 'fly_to_country' || type === 'open_country_brief') && /^[A-Z]{2}$/.test(String(act.code || '').toUpperCase())) {
      const code = String(act.code).toUpperCase();
      validActions.push({
        type,
        code,
        label: label || (type === 'open_country_brief' ? `Hồ sơ ${code}` : `Zoom tới ${code}`),
      });
    } else if (type === 'fly_to_chokepoint' && typeof act.id === 'string') {
      validActions.push({
        type,
        id: act.id,
        label: label || `Zoom ${act.id}`,
      });
    } else if (type === 'toggle_layer' && ALLOWED_LAYERS.has(String(act.layer))) {
      validActions.push({
        type,
        layer: String(act.layer),
        enabled: act.enabled !== false,
        label: label || `Lớp ${act.layer}`,
      });
    } else if (type === 'open_quick_panel' && ALLOWED_PANELS.has(String(act.panelId))) {
      validActions.push({
        type,
        panelId: String(act.panelId),
        label: label || `Mở ${act.panelId}`,
      });
    }
  }
  return { cleanReply, actions: validActions };
}

async function buildLiveSystemContext(clientHeadlines) {
  const keys = CONTEXT_KEY_ENTRIES.map(([, k]) => k);
  const batch = await readJsonBatchFromUpstashWithStatus(keys, 3_800, true);
  const data = {};
  CONTEXT_KEY_ENTRIES.forEach(([name], idx) => {
    data[name] = batch[idx]?.value ?? null;
  });

  const lines = [];

  // 1. Stocks & Indices
  const s1 = summarizePriorityQuotes(data.stocks, 'Chứng khoán & Chỉ số', ['^GSPC', '^NDX', '^IXIC', '^DJI', '^RUT'], 12);
  if (s1) lines.push(s1);

  // 2. Commodities + Spot FX from Yahoo commodities bootstrap
  const s2 = summarizePriorityQuotes(
    data.commodities,
    'Hàng hoá & Spot FX (Yahoo Live)',
    ['GC=F', 'SI=F', 'PL=F', 'HG=F', 'CL=F', 'BZ=F', 'NG=F', '^VIX', 'EURUSD=X', 'USDJPY=X', 'GBPUSD=X', 'AUDUSD=X', 'USDCAD=X', 'USDCHF=X', 'USDCNY=X'],
    18,
  );
  if (s2) lines.push(s2);

  // 3. Gold Extended + DXY + US10Y correlation drivers
  if (data.goldExtended && typeof data.goldExtended === 'object') {
    const g = data.goldExtended.gold;
    const drivers = Array.isArray(data.goldExtended.drivers) ? data.goldExtended.drivers : [];
    const drvStr = drivers
      .map((d) => `${d.label || d.symbol}: ${d.value} (${Number(d.changePct) >= 0 ? '+' : ''}${Number(d.changePct || 0).toFixed(2)}%, corr30d=${Number(d.correlation30d || 0).toFixed(2)})`)
      .join(' | ');
    const gParts = [];
    if (g?.price) gParts.push(`Vàng GC=F=${g.price} (H:${g.dayHigh ?? '-'} / L:${g.dayLow ?? '-'}, 1W:${g.returns?.w1 ?? '-'}%, 1M:${g.returns?.m1 ?? '-'}%, YTD:${g.returns?.ytd ?? '-'}%)`);
    if (drvStr) gParts.push(`Tương quan Vàng & DXY/Yield: ${drvStr}`);
    if (gParts.length > 0) lines.push(gParts.join(' — '));
  }

  // 4. Crypto + BTC ETF Flows
  const s3 = summarizePriorityQuotes(data.crypto, 'Tiền mã hoá', ['btc', 'bitcoin', 'eth', 'ethereum', 'sol', 'solana', 'bnb', 'xrp'], 8);
  if (s3) lines.push(s3);
  if (data.etfFlows?.summary) {
    const sm = data.etfFlows.summary;
    lines.push(`Dòng vốn BTC Spot ETF: hướng=${sm.netDirection || 'N/A'}, tổng ước tính=${sm.totalEstFlow ?? 'N/A'} (inflow=${sm.inflowCount ?? 0}, outflow=${sm.outflowCount ?? 0})`);
  }

  // 5. ECB FX Rates
  if (data.ecbFx?.rates && typeof data.ecbFx.rates === 'object') {
    const r = data.ecbFx.rates;
    const pairs = Object.entries(r)
      .slice(0, 8)
      .map(([k, v]) => `${k}=${v?.rate ?? v}${v?.change1d !== undefined ? ` (${Number(v.change1d) >= 0 ? '+' : ''}${(Number(v.change1d) * 100).toFixed(2)}%)` : ''}`);
    if (pairs.length > 0) lines.push(`Tỷ giá tham chiếu ECB: ${pairs.join(' | ')}`);
  }

  // 6. US Macro FRED Series
  const fredItems = [
    ['Fed Funds', 'fredFedFunds', '%'],
    ['SOFR', 'fredSofr', '%'],
    ['US 10Y', 'fredDgs10', '%'],
    ['US 2Y', 'fredDgs2', '%'],
    ['Spread 10Y-2Y', 'fredSpread10y2y', '%'],
    ['US CPI Index', 'fredCpi', ''],
    ['US Thất nghiệp', 'fredUnrate', '%'],
    ['VIX', 'fredVix', ''],
  ];
  const fredOut = [];
  for (const [lbl, key, unit] of fredItems) {
    const obs = lastFredObs(data[key]);
    if (obs) fredOut.push(`${lbl}: ${obs.value}${unit} (${obs.date})`);
  }
  if (fredOut.length > 0) lines.push(`Dữ liệu Vĩ mô Mỹ (FRED): ${fredOut.join(' | ')}`);

  // 7. Macro Regime + Composite Fear & Greed
  if (data.macroSignals?.verdict) {
    lines.push(`Chế độ Thanh khoản & BTC Macro Signals: ${data.macroSignals.verdict} (${data.macroSignals.bullishCount ?? '?'}/${data.macroSignals.totalCount ?? 7} tín hiệu tích cực)`);
  }
  if (data.fearGreed?.composite) {
    const fg = data.fearGreed.composite;
    lines.push(`Chỉ số Fear & Greed tổng hợp: ${fg.score}/100 (${fg.label || ''}, kỳ trước=${fg.previous ?? 'N/A'})`);
  }

  // 8. CFTC COT Institutional Positioning
  if (Array.isArray(data.cot?.instruments) && data.cot.instruments.length > 0) {
    const cotRows = data.cot.instruments.slice(0, 8).map((ins) => {
      const mm = ins.managedMoney;
      return `${ins.name || ins.code}: net=${mm?.netPct ?? 'N/A'}% (Δ tuần=${mm?.wowNetDelta ?? 'N/A'})`;
    });
    lines.push(`Vị thế Quỹ lớn CFTC COT (${data.cot.reportDate || 'mới nhất'}): ${cotRows.join(' | ')}`);
  }

  // 9. Economic Calendar (recent prints + upcoming)
  if (data.econCalendar && typeof data.econCalendar === 'object') {
    const prints = Array.isArray(data.econCalendar.recentPrints) ? data.econCalendar.recentPrints : [];
    if (prints.length > 0) {
      lines.push(
        `Số liệu kinh tế Mỹ vừa công bố: ${prints
          .slice(0, 6)
          .map((p) => `${p.event}: thực tế=${p.actual}${p.unit || ''} (trước=${p.previous}${p.unit || ''}, ngày ${p.obsDate})`)
          .join(' ; ')}`,
      );
    }
    const evs = Array.isArray(data.econCalendar.events) ? data.econCalendar.events : [];
    if (evs.length > 0) {
      lines.push(
        `Lịch kinh tế sắp tới: ${evs
          .slice(0, 8)
          .map((e) => `[${e.country || ''}] ${e.event || e.title || ''} (${e.date || ''} ${e.time || ''}${e.estimate ? `, dự báo=${e.estimate}` : ''}${e.previous ? `, trước=${e.previous}` : ''})`)
          .join(' ; ')}`,
      );
    }
  }

  // 10.EIA Energy
  const ePrices = Array.isArray(data.energy?.prices) ? data.energy.prices : (Array.isArray(data.energy) ? data.energy : []);
  if (ePrices.length > 0) {
    lines.push(`Giá Năng lượng EIA: ${ePrices.slice(0, 6).map((p) => `${p.name || p.commodity}: ${p.price ?? p.value} ${p.unit || ''}`).join(' | ')}`);
  }

  // 11. Maritime Chokepoints & Hormuz
  if (Array.isArray(data.chokepoints?.chokepoints) && data.chokepoints.chokepoints.length > 0) {
    const cps = data.chokepoints.chokepoints.slice(0, 6).map((c) => {
      const flow = c.flowEstimate ? `, dầu=${c.flowEstimate.currentMbd ?? '?'}/${c.flowEstimate.baselineMbd ?? '?'} mb/d` : '';
      return `${c.name} [${c.status || 'normal'}, điểm gián đoạn=${c.disruptionScore ?? 0}/100${flow}]`;
    });
    lines.push(`Eo biển Chiến lược & Hormuz: ${cps.join(' | ')}`);
  }

  // 12. CII Country Instability v14
  const ciiList = Array.isArray(data.riskScores?.ciiScores) ? data.riskScores.ciiScores : [];
  if (ciiList.length > 0) {
    const topCii = [...ciiList]
      .sort((a, b) => Number(b.combinedScore ?? 0) - Number(a.combinedScore ?? 0))
      .slice(0, 10)
      .map((c) => `${c.region}: ${Math.round(Number(c.combinedScore ?? 0))}/100`);
    lines.push(`Chỉ số Bất ổn Quốc gia (CII v14 cao nhất): ${topCii.join(', ')}`);
  }

  // 13. Correlations & Polymarket
  if (data.correlations && typeof data.correlations === 'object') {
    const cards = [
      ...(data.correlations.economic || []),
      ...(data.correlations.escalation || []),
      ...(data.correlations.military || []),
    ];
    if (cards.length > 0) {
      lines.push(`Tín hiệu Tương quan Địa chính trị & Kinh tế: ${cards.slice(0, 6).map((c) => String(c.title || c.summary || '').slice(0, 110)).join(' ; ')}`);
    }
  }
  if (data.predictions && typeof data.predictions === 'object') {
    const preds = [...(data.predictions.finance || []), ...(data.predictions.geopolitical || [])];
    if (preds.length > 0) {
      lines.push(
        `Xác suất Polymarket: ${preds
          .slice(0, 8)
          .map((m) => {
            const yes = m.yesPrice ?? m.probability;
            const pct = typeof yes === 'number' ? ` [${yes <= 1 ? Math.round(yes * 100) : Math.round(yes)}%]` : '';
            return `${String(m.title || '').slice(0, 85)}${pct}`;
          })
          .join(' ; ')}`,
      );
    }
  }

  // 14. Server-side news digest fallback if browser headlines are sparse (< 5)
  let headlinesOut = clientHeadlines;
  if (headlinesOut.length < 5) {
    const digest = data.digestVi?.categories || data.digestEn?.categories || {};
    const fallbackItems = [];
    for (const catObj of Object.values(digest)) {
      const items = Array.isArray(catObj?.items) ? catObj.items : [];
      for (const it of items.slice(0, 3)) {
        if (it?.title) {
          fallbackItems.push({
            title: String(it.title),
            source: String(it.source || 'Digest'),
            pubDate: it.publishedAt ? new Date(it.publishedAt).toISOString() : '',
          });
        }
      }
      if (fallbackItems.length >= 25) break;
    }
    if (fallbackItems.length > headlinesOut.length) headlinesOut = fallbackItems;
  }

  return {
    snapshotText: lines.join('\n'),
    resolvedHeadlines: headlinesOut,
  };
}

export default async function handler(req) {
  const corsHeaders = {
    'Access-Control-Allow-Origin': req.headers.get('origin') || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-WorldMonitor-Key',
  };

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'method_not_allowed' }, 405, corsHeaders);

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

  const clientHeadlines = (Array.isArray(body?.headlines) ? body.headlines : [])
    .filter((h) => h && typeof h.title === 'string' && h.title.trim())
    .slice(0, 30);

  const dashboardSummary = typeof body?.dashboardContext === 'string' ? body.dashboardContext.slice(0, 1200) : '';

  const llmUrl = process.env.LLM_API_URL || 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
  const llmKey = process.env.LLM_API_KEY || process.env.GEMINI_API_KEY || '';
  const llmModel = process.env.LLM_MODEL || 'gemini-3-flash-preview';

  if (!llmKey) {
    return jsonResponse({ error: 'llm_not_configured' }, 503, corsHeaders);
  }

  const { snapshotText, resolvedHeadlines } = await buildLiveSystemContext(clientHeadlines);

  const headlinesText = resolvedHeadlines
    .slice(0, 30)
    .map((h, i) => `${i + 1}. [${h.source || 'News'}${h.pubDate ? ` · ${String(h.pubDate).slice(0, 16)}` : ''}] ${String(h.title).trim().slice(0, 200)}`)
    .join('\n');

  const systemPrompt = [
    'Bạn là **Trợ lý AI** — một AI Agent chuyên sâu về Tài chính toàn cầu, Forex, Vàng (XAUUSD), Dầu (WTI/Brent), Crypto, Vĩ mô (Fed/ECB/BoJ/FRED/COT) và Địa chính trị, được tích hợp trực tiếp vào hệ thống `app.zupirus.com`.',
    `Thời điểm hệ thống hiện tại (UTC): ${new Date().toISOString()}`,
    '',
    '=== DỮ LIỆU LIVE TỪ KHO REDIS CỦA HỆ THỐNG ===',
    snapshotText || '(Chưa có snapshot Redis)',
    '',
    dashboardSummary ? `=== TRẠNG THÁI GIAO DIỆN HIỆN TẠI ===\n${dashboardSummary}\n` : '',
    '=== TIN TỨC KINH TẾ & ĐỊA CHÍNH TRỊ MỚI NHẤT ===',
    headlinesText || '(Chưa có tin tức đính kèm)',
    '',
    '=== NGUYÊN TẮC TRẢ LỜI & ĐIỀU KHIỂN GIAO DIỆN ===',
    '1. Trả lời bằng **tiếng Việt** sắc bén, súc tích, thực chiến. Dùng **bảng Markdown (`| Cột | Cột |`)** khi so sánh nhiều mã/chỉ số hoặc trình bày Scorecard.',
    '2. Khi phân tích mã giao dịch (XAUUSD, DXY, EURUSD, USDJPY, GBPUSD, USOIL/WTI, BTCUSD), luôn nêu rõ:',
    '   - **Xu hướng tác động tổng hợp:** `TĂNG (BULLISH)` / `GIẢM (BEARISH)` / `GIẰNG CO 2 CHIỀU` / `TRUNG LẬP` + mức độ tác động.',
    '   - **Số liệu thực tế từ hệ thống:** trích dẫn đúng giá, `%` thay đổi, lợi suất `US10Y/2Y`, `DXY`, vị thế quỹ `COT`, dòng vốn `ETF`, trạng thái eo biển `Hormuz` và các tiêu đề tin tức cụ thể.',
    '   - Tuyệt đối KHÔNG bịa số liệu không có trong dữ liệu trên.',
    '3. **ĐIỀU KHIỂN GIAO DIỆN TỰ ĐỘNG (UI ACTIONS):** Nếu câu hỏi liên quan đến một quốc gia, eo biển, lớp bản đồ hoặc bảng công cụ chuyên sâu (hoặc người dùng yêu cầu mở/xem/zoom), hãy đính kèm **ở dòng cuối cùng** của câu trả lời thẻ ẩn theo đúng cú pháp JSON 1 dòng sau (tối đa 3 hành động):',
    '   `<!--ZUPIRUS_ACTIONS:[{"type":"open_quick_panel","panelId":"gold-intelligence","label":"Mở Thông tin Vàng"},{"type":"fly_to_country","code":"IR","label":"Zoom tới Iran"}]-->`',
    '   Các action hợp lệ:',
    '   - `{"type":"open_quick_panel","panelId":"<id>","label":"..."}` với `<id>` thuộc: `gold-intelligence`, `economic-calendar`, `yield-curve`, `cot-positioning`, `supply-chain`, `hormuz-tracker`, `macro-signals`, `fx`, `cii`, `polymarket`, `fear-greed`, `energy-complex`.',
    '   - `{"type":"fly_to_country","code":"<ISO2>","label":"..."}` (ví dụ `US`, `JP`, `CN`, `IR`, `IL`, `UA`, `RU`, `DE`, `GB`, `SA`).',
    '   - `{"type":"open_country_brief","code":"<ISO2>","label":"..."}` để mở hồ sơ phân tích sâu quốc gia.',
    '   - `{"type":"fly_to_chokepoint","id":"hormuz_strait","label":"Zoom Eo biển Hormuz"}` (id: `hormuz_strait`, `bab_el_mandeb`, `suez`, `malacca_strait`, `panama`).',
    '   - `{"type":"toggle_layer","layer":"<layer>","enabled":true,"label":"..."}` (`pipelines`, `waterways`, `conflicts`, `hotspots`, `military`, `tradeRoutes`, `centralBanks`, `ciiChoropleth`).',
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
          temperature: 0.25,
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
    const rawReply = String(llmJson?.choices?.[0]?.message?.content || '').trim();
    const { cleanReply, actions } = parseTrailingActions(rawReply);

    return jsonResponse({
      reply: cleanReply || 'Không nhận được phản hồi từ AI.',
      actions,
      model: usedModel,
      contextHeadlines: resolvedHeadlines.length,
      hasLiveSnapshot: snapshotText.length > 0,
      timestamp: new Date().toISOString(),
    }, 200, corsHeaders);
  } catch (err) {
    return jsonResponse({ error: 'parse_failed', detail: err instanceof Error ? err.message : String(err) }, 502, corsHeaders);
  }
}
