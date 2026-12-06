import { startSmartPollLoop, toApiUrl, type SmartPollLoopHandle } from '@/services/runtime';
import { combineAbortSignals, createTimeoutSignal } from '@/services/timeout-signal';

interface PulseTicker {
  id: string;
  symbol: string;
  label: string;
  price: number;
  changePct: number | null;
  source: string;
  asOf: string | null;
  stale: boolean | null;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  panelId: string;
}

interface PulseData {
  tickers: PulseTicker[];
  nextEvent: { title: string; country: string; date: string; timestamp: string | null } | null;
  status: 'ok' | 'partial' | 'unavailable';
}

export interface MarketPulseBarOptions {
  onSelectPanel: (panelId: string, trigger: HTMLButtonElement) => void;
  onAskAiSymbol: (symbol: string) => void;
  onToggleToolsMenu: (anchorEl: HTMLButtonElement) => void;
}

interface TickerView {
  el: HTMLDivElement;
  detail: HTMLButtonElement;
  label: HTMLSpanElement;
  price: HTMLSpanElement;
  change: HTMLSpanElement;
  freshness: HTMLSpanElement;
  ask: HTMLButtonElement;
}

const observationFormat = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
});

function currentFxSessionVi(): { label: string; color: string } {
  const now = new Date();
  const h = now.getUTCHours();
  const day = now.getUTCDay();
  if (day === 6 || (day === 0 && h < 21) || (day === 5 && h >= 22)) {
    return { label: 'FX nghỉ cuối tuần', color: 'var(--text-dim)' };
  }
  if (h >= 12 && h < 17) return { label: 'Giao thoa Âu–Mỹ', color: '#f59e0b' };
  if (h >= 7 && h < 12) return { label: 'Phiên Âu', color: '#10b981' };
  if (h >= 17 && h < 22) return { label: 'Phiên Mỹ', color: '#3b82f6' };
  return { label: 'Phiên Á', color: '#8b5cf6' };
}

function formatTickerPrice(t: PulseTicker): string {
  const decimals = t.decimals ?? 2;
  const formatted = t.price.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `${t.prefix || ''}${formatted}${t.suffix || ''}`;
}

function formatObservation(value: string | null): string {
  if (!value) return 'Chưa rõ thời điểm';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? observationFormat.format(timestamp) : 'Chưa rõ thời điểm';
}

function formatCountdown(iso: string): string {
  const diffMs = Date.parse(iso) - Date.now();
  if (!Number.isFinite(diffMs)) return '';
  if (diffMs <= 0 && diffMs > -15 * 60_000) return 'ĐANG CÔNG BỐ';
  if (diffMs <= 0) return '';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'còn <1 phút';
  if (mins < 60) return `còn ${mins} phút`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `còn ${hours} giờ ${mins % 60} phút`;
  return `còn ${Math.floor(hours / 24)} ngày`;
}

function button(className: string, text = ''): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = text;
  return el;
}

function span(className: string): HTMLSpanElement {
  const el = document.createElement('span');
  el.className = className;
  return el;
}

export class MarketPulseBar {
  private readonly el = document.createElement('div');
  private readonly scroll = document.createElement('div');
  private readonly session = span('zupirus-pulse-session');
  private readonly status = span('zupirus-pulse-status');
  private readonly calendar = button('zupirus-pulse-pill zupirus-pulse-calendar');
  private readonly rows = new Map<string, TickerView>();
  private readonly poll: SmartPollLoopHandle;
  private readonly clockTimer: ReturnType<typeof setInterval>;
  private data: PulseData | null = null;
  private unavailable = false;

  constructor(hostAfterEl: Element, private readonly opts: MarketPulseBarOptions) {
    this.el.className = 'zupirus-pulse-bar';
    this.el.setAttribute('role', 'region');
    this.el.setAttribute('aria-label', 'Diễn biến thị trường');
    this.session.title = 'Phiên FX ước tính theo giờ UTC';
    this.scroll.className = 'zupirus-pulse-scroll';
    this.status.setAttribute('role', 'status');
    this.calendar.dataset.pulseCalendar = '1';
    this.calendar.addEventListener('click', () => opts.onSelectPanel('economic-calendar', this.calendar));
    const tools = button('zupirus-pulse-tools', 'Công cụ');
    tools.dataset.pulseTools = '1';
    tools.setAttribute('aria-expanded', 'false');
    tools.setAttribute('aria-controls', 'zupirus-quick-tools');
    tools.addEventListener('click', () => opts.onToggleToolsMenu(tools));
    this.scroll.append(this.session, this.status, this.calendar);
    this.el.append(this.scroll, tools);

    this.renderClock();
    this.renderStatus();
    hostAfterEl.insertAdjacentElement('afterend', this.el);
    this.poll = startSmartPollLoop(({ signal }) => this.fetchPulse(signal), {
      intervalMs: 60_000,
      pauseWhenHidden: true,
      refreshOnVisible: true,
      runImmediately: true,
    });
    this.clockTimer = setInterval(() => this.renderClock(), 30_000);
  }

