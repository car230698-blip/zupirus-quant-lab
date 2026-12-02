import { Panel } from './Panel';
import { escapeHtml, sanitizeUrl } from '@/utils/sanitize';
import { setTrustedHtml, trustedHtml } from '@/utils/dom-utils';
import { toApiUrl } from '@/services/runtime';
import { createTimeoutSignal } from '@/services/timeout-signal';
import type { NewsItem } from '@/types';

type SymbolCode = 'XAUUSD' | 'DXY' | 'EURUSD' | 'USDJPY' | 'GBPUSD' | 'AUDUSD' | 'USDCAD' | 'USOIL' | 'BTCUSD';
type BiasType = 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'MIXED';
type ImpactType = 'HIGH' | 'MEDIUM' | 'LOW';

interface ImpactItem {
  index: number;
  title: string;
  source: string;
  link: string;
  pubDate: string;
  direction: BiasType;
  impact: ImpactType;
  horizon: 'SHORT' | 'MEDIUM';
  mechanism: string;
}

interface ForexImpactResponse {
  symbol: SymbolCode;
  overallBias: BiasType;
  impactLevel: ImpactType;
  confidence: number;
  summary: string;
  bullishDrivers: string[];
  bearishDrivers: string[];
  items: ImpactItem[];
  analyzedCount: number;
  cached: boolean;
  updatedAt: string;
}

const SYMBOLS: Array<{ code: SymbolCode; label: string }> = [
  { code: 'XAUUSD', label: 'XAUUSD' },
  { code: 'DXY', label: 'DXY' },
  { code: 'EURUSD', label: 'EURUSD' },
  { code: 'USDJPY', label: 'USDJPY' },
  { code: 'GBPUSD', label: 'GBPUSD' },
  { code: 'AUDUSD', label: 'AUDUSD' },
  { code: 'USDCAD', label: 'USDCAD' },
  { code: 'USOIL', label: 'USOIL' },
  { code: 'BTCUSD', label: 'BTCUSD' },
];

const SYMBOL_KEYWORDS: Record<SymbolCode, string[]> = {
  XAUUSD: [
    'gold', 'xau', 'bullion', 'precious metal', 'silver',
    'fed', 'fomc', 'powell', 'federal reserve', 'interest rate', 'rate cut', 'rate hike',
    'cpi', 'pce', 'inflation', 'payroll', 'nfp', 'jobs report', 'unemployment',
    'treasury', 'yield', 'bond', 'dollar', 'dxy', 'tariff', 'recession',
    'war', 'iran', 'israel', 'hormuz', 'ukraine', 'russia', 'sanction', 'conflict', 'missile', 'safe haven', 'central bank', 'pboc',
  ],
  DXY: [
    'dollar', 'dxy', 'usd', 'greenback', 'fed', 'fomc', 'powell', 'federal reserve',
    'cpi', 'pce', 'inflation', 'payroll', 'nfp', 'gdp', 'treasury', 'yield', 'tariff', 'trade war', 'us economy', 'deficit',
  ],
  EURUSD: [
    'euro', 'eur', 'ecb', 'lagarde', 'eurozone', 'european central bank', 'germany', 'france', 'eu ',
    'fed', 'fomc', 'powell', 'dollar', 'cpi', 'inflation', 'pmi', 'rate cut', 'tariff', 'gas price', 'ukraine',
  ],
  USDJPY: [
    'yen', 'jpy', 'boj', 'bank of japan', 'ueda', 'japan', 'tokyo', 'intervention', 'carry trade',
    'fed', 'fomc', 'treasury', 'yield', 'dollar', 'us 10-year', 'inflation', 'rate hike',
  ],
  GBPUSD: [
    'pound', 'gbp', 'sterling', 'boe', 'bank of england', 'bailey', 'uk ', 'britain', 'british', 'gilts',
    'fed', 'fomc', 'dollar', 'inflation', 'cpi', 'gdp', 'rate cut',
  ],
  AUDUSD: [
    'aussie', 'aud', 'rba', 'australia', 'china', 'pboc', 'stimulus', 'iron ore', 'copper', 'commodit',
    'fed', 'dollar', 'tariff', 'trade', 'risk sentiment',
  ],
  USDCAD: [
    'loonie', 'cad', 'boc', 'bank of canada', 'canada', 'canadian', 'oil', 'crude', 'wti', 'brent', 'opec',
    'fed', 'dollar', 'tariff', 'usmca', 'inflation',
  ],
  USOIL: [
    'oil', 'crude', 'wti', 'brent', 'opec', 'hormuz', 'red sea', 'tanker', 'pipeline', 'eia', 'inventory', 'refinery',
    'iran', 'saudi', 'middle east', 'russia', 'sanction', 'energy', 'gasoline', 'china demand',
  ],
  BTCUSD: [
    'bitcoin', 'btc', 'crypto', 'etf', 'sec ', 'stablecoin', 'coinbase', 'binance', 'blackrock', 'microstrategy',
    'fed', 'liquidity', 'rate cut', 'dollar', 'treasury', 'tariff', 'risk-on',
  ],
};

