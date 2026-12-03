import { escapeHtml } from '@/utils/sanitize';
import { setTrustedHtml, trustedHtml } from '@/utils/dom-utils';
import { toApiUrl } from '@/services/runtime';
import { createTimeoutSignal } from '@/services/timeout-signal';

interface PulseTicker {
  id: string;
  label: string;
  price: number;
  changePct: number | null;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  panelId?: string;
}

interface PulseData {
  tickers: PulseTicker[];
  regime: { verdict: string; bullishCount: number; totalCount: number } | null;
  nextEvent: { title: string; country: string; timestamp: string; estimate?: string } | null;
  updatedAt: string;
}

export interface MarketPulseBarOptions {
  onSelectPanel: (panelId: string) => void;
  onAskAiSymbol: (symbolLabel: string) => void;
  onToggleToolsMenu: (anchorEl: HTMLElement) => void;
}

function currentFxSessionVi(): { label: string; color: string } {
  const h = new Date().getUTCHours();
  // London + NY overlap: 12:00–16:59 UTC
  if (h >= 12 && h < 17) return { label: 'Giao thoa Âu–Mỹ', color: '#f59e0b' };
  // London session: 07:00–11:59 UTC
  if (h >= 7 && h < 12) return { label: 'Phiên Âu', color: '#10b981' };
  // US session: 17:00–21:59 UTC
  if (h >= 17 && h < 22) return { label: 'Phiên Mỹ', color: '#3b82f6' };
  // Asian / Tokyo / Sydney session: 22:00–06:59 UTC
  return { label: 'Phiên Á', color: '#8b5cf6' };
}

function formatTickerPrice(t: PulseTicker): string {
  const dec = t.decimals ?? 2;
  const formatted = t.price >= 10_000 && dec === 0
    ? Math.round(t.price).toLocaleString('en-US')
    : t.price.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  return `${t.prefix || ''}${formatted}${t.suffix || ''}`;
}

function formatCountdown(iso: string): string {
  const diffMs = Date.parse(iso) - Date.now();
  if (!Number.isFinite(diffMs)) return '';
  if (diffMs <= 0 && diffMs > -15 * 60_000) return 'ĐANG CÔNG BỐ';
  if (diffMs <= 0) return '';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `còn ${mins}p`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hrs < 24) return `còn ${hrs}g${remM > 0 ? `${remM}p` : ''}`;
  return `còn ${Math.floor(hrs / 24)}n`;
}

export class MarketPulseBar {
  private readonly el: HTMLDivElement;
  private readonly opts: MarketPulseBarOptions;
  private data: PulseData | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private clockTimer: ReturnType<typeof setInterval> | null = null;

  constructor(hostAfterEl: Element, opts: MarketPulseBarOptions) {
    this.opts = opts;
    this.el = document.createElement('div');
    this.el.className = 'zupirus-pulse-bar';

    this.el.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const toolsBtn = target?.closest<HTMLElement>('[data-pulse-tools]');
      if (toolsBtn) {
        this.opts.onToggleToolsMenu(toolsBtn);
        return;
      }
      const calBtn = target?.closest<HTMLElement>('[data-pulse-calendar]');
      if (calBtn) {
        this.opts.onSelectPanel('economic-calendar');
        return;
      }
      const aiSymBtn = target?.closest<HTMLElement>('[data-pulse-ai]');
      if (aiSymBtn) {
        e.stopPropagation();
        const sym = aiSymBtn.dataset.pulseAi || '';
        if (sym) this.opts.onAskAiSymbol(sym);
        return;
      }
      const pill = target?.closest<HTMLElement>('[data-pulse-panel]');
      if (pill) {
        const pid = pill.dataset.pulsePanel || '';
        if (pid) this.opts.onSelectPanel(pid);
      }
    });

    hostAfterEl.insertAdjacentElement('afterend', this.el);
    this.render();
    void this.fetchPulse();
    this.pollTimer = setInterval(() => { void this.fetchPulse(); }, 60_000);
    this.clockTimer = setInterval(() => { this.render(); }, 30_000);
  }

  private async fetchPulse(): Promise<void> {
    try {
      const res = await fetch(toApiUrl('/api/market-pulse'), {
        signal: createTimeoutSignal(8_000),
      });
      if (!res.ok) return;
      this.data = (await res.json()) as PulseData;
      this.render();
    } catch {
      // Keep last good pulse data on transient network blip
    }
  }

  private render(): void {
    const sess = currentFxSessionVi();
    const tickers = this.data?.tickers ?? [];

    const tickersHtml = tickers.length === 0
      ? `<span style="color:var(--text-dim);font-size:11px;padding-left:4px;">Đang đồng bộ giá trực tiếp...</span>`
      : tickers.map((t) => {
          const chg = t.changePct;
          const chgColor = chg == null ? 'var(--text-dim)' : chg >= 0 ? '#10b981' : '#ef4444';
          const chgText = chg == null ? '' : `<span style="color:${chgColor};font-weight:600;">${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%</span>`;
          return `
            <div class="zupirus-pulse-pill" data-pulse-panel="${escapeHtml(t.panelId || 'fx')}" title="Bấm mở bảng chi tiết · Bấm ✦ để hỏi AI về ${escapeHtml(t.label)}">
              <span style="font-weight:700;color:var(--text-dim);font-size:10.5px;">${escapeHtml(t.label)}</span>
              <span style="font-weight:700;color:var(--text);">${escapeHtml(formatTickerPrice(t))}</span>
              ${chgText}
              <span data-pulse-ai="${escapeHtml(t.label)}" title="Hỏi AI về ${escapeHtml(t.label)}" style="margin-left:2px;padding:0 3px;border-radius:3px;color:#10b981;font-size:10px;font-weight:700;">✦</span>
            </div>
          `;
        }).join('');

    let eventHtml = '';
    if (this.data?.nextEvent) {
      const ev = this.data.nextEvent;
      const cd = formatCountdown(ev.timestamp);
      if (cd) {
        eventHtml = `
          <button type="button" class="zupirus-pulse-pill" data-pulse-calendar="1" style="border-color:rgba(245,158,11,0.4);background:rgba(245,158,11,0.08);" title="Mở Lịch kinh tế">
            <span style="color:#f59e0b;font-weight:700;">⏱ ${escapeHtml(cd)}</span>
            <span style="color:var(--text);max-width:150px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(ev.country ? `${ev.country}: ` : '')}${escapeHtml(ev.title)}</span>
          </button>
        `;
      }
    }

    setTrustedHtml(
      this.el,
      trustedHtml(
        `
        <div class="zupirus-pulse-scroll">
          <span style="display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:4px;background:rgba(128,128,128,0.1);font-weight:700;font-size:10.5px;color:${sess.color};white-space:nowrap;">
            <span style="width:6px;height:6px;border-radius:50%;background:${sess.color};"></span>
            ${escapeHtml(sess.label)}
          </span>
          ${tickersHtml}
          ${eventHtml}
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
          <button type="button" data-pulse-tools="1" style="display:inline-flex;align-items:center;gap:5px;padding:4px 10px;border-radius:5px;border:1px solid rgba(16,185,129,0.45);background:rgba(16,185,129,0.1);color:#10b981;font-size:11.5px;font-weight:700;cursor:pointer;white-space:nowrap;">
            📊 Công cụ chuyên sâu ▾
          </button>
        </div>
        `,
        'MarketPulseBar escaped render',
      ),
    );
  }

  public destroy(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.clockTimer) clearInterval(this.clockTimer);
    this.el.remove();
  }
}