  private async fetchPulse(signal?: AbortSignal): Promise<void> {
    const timeout = createTimeoutSignal(8_000);
    try {
      const response = await fetch(toApiUrl('/api/market-pulse'), {
        signal: signal ? combineAbortSignals([signal, timeout]) : timeout,
      });
      if (!response.ok) throw new Error('Market pulse unavailable');
      const data = await response.json() as PulseData;
      if (signal?.aborted) return;
      if (!Array.isArray(data.tickers)) throw new Error('Invalid market pulse response');
      this.unavailable = data.status === 'unavailable';
      if (!this.unavailable || !this.data) this.data = data;
    } catch {
      if (signal?.aborted) return;
      this.unavailable = true;
    }
    this.renderTickers();
    this.renderStatus();
    this.renderClock();
  }

  private renderStatus(): void {
    const status = this.unavailable
      ? this.data?.tickers.length ? 'Mất kết nối · Giá cũ' : 'Chưa có giá'
      : !this.data ? 'Đang tải giá…'
        : !this.data.tickers.length ? 'Chưa có giá'
          : this.data.status === 'partial' ? 'Thiếu dữ liệu' : '';
    if (this.status.textContent !== status) this.status.textContent = status;
    this.status.hidden = !status;
  }

  private renderClock(): void {
    const session = currentFxSessionVi();
    this.session.textContent = session.label;
    this.session.style.color = session.color;
    const event = this.data?.nextEvent;
    const remaining = event?.timestamp
      ? formatCountdown(event.timestamp)
      : event?.date && event.date >= new Date().toISOString().slice(0, 10) ? event.date : '';
    this.calendar.hidden = !event || !remaining;
    if (!event || !remaining) return;
    const title = [event.country, event.title].filter(Boolean).join(' · ');
    this.calendar.textContent = `⏱ ${remaining} · ${title}`;
    this.calendar.title = event.timestamp
      ? `${title} · ${formatObservation(event.timestamp)} (giờ Việt Nam)`
      : `${title} · ${event.date} · Chưa có giờ công bố`;
    this.calendar.setAttribute('aria-label', `Mở lịch kinh tế. ${this.calendar.title}`);
  }

  private renderTickers(): void {
    const tickers = this.data?.tickers ?? [];
    const remaining = new Set(this.rows.keys());
    let preceding: Element = this.status;
    for (const ticker of tickers) {
      remaining.delete(ticker.id);
      const row = this.rows.get(ticker.id) ?? this.createTicker(ticker.id);
      this.updateTicker(row, ticker);
      if (preceding.nextElementSibling !== row.el) preceding.after(row.el);
      preceding = row.el;
    }
    for (const id of remaining) {
      this.rows.get(id)?.el.remove();
      this.rows.delete(id);
    }
  }

  private createTicker(id: string): TickerView {
    const el = document.createElement('div');
    el.className = 'zupirus-pulse-ticker';
    const detail = button('zupirus-pulse-pill');
    const label = span('zupirus-pulse-label');
    const price = span('zupirus-pulse-price');
    const change = span('zupirus-pulse-change');
    const freshness = span('zupirus-pulse-freshness');
    detail.append(label, price, change, freshness);
    detail.addEventListener('click', () => {
      if (detail.dataset.pulsePanel) this.opts.onSelectPanel(detail.dataset.pulsePanel, detail);
    });
    const ask = button('zupirus-pulse-pill zupirus-pulse-ask', '✦');
    ask.addEventListener('click', () => {
      if (ask.dataset.pulseAi) this.opts.onAskAiSymbol(ask.dataset.pulseAi);
    });
    el.append(detail, ask);
    const row = { el, detail, label, price, change, freshness, ask };
    this.rows.set(id, row);
    return row;
  }

  private updateTicker(row: TickerView, ticker: PulseTicker): void {
    const price = formatTickerPrice(ticker);
    const change = ticker.changePct ?? null;
    const changeText = change === null ? '' : `${change > 0 ? '+' : ''}${change.toFixed(2)}%`;
    const freshness = this.unavailable || ticker.stale === true ? 'Giá cũ'
      : ticker.stale == null ? 'Chưa rõ giờ' : '';
    row.detail.dataset.pulsePanel = ticker.panelId;
    row.label.textContent = ticker.label;
    row.price.textContent = price;
    row.change.textContent = changeText;
    row.change.classList.toggle('positive', change !== null && change > 0);
    row.change.classList.toggle('negative', change !== null && change < 0);
    row.change.hidden = !changeText;
    row.freshness.textContent = freshness;
    row.freshness.hidden = !freshness;
    const provenance = [ticker.source, formatObservation(ticker.asOf)].filter(Boolean).join(' · ');
    row.detail.title = provenance;
    row.detail.setAttribute('aria-label', [`Mở bảng ${ticker.label}`, price, changeText, freshness, provenance].filter(Boolean).join('. '));
    row.ask.dataset.pulseAi = ticker.symbol || ticker.id;
    row.ask.title = `Hỏi AI về ${ticker.label}`;
    row.ask.setAttribute('aria-label', row.ask.title);
  }

  public destroy(): void {
    this.poll.stop();
    clearInterval(this.clockTimer);
    this.el.remove();
  }
}
