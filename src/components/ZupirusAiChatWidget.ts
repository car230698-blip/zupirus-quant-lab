import { escapeHtml } from '@/utils/sanitize';
import { setTrustedHtml, trustedHtml } from '@/utils/dom-utils';
import { toApiUrl } from '@/services/runtime';
import { createTimeoutSignal } from '@/services/timeout-signal';
import type { NewsItem } from '@/types';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  meta?: string;
}

export interface ZupirusAiChatOptions {
  getNews: () => NewsItem[];
  getDashboardSummary: () => string;
}

const STARTER_PROMPTS = [
  'Toàn bộ tin tức hôm nay ảnh hưởng đến XAUUSD theo chiều nào?',
  'Tóm tắt rủi ro địa chính trị & tác động lên Forex, Dầu hôm nay',
  'Phân tích EURUSD, USDJPY và DXY theo dữ liệu vĩ mô hiện tại',
  'Tình hình Bitcoin & Crypto trên hệ thống lúc này ra sao?',
];

const TOPIC_EXPANSIONS: Array<{ match: RegExp; kws: string[] }> = [
  { match: /xau|vàng|gold|kim loại/i, kws: ['gold', 'xau', 'bullion', 'fed', 'fomc', 'powell', 'yield', 'treasury', 'cpi', 'pce', 'inflation', 'dollar', 'dxy', 'iran', 'hormuz', 'israel', 'ukraine', 'central bank', 'safe haven'] },
  { match: /eur|euro|ecb/i, kws: ['euro', 'eur', 'ecb', 'lagarde', 'eurozone', 'germany', 'france', 'fed', 'dollar', 'cpi', 'pmi'] },
  { match: /jpy|yen|nhật|boj/i, kws: ['yen', 'jpy', 'boj', 'japan', 'ueda', 'tokyo', 'intervention', 'yield', 'fed', 'dollar'] },
  { match: /gbp|bảng|anh|boe/i, kws: ['pound', 'gbp', 'boe', 'uk ', 'britain', 'sterling', 'fed', 'inflation'] },
  { match: /dxy|usd|đô la|fed|lãi suất/i, kws: ['dollar', 'dxy', 'usd', 'fed', 'fomc', 'powell', 'cpi', 'pce', 'nfp', 'payroll', 'treasury', 'yield', 'tariff'] },
  { match: /dầu|oil|wti|brent|hormuz|năng lượng/i, kws: ['oil', 'crude', 'wti', 'brent', 'opec', 'hormuz', 'red sea', 'iran', 'pipeline', 'eia', 'energy', 'tanker'] },
  { match: /btc|bitcoin|crypto|eth|coin/i, kws: ['bitcoin', 'btc', 'crypto', 'ethereum', 'eth', 'etf', 'stablecoin', 'sec', 'binance', 'coinbase', 'fed', 'liquidity'] },
  { match: /địa chính trị|chiến tranh|quân sự|xung đột|iran|nga|trung đông/i, kws: ['war', 'conflict', 'iran', 'israel', 'hormuz', 'ukraine', 'russia', 'china', 'taiwan', 'military', 'missile', 'sanction', 'nato', 'red sea'] },
];

function formatMarkdownSafe(raw: string): string {
  const escaped = escapeHtml(raw);
  const lines = escaped.split('\n');
  const htmlLines = lines.map((line) => {
    let out = line
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code style="padding:1px 4px;border-radius:3px;background:rgba(128,128,128,0.16);font-family:monospace;font-size:11px;">$1</code>');
    if (/^\s*[-*•]\s+/.test(out)) {
      out = `<div style="padding-left:12px;text-indent:-8px;margin:2px 0;">• ${out.replace(/^\s*[-*•]\s+/, '')}</div>`;
    } else if (/^\s*#{1,3}\s+/.test(out)) {
      out = `<div style="font-weight:700;margin:6px 0 3px;color:var(--text);">${out.replace(/^\s*#{1,3}\s+/, '')}</div>`;
    } else if (out.trim() === '') {
      out = '<div style="height:6px;"></div>';
    } else {
      out = `<div style="margin:2px 0;">${out}</div>`;
    }
    return out;
  });
  return htmlLines.join('');
}

