import { escapeHtml } from '@/utils/sanitize';
import { setTrustedHtml, trustedHtml } from '@/utils/dom-utils';
import { toApiUrl } from '@/services/runtime';
import { createTimeoutSignal } from '@/services/timeout-signal';
import type { NewsItem } from '@/types';
import { QUICK_TOOLS } from './QuickPanelDrawer';

export type ZupirusAiAction =
  | { type: 'open_quick_panel'; panelId: string; label?: string }
  | { type: 'fly_to_country'; code: string; name?: string }
  | { type: 'open_country_brief'; code: string; name?: string }
  | { type: 'fly_to_chokepoint'; id: string; label?: string }
  | { type: 'toggle_layer'; layer: string; enabled: boolean; label?: string };

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  meta?: string;
  actions?: ZupirusAiAction[];
}

export interface ZupirusAiChatOptions {
  getNews: () => NewsItem[];
  getDashboardSummary: () => string;
  onExecuteAction?: (action: ZupirusAiAction) => void;
  onOpenToolsMenu?: (anchorEl: HTMLElement) => void;
  onMapModeChanged?: (mapOnly: boolean) => void;
}

const STARTER_PROMPTS = [
  'Chấm điểm XAUUSD lúc này theo dữ liệu Vàng, DXY, US10Y & Địa chính trị',
  'Tóm tắt rủi ro địa chính trị & tác động lên Forex, Dầu WTI hôm nay',
  'Phân tích EURUSD, USDJPY, GBPUSD và đường cong lợi suất Mỹ hiện tại',
  'Kiểm tra trạng thái 7 tín hiệu thanh khoản vĩ mô & Bitcoin lúc này',
];

const QUICK_CHIPS: Array<{ label: string; prompt: string }> = [
  { label: '⚡ XAUUSD', prompt: 'Chấm điểm và phân tích XAUUSD lúc này theo Vàng, DXY, US10Y, COT và Địa chính trị' },
  { label: '💱 FX & US10Y', prompt: 'Phân tích EURUSD, USDJPY, GBPUSD và lợi suất Mỹ US10Y theo dữ liệu live hiện tại' },
  { label: '🛢 Dầu & Hormuz', prompt: 'Đánh giá giá Dầu WTI/Brent, tồn kho năng lượng và rủi ro eo biển Hormuz lúc này' },
  { label: '📅 Lịch tin', prompt: 'Các sự kiện Lịch kinh tế quan trọng sắp công bố và kịch bản cho USD, XAUUSD' },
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

function formatInlineTokens(escapedLine: string): string {
  return escapedLine
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code style="padding:1px 4px;border-radius:3px;background:rgba(128,128,128,0.16);font-family:monospace;font-size:11px;">$1</code>');
}

function colorizeMetricCell(cellHtml: string): string {
  const plain = cellHtml.replace(/<[^>]+>/g, '').trim();
  if (/^[+]\d/.test(plain) || /\b(BULLISH|BUY|TĂNG|MUA|TÍCH CỰC)\b/i.test(plain)) {
    return `<span style="color:#10b981;font-weight:600;">${cellHtml}</span>`;
  }
  if (/^[-]\d/.test(plain) || /\b(BEARISH|SELL|CASH|GIẢM|BÁN|TIÊU CỰC|CRITICAL)\b/i.test(plain)) {
    return `<span style="color:#ef4444;font-weight:600;">${cellHtml}</span>`;
  }
  return cellHtml;
}

function renderMarkdownTable(tableLines: string[]): string {
  const rows = tableLines
    .map((line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()))
    .filter((cells) => cells.length > 0 && !cells.every((c) => /^[-:\s]+$/.test(c)));
  if (rows.length === 0) return '';

  const [header, ...body] = rows;
  if (!header) return '';
  const thead = `<thead><tr>${header.map((c) => `<th style="text-align:left;padding:5px 7px;border-bottom:1px solid var(--border);color:var(--text-dim);font-weight:700;font-size:10.5px;">${formatInlineTokens(c)}</th>`).join('')}</tr></thead>`;
  const tbody = body.length > 0
    ? `<tbody>${body.map((r) => `<tr>${r.map((c, idx) => `<td style="padding:5px 7px;border-bottom:1px solid rgba(128,128,128,0.14);font-variant-numeric:tabular-nums;">${idx === 0 ? formatInlineTokens(c) : colorizeMetricCell(formatInlineTokens(c))}</td>`).join('')}</tr>`).join('')}</tbody>`
    : '';
  return `<div style="overflow-x:auto;margin:6px 0;border:1px solid var(--border);border-radius:6px;background:rgba(0,0,0,0.14);"><table style="width:100%;border-collapse:collapse;font-size:11.5px;">${thead}${tbody}</table></div>`;
}

function formatMarkdownSafe(raw: string): string {
  const escaped = escapeHtml(raw);
  const lines = escaped.split('\n');
  const outBlocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i]!.trim();
    if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.includes('|')) {
      const tableBuf: string[] = [];
      while (i < lines.length) {
        const tl = lines[i]!.trim();
        if (tl.startsWith('|') && tl.includes('|')) {
          tableBuf.push(tl);
          i += 1;
        } else {
          break;
        }
      }
      if (tableBuf.length >= 2) {
        outBlocks.push(renderMarkdownTable(tableBuf));
        continue;
      }
      for (const fallbackLine of tableBuf) {
        outBlocks.push(`<div style="margin:2px 0;">${formatInlineTokens(fallbackLine)}</div>`);
      }
      continue;
    }

    const formatted = formatInlineTokens(lines[i]!);
    if (/^\s*[-*•]\s+/.test(formatted)) {
      outBlocks.push(`<div style="padding-left:12px;text-indent:-8px;margin:2.5px 0;">• ${formatted.replace(/^\s*[-*•]\s+/, '')}</div>`);
    } else if (/^\s*#{1,3}\s+/.test(formatted)) {
      outBlocks.push(`<div style="font-weight:700;margin:7px 0 3px;color:var(--text);font-size:12.5px;">${formatted.replace(/^\s*#{1,3}\s+/, '')}</div>`);
    } else if (formatted.trim() === '') {
      outBlocks.push('<div style="height:5px;"></div>');
    } else {
      outBlocks.push(`<div style="margin:2px 0;">${formatted}</div>`);
    }
    i += 1;
  }

  return outBlocks.join('');
}