function relativeTimeVi(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return 'vừa xong';
  if (diffMin < 60) return `${diffMin}p trước`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs}g trước`;
  return `${Math.floor(hrs / 24)}n trước`;
}

function biasBadge(bias: BiasType): { text: string; bg: string; color: string } {
  switch (bias) {
    case 'BULLISH':
      return { text: '▲ TĂNG (BULLISH)', bg: 'rgba(16, 185, 129, 0.14)', color: '#10b981' };
    case 'BEARISH':
      return { text: '▼ GIẢM (BEARISH)', bg: 'rgba(239, 68, 68, 0.14)', color: '#ef4444' };
    case 'MIXED':
      return { text: '◆ GIẰNG CO 2 CHIỀU', bg: 'rgba(245, 158, 11, 0.16)', color: '#f59e0b' };
    default:
      return { text: '• TRUNG LẬP', bg: 'rgba(148, 163, 184, 0.16)', color: 'var(--text-dim)' };
  }
}

function impactTag(impact: ImpactType): { text: string; color: string } {
  switch (impact) {
    case 'HIGH':
      return { text: 'Tác động CAO', color: '#ef4444' };
    case 'MEDIUM':
      return { text: 'Tác động TB', color: '#f59e0b' };
    default:
      return { text: 'Tác động THẤP', color: 'var(--text-dim)' };
  }
}

export class ForexAiImpactPanel extends Panel {
  private readonly getNews: () => NewsItem[];
  private activeSymbol: SymbolCode = 'XAUUSD';
  private cache = new Map<SymbolCode, { data: ForexImpactResponse; fetchedAt: number }>();
  private loading = false;
  private errorMsg: string | null = null;
  private requestSeq = 0;
  private waitTimer: ReturnType<typeof setTimeout> | null = null;
  private waitAttempts = 0;

  constructor(getNews: () => NewsItem[]) {
    super({
      id: 'forex-ai-impact',
      title: 'AI Tác động Forex & Vàng',
      infoTooltip: 'Gemini AI lọc toàn bộ tin kinh tế, ngân hàng trung ương và địa chính trị để đánh giá chiều tác động lên từng mã Forex/Vàng/Dầu.',
      trackActivity: true,
    });
    this.getNews = getNews;

    this.content.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const symBtn = target?.closest<HTMLButtonElement>('[data-fx-symbol]');
      if (symBtn) {
        const code = symBtn.dataset.fxSymbol as SymbolCode | undefined;
        if (code && code !== this.activeSymbol) {
          this.activeSymbol = code;
          this.errorMsg = null;
          void this.analyze(false);
        }
        return;
      }
      if (target?.closest('[data-fx-refresh]')) {
        void this.analyze(true);
      }
    });

    this.render();
    this.scheduleInitialAnalyze();
  }

  private scheduleInitialAnalyze(): void {
    if (this.waitTimer) {
      clearTimeout(this.waitTimer);
      this.waitTimer = null;
    }
    const items = this.getNews();
    if (items.length > 0 || this.waitAttempts >= 8) {
      void this.analyze(false);
      return;
    }
    this.waitAttempts += 1;
    this.waitTimer = setTimeout(() => this.scheduleInitialAnalyze(), 2000);
  }

  public onNewsUpdated(): void {
    if (!this.cache.has(this.activeSymbol) && !this.loading && this.getNews().length > 0) {
      void this.analyze(false);
    }
  }

  private pickRelevantHeadlines(symbol: SymbolCode): Array<{
    title: string;
    source: string;
    link: string;
    pubDate: string;
    category: string;
  }> {
    const all = this.getNews();
    if (!all || all.length === 0) return [];

    const kws = SYMBOL_KEYWORDS[symbol] || SYMBOL_KEYWORDS.XAUUSD;
    const seen = new Set<string>();
    const scored: Array<{ score: number; ts: number; item: NewsItem }> = [];

    for (const item of all) {
      const title = (item.title || '').trim();
      if (!title) continue;
      const key = title.toLowerCase().slice(0, 90);
      if (seen.has(key)) continue;
      seen.add(key);

      const haystack = `${title} ${item.source || ''} ${(item as { category?: string }).category || ''}`.toLowerCase();
      let score = 0;
      for (let i = 0; i < kws.length; i++) {
        if (haystack.includes(kws[i]!)) {
          score += i < 5 ? 4 : 2;
        }
      }
      if (item.isAlert) score += 2;
      const ts = item.pubDate instanceof Date
        ? item.pubDate.getTime()
        : (typeof item.pubDate === 'string' ? Date.parse(item.pubDate) : 0);

      if (score > 0) {
        scored.push({ score, ts: Number.isFinite(ts) ? ts : 0, item });
      }
    }

    scored.sort((a, b) => b.score - a.score || b.ts - a.ts);

    // Fallback to latest macro/market headlines if strict keyword match returned too few
    const picked = scored.slice(0, 20).map((s) => s.item);
    if (picked.length < 8) {
      for (const item of all) {
        if (picked.length >= 16) break;
        if (!picked.includes(item) && item.title) picked.push(item);
      }
    }

    return picked.map((n) => ({
      title: n.title,
      source: n.source || 'News',
      link: n.link || '',
      pubDate: n.pubDate instanceof Date ? n.pubDate.toISOString() : String(n.pubDate || ''),
      category: String((n as { category?: string }).category || ''),
    }));
  }

  private async analyze(force: boolean): Promise<void> {
    const symbol = this.activeSymbol;
    const cached = this.cache.get(symbol);
    if (!force && cached && Date.now() - cached.fetchedAt < 5 * 60_000) {
      this.loading = false;
      this.errorMsg = null;
      this.render();
      return;
    }

    const headlines = this.pickRelevantHeadlines(symbol);
    if (headlines.length === 0) {
      this.loading = false;
      this.errorMsg = null;
      this.render();
      return;
    }

    const seq = ++this.requestSeq;
    this.loading = true;
    this.errorMsg = null;
    this.render();

    try {
      const res = await fetch(toApiUrl('/api/forex-ai-impact'), {
        method: 'POST',
        signal: createTimeoutSignal(28_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, lang: 'vi', force, headlines }),
      });
      if (seq !== this.requestSeq) return;
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as ForexImpactResponse;
      this.cache.set(symbol, { data, fetchedAt: Date.now() });
      this.loading = false;
      this.errorMsg = null;
      this.render();
    } catch (err) {
      if (seq !== this.requestSeq) return;
      this.loading = false;
      this.errorMsg = err instanceof Error ? err.message : 'Không thể phân tích AI lúc này.';
      this.render();
    }
  }

  private render(): void {
    const cached = this.cache.get(this.activeSymbol)?.data;

    const pillsHtml = SYMBOLS.map((s) => {
      const active = s.code === this.activeSymbol;
      return `<button type="button" data-fx-symbol="${s.code}" style="padding:3px 8px;border-radius:4px;font-size:11px;font-weight:600;cursor:pointer;border:1px solid ${active ? '#10b981' : 'var(--border)'};background:${active ? 'rgba(16,185,129,0.16)' : 'transparent'};color:${active ? '#10b981' : 'var(--text-dim)'};">${s.label}</button>`;
    }).join('');

    let bodyHtml = '';
    if (this.loading) {
      bodyHtml = `
        <div style="padding:24px 12px;text-align:center;color:var(--text-dim);font-size:12px;">
          <div style="margin-bottom:6px;font-weight:600;color:var(--text);">Gemini AI đang phân tích tin tức tác động lên ${this.activeSymbol}...</div>
          <div>Đang quét tin vĩ mô, ngân hàng trung ương &amp; địa chính trị</div>
        </div>
      `;
    } else if (this.errorMsg) {
      bodyHtml = `
        <div style="padding:16px 12px;border:1px solid rgba(239,68,68,0.35);border-radius:6px;background:rgba(239,68,68,0.08);font-size:12px;color:#ef4444;">
          Lỗi phân tích AI (${escapeHtml(this.errorMsg)}). Nhấn <strong>Phân tích lại</strong> để thử lại.
        </div>
      `;
    } else if (!cached) {
      bodyHtml = `
        <div style="padding:20px 12px;text-align:center;color:var(--text-dim);font-size:12px;">
          Đang chờ nạp luồng tin tức thị trường cho ${this.activeSymbol}...
        </div>
      `;
    } else {
      const badge = biasBadge(cached.overallBias);
      const imp = impactTag(cached.impactLevel);

      const driversHtml = (cached.bullishDrivers.length > 0 || cached.bearishDrivers.length > 0)
        ? `
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px;margin-top:8px;">
            ${cached.bullishDrivers.length > 0 ? `
              <div style="padding:7px 9px;border-radius:5px;border:1px solid rgba(16,185,129,0.25);background:rgba(16,185,129,0.06);">
                <div style="font-size:10px;font-weight:700;color:#10b981;margin-bottom:4px;">▲ ĐỘNG LỰC TĂNG</div>
                ${cached.bullishDrivers.map((d) => `<div style="font-size:11px;line-height:1.4;color:var(--text);margin-bottom:2px;">• ${escapeHtml(d)}</div>`).join('')}
              </div>
            ` : ''}
            ${cached.bearishDrivers.length > 0 ? `
              <div style="padding:7px 9px;border-radius:5px;border:1px solid rgba(239,68,68,0.25);background:rgba(239,68,68,0.06);">
                <div style="font-size:10px;font-weight:700;color:#ef4444;margin-bottom:4px;">▼ ÁP LỰC GIẢM</div>
                ${cached.bearishDrivers.map((d) => `<div style="font-size:11px;line-height:1.4;color:var(--text);margin-bottom:2px;">• ${escapeHtml(d)}</div>`).join('')}
              </div>
            ` : ''}
          </div>
        `
        : '';

      const itemsHtml = cached.items.length === 0
        ? `<div style="padding:12px;text-align:center;font-size:11px;color:var(--text-dim);">Không có tin tức nào tác động trực tiếp đến ${this.activeSymbol} trong đợt quét này.</div>`
        : cached.items.map((it) => {
            const ib = biasBadge(it.direction);
            const ii = impactTag(it.impact);
            const safeLink = sanitizeUrl(it.link);
            const titleNode = safeLink
              ? `<a href="${escapeHtml(safeLink)}" target="_blank" rel="noopener noreferrer" style="color:var(--text);text-decoration:none;font-weight:600;line-height:1.35;">${escapeHtml(it.title)}</a>`
              : `<span style="color:var(--text);font-weight:600;line-height:1.35;">${escapeHtml(it.title)}</span>`;
            const timeStr = relativeTimeVi(it.pubDate);
            return `
              <div style="padding:8px 0;border-bottom:1px solid var(--border);">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;flex-wrap:wrap;">
                  <span style="padding:2px 6px;border-radius:3px;font-size:10px;font-weight:700;background:${ib.bg};color:${ib.color};">${ib.text}</span>
                  <span style="font-size:10px;color:${ii.color};font-weight:600;">${ii.text} · ${it.horizon === 'MEDIUM' ? 'Trung hạn' : 'Ngắn hạn'}</span>
                </div>
                <div style="font-size:12px;margin-bottom:4px;">${titleNode}</div>
                ${it.mechanism ? `<div style="font-size:11px;line-height:1.4;color:var(--text-dim);margin-bottom:3px;">→ ${escapeHtml(it.mechanism)}</div>` : ''}
                <div style="font-size:10px;color:var(--text-dim);">${escapeHtml(it.source)}${timeStr ? ` · ${escapeHtml(timeStr)}` : ''}</div>
              </div>
            `;
          }).join('');

      bodyHtml = `
        <div style="padding:10px;border-radius:6px;border:1px solid var(--border);background:var(--surface, rgba(128,128,128,0.05));margin-bottom:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span style="font-size:13px;font-weight:700;color:var(--text);">${cached.symbol}</span>
              <span style="padding:2px 8px;border-radius:4px;font-size:11px;font-weight:700;background:${badge.bg};color:${badge.color};">${badge.text}</span>
              <span style="font-size:11px;font-weight:600;color:${imp.color};">${imp.text}</span>
            </div>
            <span style="font-size:10px;color:var(--text-dim);">Tin cậy ${cached.confidence}% · Quét ${cached.analyzedCount} tin${cached.cached ? ' · Cache' : ''}</span>
          </div>
          <div style="font-size:12px;line-height:1.5;color:var(--text);">${escapeHtml(cached.summary)}</div>
          ${driversHtml}
        </div>
        <div>
          <div style="font-size:10px;font-weight:700;letter-spacing:0.04em;color:var(--text-dim);text-transform:uppercase;margin-bottom:4px;">
            Tin tức đang tác động lên ${cached.symbol} (${cached.items.length})
          </div>
          ${itemsHtml}
        </div>
      `;
    }

    setTrustedHtml(
      this.content,
      trustedHtml(
        `
        <div style="padding:8px 10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
            <div style="display:flex;gap:4px;flex-wrap:wrap;">${pillsHtml}</div>
            <button type="button" data-fx-refresh="1" style="padding:3px 8px;border-radius:4px;font-size:11px;font-weight:600;cursor:pointer;border:1px solid var(--border);background:transparent;color:var(--text-dim);">↻ Phân tích lại</button>
          </div>
          ${bodyHtml}
        </div>
        `,
        'ForexAiImpactPanel escaped render',
      ),
    );
  }

  public override destroy(): void {
    if (this.waitTimer) {
      clearTimeout(this.waitTimer);
      this.waitTimer = null;
    }
    super.destroy();
  }
}