export class ZupirusAiChatWidget {
  private readonly opts: ZupirusAiChatOptions;
  private readonly root: HTMLDivElement;
  private isOpen = false;
  private loading = false;
  private mapOnly = true;
  private messages: ChatMessage[] = [];
  private draft = '';

  constructor(opts: ZupirusAiChatOptions) {
    this.opts = opts;
    this.root = document.createElement('div');
    this.root.id = 'zupirusAiChatRoot';
    this.root.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:9990;font-family:inherit;';

    try {
      this.mapOnly = localStorage.getItem('wm_show_panels') !== '1';
    } catch {
      this.mapOnly = true;
    }
    this.applyMapOnlyMode();

    this.root.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-zchat-mapmode]')) {
        this.mapOnly = !this.mapOnly;
        try {
          localStorage.setItem('wm_show_panels', this.mapOnly ? '0' : '1');
        } catch {
          // ignore storage errors
        }
        this.applyMapOnlyMode();
        this.render();
        return;
      }
      if (target?.closest('[data-zchat-toggle]')) {
        this.isOpen = !this.isOpen;
        this.render();
        if (this.isOpen) {
          this.focusInput();
        }
        return;
      }
      if (target?.closest('[data-zchat-close]')) {
        this.isOpen = false;
        this.render();
        return;
      }
      if (target?.closest('[data-zchat-clear]')) {
        this.messages = [];
        this.render();
        return;
      }
      const starter = target?.closest<HTMLButtonElement>('[data-zchat-starter]');
      if (starter) {
        const prompt = starter.dataset.zchatStarter || '';
        if (prompt && !this.loading) {
          void this.sendMessage(prompt);
        }
        return;
      }
      if (target?.closest('[data-zchat-send]')) {
        this.submitCurrentInput();
      }
    });

    this.root.addEventListener('input', (e) => {
      const el = e.target as HTMLTextAreaElement | null;
      if (el?.matches('[data-zchat-input]')) {
        this.draft = el.value;
      }
    });

    this.root.addEventListener('keydown', (e) => {
      const el = e.target as HTMLTextAreaElement | null;
      if (el?.matches('[data-zchat-input]') && e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.submitCurrentInput();
      }
    });

    document.body.appendChild(this.root);
    this.render();
  }

  private applyMapOnlyMode(): void {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('wm-map-only', this.mapOnly);
    const triggerResize = () => window.dispatchEvent(new Event('resize'));
    requestAnimationFrame(triggerResize);
    setTimeout(triggerResize, 180);
    setTimeout(triggerResize, 650);
  }

  private focusInput(): void {
    requestAnimationFrame(() => {
      this.root.querySelector<HTMLTextAreaElement>('[data-zchat-input]')?.focus();
    });
  }

  private scrollToBottom(): void {
    requestAnimationFrame(() => {
      const list = this.root.querySelector<HTMLElement>('[data-zchat-messages]');
      if (list) list.scrollTop = list.scrollHeight;
    });
  }

  private submitCurrentInput(): void {
    const text = this.draft.trim();
    if (!text || this.loading) return;
    this.draft = '';
    void this.sendMessage(text);
  }

  private selectRelevantHeadlines(question: string): Array<{ title: string; source: string; pubDate: string }> {
    const all = this.opts.getNews();
    if (!all || all.length === 0) return [];

    const kws = new Set<string>();
    for (const exp of TOPIC_EXPANSIONS) {
      if (exp.match.test(question)) {
        for (const k of exp.kws) kws.add(k);
      }
    }
    // Also add significant words from the question itself
    for (const w of question.toLowerCase().split(/[\s,.;:!?/()]+/)) {
      if (w.length >= 3) kws.add(w);
    }

    const kwArr = [...kws];
    const seen = new Set<string>();
    const scored: Array<{ score: number; ts: number; item: NewsItem }> = [];

    for (const item of all) {
      const title = (item.title || '').trim();
      if (!title) continue;
      const key = title.toLowerCase().slice(0, 85);
      if (seen.has(key)) continue;
      seen.add(key);

      const hay = `${title} ${item.source || ''}`.toLowerCase();
      let score = item.isAlert ? 3 : 0;
      for (const kw of kwArr) {
        if (hay.includes(kw)) score += 3;
      }
      const ts = item.pubDate instanceof Date
        ? item.pubDate.getTime()
        : (typeof item.pubDate === 'string' ? Date.parse(item.pubDate) : 0);
      scored.push({ score, ts: Number.isFinite(ts) ? ts : 0, item });
    }

    scored.sort((a, b) => b.score - a.score || b.ts - a.ts);
    return scored.slice(0, 30).map(({ item }) => ({
      title: item.title,
      source: item.source || 'News',
      pubDate: item.pubDate instanceof Date ? item.pubDate.toISOString() : String(item.pubDate || ''),
    }));
  }

  private async sendMessage(userText: string): Promise<void> {
    this.messages.push({ role: 'user', content: userText });
    this.loading = true;
    this.render();
    this.scrollToBottom();

    const headlines = this.selectRelevantHeadlines(userText);
    const dashboardContext = this.opts.getDashboardSummary();

    try {
      const res = await fetch(toApiUrl('/api/zupirus-ai-chat'), {
        method: 'POST',
        signal: createTimeoutSignal(30_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: this.messages.slice(-10).map((m) => ({ role: m.role, content: m.content })),
          headlines,
          dashboardContext,
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      const metaParts = [];
      if (data.contextHeadlines) metaParts.push(`${data.contextHeadlines} tin live`);
      if (data.hasLiveSnapshot) metaParts.push('Dữ liệu thị trường & Redis live');
      this.messages.push({
        role: 'assistant',
        content: String(data.reply || 'Không có phản hồi.'),
        meta: metaParts.join(' · '),
      });
    } catch (err) {
      this.messages.push({
        role: 'assistant',
        content: `Không thể kết nối AI lúc này (${err instanceof Error ? err.message : 'Lỗi mạng'}). Vui lòng thử gửi lại.`,
      });
    } finally {
      this.loading = false;
      this.render();
      this.scrollToBottom();
      this.focusInput();
    }
  }

  private render(): void {
    const newsCount = this.opts.getNews().length;

    if (!this.isOpen) {
      setTrustedHtml(
        this.root,
        trustedHtml(
          `<div style="display:inline-flex;align-items:center;gap:8px;">
            <button type="button" data-zchat-mapmode="1" title="${this.mapOnly ? 'Hiện các bảng dữ liệu bên phải' : 'Thu gọn thành bản đồ toàn màn hình'}" style="display:inline-flex;align-items:center;gap:6px;padding:9px 13px;border-radius:999px;border:1px solid var(--border);background:var(--bg, #11161f);color:var(--text);font-size:12px;font-weight:600;box-shadow:0 6px 18px rgba(0,0,0,0.22);cursor:pointer;">
              <span>${this.mapOnly ? '◫ Hiện bảng' : '🗺 Bản đồ full'}</span>
            </button>
            <button type="button" data-zchat-toggle="1" style="display:inline-flex;align-items:center;gap:8px;padding:10px 16px;border-radius:999px;border:1px solid rgba(16,185,129,0.55);background:linear-gradient(135deg,#065f46,#047857);color:#ffffff;font-size:13px;font-weight:700;box-shadow:0 8px 24px rgba(0,0,0,0.32);cursor:pointer;">
              <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#34d399;"></span>
              <span>✦ Trợ lý AI Zupirus</span>
            </button>
          </div>`,
          'ZupirusAiChatWidget toggle dock',
        ),
      );
      return;
    }

    const msgHtml = this.messages.length === 0
      ? `
        <div style="padding:12px 4px;">
          <div style="font-size:12px;color:var(--text);font-weight:600;margin-bottom:6px;">
            Xin chào! Tôi là AI Agent kết nối trực tiếp với toàn bộ dữ liệu live trên <code>app.zupirus.com</code>.
          </div>
          <div style="font-size:11px;color:var(--text-dim);line-height:1.45;margin-bottom:12px;">
            Hiện đang theo dõi <strong>${newsCount}</strong> tin tức thị trường/địa chính trị cùng dữ liệu giá Vàng, Dầu, Chứng khoán, Crypto, Vĩ mô &amp; chỉ số Bất ổn Quốc gia. Hãy hỏi tôi bất kỳ mã Forex/Vàng nào:
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${STARTER_PROMPTS.map((q) => `
              <button type="button" data-zchat-starter="${escapeHtml(q)}" style="text-align:left;padding:8px 10px;border-radius:7px;border:1px solid var(--border);background:var(--surface, rgba(128,128,128,0.06));color:var(--text);font-size:11.5px;line-height:1.35;cursor:pointer;">
                ↗ ${escapeHtml(q)}
              </button>
            `).join('')}
          </div>
        </div>
      `
      : this.messages.map((m) => {
          const isUser = m.role === 'user';
          return `
            <div style="display:flex;flex-direction:column;align-items:${isUser ? 'flex-end' : 'flex-start'};margin-bottom:10px;">
              <div style="max-width:90%;padding:9px 12px;border-radius:${isUser ? '12px 12px 3px 12px' : '12px 12px 12px 3px'};font-size:12px;line-height:1.5;background:${isUser ? '#047857' : 'var(--surface, rgba(128,128,128,0.09))'};color:${isUser ? '#ffffff' : 'var(--text)'};border:${isUser ? 'none' : '1px solid var(--border)'};word-break:break-word;">
                ${isUser ? escapeHtml(m.content).replace(/\n/g, '<br>') : formatMarkdownSafe(m.content)}
              </div>
              ${m.meta ? `<div style="font-size:10px;color:var(--text-dim);margin-top:3px;padding:0 4px;">${escapeHtml(m.meta)}</div>` : ''}
            </div>
          `;
        }).join('');

    const loadingHtml = this.loading
      ? `<div style="font-size:11.5px;color:var(--text-dim);padding:6px 4px;">✦ AI đang đọc dữ liệu live hệ thống &amp; phân tích...</div>`
      : '';

    setTrustedHtml(
      this.root,
      trustedHtml(
        `
        <div style="width:min(430px, calc(100vw - 24px));height:min(580px, calc(100vh - 80px));display:flex;flex-direction:column;border-radius:12px;border:1px solid var(--border);background:var(--bg, #11161f);color:var(--text);box-shadow:0 16px 48px rgba(0,0,0,0.42);overflow:hidden;">
          <div style="display:flex;align-items:center;justify-content:space-between;padding:11px 14px;border-bottom:1px solid var(--border);background:var(--surface, rgba(128,128,128,0.06));">
            <div>
              <div style="font-size:13px;font-weight:700;color:var(--text);display:flex;align-items:center;gap:6px;">
                <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#10b981;"></span>
                Trợ lý AI Zupirus
              </div>
              <div style="font-size:10px;color:var(--text-dim);">Kết nối live: ${newsCount} tin tức · Thị trường · Vĩ mô · Địa chính trị</div>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              ${this.messages.length > 0 ? `<button type="button" data-zchat-clear="1" title="Xóa hội thoại" style="padding:3px 7px;border-radius:4px;border:1px solid var(--border);background:transparent;color:var(--text-dim);font-size:11px;cursor:pointer;">Xóa</button>` : ''}
              <button type="button" data-zchat-close="1" title="Thu gọn" style="padding:3px 8px;border-radius:4px;border:1px solid var(--border);background:transparent;color:var(--text);font-size:13px;font-weight:700;cursor:pointer;">✕</button>
            </div>
          </div>

          <div data-zchat-messages="1" style="flex:1;overflow-y:auto;padding:12px 14px;">
            ${msgHtml}
            ${loadingHtml}
          </div>

          <div style="padding:10px 12px;border-top:1px solid var(--border);background:var(--surface, rgba(128,128,128,0.04));display:flex;gap:8px;align-items:flex-end;">
            <textarea data-zchat-input="1" rows="2" placeholder="Hỏi AI về XAUUSD, EURUSD, Fed, dầu, địa chính trị..." style="flex:1;resize:none;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);font-size:12px;font-family:inherit;outline:none;">${escapeHtml(this.draft)}</textarea>
            <button type="button" data-zchat-send="1" ${this.loading ? 'disabled' : ''} style="padding:9px 14px;border-radius:8px;border:none;background:#059669;color:#ffffff;font-size:12px;font-weight:700;cursor:pointer;opacity:${this.loading ? '0.5' : '1'};">Gửi</button>
          </div>
        </div>
        `,
        'ZupirusAiChatWidget drawer',
      ),
    );
  }

  public destroy(): void {
    this.root.remove();
  }
}