function describeActionVi(act: ZupirusAiAction): string {
  switch (act.type) {
    case 'open_quick_panel': {
      const found = QUICK_TOOLS.find((t) => t.panelId === act.panelId);
      return `📊 Mở bảng: ${act.label || found?.label || act.panelId}`;
    }
    case 'open_country_brief':
      return `🏳 Hồ sơ quốc gia: ${act.name || act.code}`;
    case 'fly_to_country':
      return `📍 Xem quốc gia: ${act.name || act.code}`;
    case 'fly_to_chokepoint':
      return `⚓ Eo biển: ${act.label || act.id}`;
    case 'toggle_layer':
      return `🗺 ${act.enabled ? 'Bật' : 'Tắt'} lớp: ${act.label || act.layer}`;
  }
}

export class ZupirusAiChatWidget {
  private readonly opts: ZupirusAiChatOptions;
  private readonly root: HTMLDivElement;
  private isOpen = false;
  private isDocked = false;
  private loading = false;
  private mapOnly = true;
  private messages: ChatMessage[] = [];
  private draft = '';
  private readonly onWindowResize: () => void;

  constructor(opts: ZupirusAiChatOptions) {
    this.opts = opts;
    this.root = document.createElement('div');
    this.root.id = 'zupirusAiChatRoot';

    try {
      this.mapOnly = localStorage.getItem('wm_show_panels') !== '1';
      this.isDocked = localStorage.getItem('zchat_docked') === '1';
    } catch {
      this.mapOnly = true;
      this.isDocked = false;
    }

    this.onWindowResize = () => {
      if (this.isOpen && this.isDocked) {
        this.syncLayoutClasses(false);
        this.applyRootPosition();
      }
    };
    window.addEventListener('resize', this.onWindowResize);

    this.syncLayoutClasses(true);

    this.root.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const toolsBtn = target?.closest<HTMLElement>('[data-zchat-tools]');
      if (toolsBtn) {
        if (!this.mapOnly) {
          this.toggleMapOnlyMode();
        } else if (this.opts.onOpenToolsMenu) {
          this.opts.onOpenToolsMenu(toolsBtn);
        } else {
          this.toggleMapOnlyMode();
        }
        return;
      }
      if (target?.closest('[data-zchat-dock]')) {
        this.isDocked = !this.isDocked;
        try {
          localStorage.setItem('zchat_docked', this.isDocked ? '1' : '0');
        } catch {
          // ignore storage errors
        }
        this.syncLayoutClasses(true);
        this.render();
        this.scrollToBottom();
        return;
      }
      if (target?.closest('[data-zchat-toggle]')) {
        this.isOpen = !this.isOpen;
        this.syncLayoutClasses(true);
        this.render();
        if (this.isOpen) {
          this.focusInput();
        }
        return;
      }
      if (target?.closest('[data-zchat-close]')) {
        this.isOpen = false;
        this.syncLayoutClasses(true);
        this.render();
        return;
      }
      if (target?.closest('[data-zchat-clear]')) {
        this.messages = [];
        this.render();
        return;
      }
      const actBtn = target?.closest<HTMLButtonElement>('[data-zchat-act-msg]');
      if (actBtn) {
        const mIdx = Number(actBtn.dataset.zchatActMsg);
        const aIdx = Number(actBtn.dataset.zchatActIdx);
        const act = this.messages[mIdx]?.actions?.[aIdx];
        if (act) {
          this.opts.onExecuteAction?.(act);
        }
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

  public isMapOnlyMode(): boolean {
    return this.mapOnly;
  }

  public toggleMapOnlyMode(): void {
    this.mapOnly = !this.mapOnly;
    try {
      localStorage.setItem('wm_show_panels', this.mapOnly ? '0' : '1');
    } catch {
      // ignore storage errors
    }
    this.syncLayoutClasses(true);
    this.opts.onMapModeChanged?.(this.mapOnly);
    this.render();
  }

  public openAndAsk(prompt: string): void {
    if (!this.isOpen) {
      this.isOpen = true;
      this.syncLayoutClasses(true);
      this.render();
    }
    if (!this.loading && prompt.trim()) {
      void this.sendMessage(prompt.trim());
    }
  }

  private applyRootPosition(): void {
    const dockedDesktop = this.isOpen && this.isDocked && typeof window !== 'undefined' && window.innerWidth >= 960;
    if (dockedDesktop) {
      this.root.style.cssText = 'position:fixed;top:40px;right:0;bottom:0;width:420px;z-index:9990;font-family:inherit;';
    } else {
      this.root.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:9990;font-family:inherit;';
    }
  }

  private syncLayoutClasses(emitResize: boolean): void {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('wm-map-only', this.mapOnly);
    document.body.classList.toggle('wm-map-only', this.mapOnly);
    const dockedDesktop = this.isOpen && this.isDocked && typeof window !== 'undefined' && window.innerWidth >= 960;
    document.body.classList.toggle('wm-ai-docked', dockedDesktop);
    this.applyRootPosition();

    if (emitResize && typeof window !== 'undefined') {
      const triggerResize = () => window.dispatchEvent(new Event('resize'));
      requestAnimationFrame(triggerResize);
      setTimeout(triggerResize, 210);
    }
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
        signal: createTimeoutSignal(32_000),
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
      if (data.hasLiveSnapshot) metaParts.push('24 nguồn Redis live');
      const actions: ZupirusAiAction[] = Array.isArray(data.actions) ? data.actions : [];

      this.messages.push({
        role: 'assistant',
        content: String(data.reply || 'Không có phản hồi.'),
        meta: metaParts.join(' · '),
        actions,
      });

      // Automatically execute non-disruptive map/drawer actions returned by the AI
      for (const act of actions.slice(0, 2)) {
        this.opts.onExecuteAction?.(act);
      }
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
    this.applyRootPosition();
    const newsCount = this.opts.getNews().length;
    const dockedDesktop = this.isOpen && this.isDocked && typeof window !== 'undefined' && window.innerWidth >= 960;

    if (!this.isOpen) {
      setTrustedHtml(
        this.root,
        trustedHtml(
          `<div style="display:inline-flex;align-items:center;gap:8px;">
            <button type="button" data-zchat-tools="1" title="${this.mapOnly ? 'Mở bảng dữ liệu chuyên sâu' : 'Thu gọn về Bản đồ toàn màn hình'}" style="display:inline-flex;align-items:center;gap:6px;padding:9px 13px;border-radius:999px;border:1px solid var(--border);background:var(--bg, #11161f);color:var(--text);font-size:12px;font-weight:600;box-shadow:0 6px 18px rgba(0,0,0,0.25);cursor:pointer;">
              <span>${this.mapOnly ? '📊 Công cụ' : '🗺 Bản đồ full'}</span>
            </button>
            <button type="button" data-zchat-toggle="1" style="display:inline-flex;align-items:center;gap:8px;padding:10px 16px;border-radius:999px;border:1px solid rgba(16,185,129,0.55);background:linear-gradient(135deg,#065f46,#047857);color:#ffffff;font-size:13px;font-weight:700;box-shadow:0 8px 24px rgba(0,0,0,0.34);cursor:pointer;">
              <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#34d399;"></span>
              <span>✦ Trợ lý AI</span>
            </button>
          </div>`,
          'ZupirusAiChatWidget toggle dock',
        ),
      );
      return;
    }

    const msgHtml = this.messages.length === 0
      ? `
        <div style="padding:10px 2px;">
          <div style="font-size:12.5px;color:var(--text);font-weight:700;margin-bottom:6px;">
            Trợ lý AI Định lượng &amp; Địa chính trị
          </div>
          <div style="font-size:11.5px;color:var(--text-dim);line-height:1.45;margin-bottom:12px;">
            Đồng bộ trực tiếp với <strong>24 luồng dữ liệu live</strong> (XAU/USD, DXY, US10Y, COT, Lịch kinh tế, FX, WTI, Hormuz, BTC, CII${newsCount > 0 ? ` &amp; ${newsCount} tin tức` : ''}) và có thể tự động mở bảng hoặc điều khiển bản đồ cho bạn:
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
      : this.messages.map((m, mIdx) => {
          const isUser = m.role === 'user';
          const actionsHtml = !isUser && m.actions && m.actions.length > 0
            ? `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:6px;">
                ${m.actions.map((act, aIdx) => `
                  <button type="button" data-zchat-act-msg="${mIdx}" data-zchat-act-idx="${aIdx}" style="padding:4px 8px;border-radius:5px;border:1px solid rgba(16,185,129,0.45);background:rgba(16,185,129,0.1);color:#10b981;font-size:11px;font-weight:600;cursor:pointer;">
                    ${escapeHtml(describeActionVi(act))}
                  </button>
                `).join('')}
              </div>`
            : '';
          return `
            <div style="display:flex;flex-direction:column;align-items:${isUser ? 'flex-end' : 'flex-start'};margin-bottom:11px;">
              <div style="max-width:${isUser ? '88%' : '96%'};padding:9px 12px;border-radius:${isUser ? '12px 12px 3px 12px' : '12px 12px 12px 3px'};font-size:12px;line-height:1.5;background:${isUser ? '#047857' : 'var(--surface, rgba(128,128,128,0.09))'};color:${isUser ? '#ffffff' : 'var(--text)'};border:${isUser ? 'none' : '1px solid var(--border)'};word-break:break-word;">
                ${isUser ? escapeHtml(m.content).replace(/\n/g, '<br>') : formatMarkdownSafe(m.content)}
              </div>
              ${actionsHtml}
              ${m.meta ? `<div style="font-size:10px;color:var(--text-dim);margin-top:3px;padding:0 4px;">${escapeHtml(m.meta)}</div>` : ''}
            </div>
          `;
        }).join('');

    const loadingHtml = this.loading
      ? `<div style="font-size:11.5px;color:#10b981;padding:6px 4px;font-weight:600;">✦ Đang tổng hợp dữ liệu live &amp; phân tích định lượng...</div>`
      : '';

    const quickChipsHtml = `
      <div style="display:flex;gap:5px;overflow-x:auto;scrollbar-width:none;padding:6px 12px 0;background:var(--surface, rgba(128,128,128,0.04));border-top:1px solid var(--border);">
        ${QUICK_CHIPS.map((c) => `
          <button type="button" data-zchat-starter="${escapeHtml(c.prompt)}" ${this.loading ? 'disabled' : ''} style="white-space:nowrap;padding:3px 8px;border-radius:999px;border:1px solid var(--border);background:rgba(128,128,128,0.08);color:var(--text-dim);font-size:10.5px;font-weight:600;cursor:pointer;">
            ${escapeHtml(c.label)}
          </button>
        `).join('')}
      </div>
    `;

    const containerStyle = dockedDesktop
      ? 'width:100%;height:100%;display:flex;flex-direction:column;border-left:1px solid var(--border);background:var(--bg, #10141c);color:var(--text);box-shadow:-12px 0 36px rgba(0,0,0,0.35);overflow:hidden;'
      : 'width:min(440px, calc(100vw - 24px));height:min(610px, calc(100vh - 76px));display:flex;flex-direction:column;border-radius:12px;border:1px solid var(--border);background:var(--bg, #10141c);color:var(--text);box-shadow:0 16px 48px rgba(0,0,0,0.45);overflow:hidden;';

    setTrustedHtml(
      this.root,
      trustedHtml(
        `
        <div style="${containerStyle}">
          <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 13px;border-bottom:1px solid var(--border);background:var(--surface, rgba(128,128,128,0.06));flex-shrink:0;">
            <div>
              <div style="font-size:13px;font-weight:700;color:var(--text);display:flex;align-items:center;gap:6px;">
                <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#10b981;"></span>
                Trợ lý AI
              </div>
              <div style="font-size:10px;color:var(--text-dim);">Live 24 nguồn dữ liệu · Bảng định lượng · Điều khiển bản đồ</div>
            </div>
            <div style="display:flex;align-items:center;gap:5px;">
              <button type="button" data-zchat-dock="1" title="${this.isDocked ? 'Chuyển sang cửa sổ nổi' : 'Ghim cố định bên phải màn hình'}" style="padding:3px 7px;border-radius:4px;border:1px solid var(--border);background:${this.isDocked ? 'rgba(16,185,129,0.14)' : 'transparent'};color:${this.isDocked ? '#10b981' : 'var(--text-dim)'};font-size:11px;font-weight:600;cursor:pointer;">
                ${this.isDocked ? '❐ Nổi' : '◧ Ghim phải'}
              </button>
              ${this.messages.length > 0 ? `<button type="button" data-zchat-clear="1" title="Xóa hội thoại" style="padding:3px 7px;border-radius:4px;border:1px solid var(--border);background:transparent;color:var(--text-dim);font-size:11px;cursor:pointer;">Xóa</button>` : ''}
              <button type="button" data-zchat-close="1" title="Thu gọn" style="padding:3px 8px;border-radius:4px;border:1px solid var(--border);background:transparent;color:var(--text);font-size:13px;font-weight:700;cursor:pointer;">✕</button>
            </div>
          </div>

          <div data-zchat-messages="1" style="flex:1;overflow-y:auto;padding:12px 13px;">
            ${msgHtml}
            ${loadingHtml}
          </div>

          ${quickChipsHtml}

          <div style="padding:8px 12px 10px;background:var(--surface, rgba(128,128,128,0.04));display:flex;gap:8px;align-items:flex-end;">
            <textarea data-zchat-input="1" rows="2" placeholder="Hỏi AI về XAUUSD, EURUSD, Fed, Dầu, Hormuz..." style="flex:1;resize:none;padding:8px 10px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);font-size:12px;font-family:inherit;outline:none;">${escapeHtml(this.draft)}</textarea>
            <button type="button" data-zchat-send="1" ${this.loading ? 'disabled' : ''} style="padding:9px 14px;border-radius:8px;border:none;background:#059669;color:#ffffff;font-size:12px;font-weight:700;cursor:pointer;opacity:${this.loading ? '0.5' : '1'};">Gửi</button>
          </div>
        </div>
        `,
        'ZupirusAiChatWidget drawer',
      ),
    );
  }

  public destroy(): void {
    window.removeEventListener('resize', this.onWindowResize);
    document.body.classList.remove('wm-ai-docked');
    this.root.remove();
  }
}
