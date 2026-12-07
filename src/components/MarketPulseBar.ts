import { startSmartPollLoop, toApiUrl, type SmartPollLoopHandle } from '@/services/runtime';
import { combineAbortSignals, createTimeoutSignal } from '@/services/timeout-signal';

interface PulseTicker {
  id: string;
  symbol: string;
  label: string;
  price: number;
  changePct: number | null;
  changeBps?: number | null;
  source: string;
  asOf: string | null;
  stale: boolean | null;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  panelId: string;
}

interface PulseEvent {
  title: string;
  country: string;
  date: string;
  timestamp: string | null;
  impact?: 'high' | 'medium' | 'low' | null;
}

interface PulseData {
  tickers: PulseTicker[];
  nextEvent: PulseEvent | null;
  upcomingEvents?: PulseEvent[];
  calendarStatus?: 'ok' | 'unavailable';
  status: 'ok' | 'partial' | 'unavailable';
}

export type FinanceView = 'market' | 'calendar' | 'map';

export interface MarketPulseBarOptions {
  onSelectView: (view: FinanceView) => void;
  onSelectPanel: (panelId: string, trigger: HTMLButtonElement) => void;
  onAskAiSymbol: (symbol: string) => void;
  onToggleToolsMenu: (anchorEl: HTMLButtonElement) => void;
}

interface TickerButton {
  el: HTMLButtonElement;
  label: HTMLElement;
  price: HTMLElement;
  change: HTMLElement;
}

const viDate = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh',
});
const viTime = new Intl.DateTimeFormat('vi-VN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Ho_Chi_Minh',
});
const VI_DATE_TIME: Intl.DateTimeFormat = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
});

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(className: string, text?: string): HTMLButtonElement {
  const node = el('button', className, text);
  node.type = 'button';
  return node;
}

function formatTickerPrice(ticker: PulseTicker): string {
  const decimals = ticker.decimals ?? 2;
  return `${ticker.prefix ?? ''}${ticker.price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}${ticker.suffix ?? ''}`;
}

function formatObservation(date: string | null): string {
  if (!date) return 'Chưa rõ thời điểm';
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date.split('-').reverse().join('/');
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) ? `${VI_DATE_TIME.format(timestamp)} (giờ VN)` : 'Chưa rõ thời điểm';
}

function renderChange(node: HTMLElement, ticker: PulseTicker): void {
  // A null basis-point change has its own meaning for yield series.
  const yieldChange = ticker.changeBps !== undefined;
  const change = yieldChange ? ticker.changeBps : ticker.changePct;
  const value = typeof change === 'number' && Number.isFinite(change) ? change : null;
  const arrow = value === null || value === 0 ? '' : value > 0 ? '↑ ' : '↓ ';
  const text = value === null ? '—' : `${arrow}${value > 0 ? '+' : ''}${value.toFixed(yieldChange ? 1 : 2)}${yieldChange ? ' bp' : '%'}`;
  if (node.textContent !== text) node.textContent = text;
  node.classList.toggle('positive', value !== null && value > 0);
  node.classList.toggle('negative', value !== null && value < 0);
}

function eventClock(event: PulseEvent, now: number): string {
  const timestamp = event.timestamp ? Date.parse(event.timestamp) : Number.NaN;
  if (Number.isFinite(timestamp)) {
    if (timestamp + 15 * 60_000 <= now) return '';
    const mins = Math.ceil((timestamp - now) / 60_000);
    if (mins <= 0) return 'Đến giờ công bố';
    if (mins < 60) return `Còn ${mins} phút`;
    if (mins < 24 * 60) return `Còn ${Math.floor(mins / 60)} giờ ${mins % 60} phút`;
    return `${viDate.format(timestamp)} · ${viTime.format(timestamp)}`;
  }
  if (!event.date || event.date < new Date(now).toISOString().slice(0, 10)) return '';
  return `${event.date.slice(8, 10)}/${event.date.slice(5, 7)} · Chưa có giờ`;
}

export class MarketPulseBar {
  private readonly el = el('div', 'zupirus-pulse-bar');
  private readonly scroll = el('div', 'zupirus-pulse-scroll');
  private readonly status = el('span', 'zupirus-pulse-status');
  private readonly workspace = el('div', 'zupirus-pulse-workspace');
  private readonly market = el('div', 'zupirus-market-overview');
  private readonly calendar = el('div', 'zupirus-calendar-overview');
  private readonly eventList = el('ol', 'zupirus-next-events');
  private readonly asset = el('div', 'zupirus-selected-asset');
  private readonly assetName = el('strong', 'zupirus-selected-name');
  private readonly assetValue = el('span', 'zupirus-selected-value');
  private readonly assetChange = el('span', 'zupirus-pulse-change');
  private readonly provenance = el('span', 'zupirus-source-meta');
  private readonly noAsset = el('div', 'zupirus-workspace-empty');
  private readonly noEvents = el('div', 'zupirus-workspace-empty');
  private readonly openPanel = button('zupirus-workspace-action', 'Mở bảng');
  private readonly ask = button('zupirus-workspace-action', 'Hỏi AI');
  private readonly viewButtons = new Map<FinanceView, HTMLButtonElement>();
  private readonly rows = new Map<string, TickerButton>();
  private readonly poll: SmartPollLoopHandle;
  private readonly clockTimer: ReturnType<typeof setInterval>;
  private data: PulseData | null = null;
  private view: FinanceView = 'map';
  private selectedId: string | null = null;
  private unavailable = false;
  private calendarUnavailable = false;
  private savedQuoteIds = new Set<string>();

  constructor(hostAfterEl: Element, private readonly opts: MarketPulseBarOptions) {
    this.el.setAttribute('role', 'region');
    this.el.setAttribute('aria-label', 'Thị trường và bản đồ');
    const toolbar = el('div', 'zupirus-workspace-toolbar');
    const nav = el('nav', 'zupirus-workspace-navigation');
    nav.setAttribute('aria-label', 'Chế độ phân tích');
    this.workspace.id = 'zupirus-pulse-workspace';
    this.workspace.setAttribute('role', 'region');
    this.status.setAttribute('role', 'status');

    const views = { market: 'Thị trường', calendar: 'Lịch kinh tế', map: 'Bản đồ' } as const;
    for (const view of Object.keys(views) as FinanceView[]) {
      const control = button('zupirus-workspace-view', views[view]);
      control.dataset.financeView = view;
      if (view !== 'map') control.setAttribute('aria-controls', this.workspace.id);
      control.addEventListener('click', () => this.selectView(view));
      this.viewButtons.set(view, control);
      nav.append(control);
    }

    this.openPanel.dataset.financeOpenPanel = '1';
    this.openPanel.addEventListener('click', () => {
      const active = this.selectedTicker();
      if (active) this.opts.onSelectPanel(active.panelId, this.openPanel);
    });
    this.ask.dataset.pulseAi = '';
    this.ask.addEventListener('click', () => {
      const active = this.selectedTicker();
      if (active) this.opts.onAskAiSymbol(active.symbol || active.id);
    });
    const tools = button('zupirus-workspace-action', 'Công cụ');
    tools.dataset.pulseTools = '1';
    tools.setAttribute('aria-expanded', 'false');
    tools.setAttribute('aria-controls', 'zupirus-quick-tools');
    tools.addEventListener('click', () => opts.onToggleToolsMenu(tools));
    const assetLine = el('div', 'zupirus-asset-line');
    assetLine.append(this.assetName, this.assetValue, this.assetChange);
    const marketButtons = el('div', 'zupirus-workspace-actions');
    marketButtons.append(this.openPanel, this.ask, tools);
    this.asset.append(assetLine, this.provenance);
    this.market.append(this.asset, this.noAsset, marketButtons);

    const openCalendar = button('zupirus-workspace-action', 'Lịch đầy đủ');
    openCalendar.dataset.financeOpenCalendar = '1';
    openCalendar.addEventListener('click', () => opts.onSelectPanel('economic-calendar', openCalendar));
    this.calendar.append(this.eventList, this.noEvents, openCalendar);

    const tickerBar = el('div', 'zupirus-pulse-tickerbar');
    tickerBar.append(this.scroll, this.status);
    toolbar.append(nav, tickerBar);
    this.workspace.append(this.market, this.calendar);
    this.el.append(toolbar, this.workspace);

    this.renderView();
    this.renderStatus();
    hostAfterEl.insertAdjacentElement('afterend', this.el);
    this.poll = startSmartPollLoop(({ signal }) => this.fetchPulse(signal), {
      intervalMs: 60_000,
      pauseWhenHidden: true,
      refreshOnVisible: true,
      runImmediately: true,
    });
    this.clockTimer = setInterval(() => {
      if (this.view === 'calendar' && !document.hidden) this.renderEvents();
    }, 30_000);
  }

  private selectView(view: FinanceView): void {
    this.view = view;
    this.renderView();
    this.opts.onSelectView(view);
  }

  private selectedTicker(): PulseTicker | undefined {
    return this.data?.tickers.find((ticker) => ticker.id === this.selectedId) ?? this.data?.tickers[0];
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
      this.calendarUnavailable = data.calendarStatus === 'unavailable'
        || (data.calendarStatus === undefined && data.status === 'unavailable');
      const liveIds = new Set(data.tickers.map(({ id }) => id));
      const savedQuotes = data.status === 'ok' ? [] : (this.data?.tickers ?? []).filter(({ id }) => !liveIds.has(id));
      this.savedQuoteIds = new Set(savedQuotes.map(({ id }) => id));
      this.data = {
        ...data,
        tickers: [...data.tickers, ...savedQuotes],
        upcomingEvents: this.calendarUnavailable ? this.data?.upcomingEvents : data.upcomingEvents,
        nextEvent: this.calendarUnavailable ? this.data?.nextEvent ?? null : data.nextEvent,
      };
    } catch {
      if (signal?.aborted) return;
      this.unavailable = true;
      this.calendarUnavailable = true;
    }
    this.renderTickers();
    this.renderView();
    this.renderStatus();
  }

  private renderView(): void {
    this.workspace.hidden = this.view === 'map';
    this.market.hidden = this.view !== 'market';
    this.calendar.hidden = this.view !== 'calendar';
    for (const [view, control] of this.viewButtons) {
      control.setAttribute('aria-pressed', String(view === this.view));
    }
    const selected = this.view === 'market' ? this.selectedTicker()?.id : null;
    for (const [id, row] of this.rows) {
      row.el.setAttribute('aria-pressed', String(id === selected));
    }
    if (this.view === 'market') this.renderAsset();
    if (this.view === 'calendar') this.renderEvents();
  }

  private renderStatus(): void {
    const status = this.unavailable
      ? (this.data?.tickers.length ? 'Giá lưu gần nhất' : 'Chưa có giá')
      : !this.data ? 'Đang tải giá…'
        : !this.data.tickers.length ? 'Chưa có giá'
          : this.data.tickers.every((ticker) => ticker.stale !== false) ? 'Kiểm tra thời điểm'
            : this.data.status === 'partial' ? 'Thiếu giá' : '';
    if (this.status.textContent !== status) this.status.textContent = status;
    this.status.hidden = !status;
    this.el.dataset.pulseUnavailable = String(this.unavailable);
  }

  private renderAsset(): void {
    const ticker = this.selectedTicker();
    this.asset.hidden = !ticker;
    this.noAsset.hidden = Boolean(ticker);
    this.openPanel.hidden = !ticker;
    this.ask.hidden = !ticker;
    if (!ticker) {
      this.noAsset.textContent = this.unavailable || this.data ? 'Chưa có giá thị trường' : 'Đang tải giá thị trường…';
      return;
    }
    this.assetName.textContent = ticker.label;
    this.assetValue.textContent = formatTickerPrice(ticker);
    renderChange(this.assetChange, ticker);
    const freshness = this.quoteFreshness(ticker);
    this.provenance.textContent = [ticker.source, formatObservation(ticker.asOf), freshness].filter(Boolean).join(' · ');
    this.ask.dataset.pulseAi = ticker.symbol || ticker.id;
    this.ask.setAttribute('aria-label', `Hỏi AI về ${ticker.label}`);
    this.openPanel.setAttribute('aria-label', `Mở bảng ${ticker.label}`);
  }

  private renderEvents(): void {
    const events = this.data?.upcomingEvents ?? (this.data?.nextEvent ? [this.data.nextEvent] : []);
    const now = Date.now();
    const items = events.flatMap((event) => {
      const clock = eventClock(event, now);
      if (!clock) return [];
      const item = el('li', 'zupirus-next-event');
      if (event.impact) item.dataset.impact = event.impact;
      const name = el('strong', 'zupirus-event-name', [event.country, event.title].filter(Boolean).join(' · '));
      const when = el('span', 'zupirus-event-time', clock);
      when.title = event.timestamp ? formatObservation(event.timestamp) : 'Chưa xác định giờ công bố';
      if (event.impact === 'high') when.textContent += ' · Tác động cao';
      item.append(name, when);
      return [item];
    });
    this.eventList.replaceChildren(...items);
    this.eventList.hidden = items.length === 0;
    this.noEvents.hidden = items.length > 0 && !this.calendarUnavailable;
    this.noEvents.textContent = this.calendarUnavailable
      ? items.length > 0 ? 'Lịch kinh tế đang gián đoạn · Hiển thị dữ liệu lưu gần nhất' : 'Lịch kinh tế đang gián đoạn'
      : this.data ? 'Chưa có sự kiện sắp tới' : 'Đang tải lịch kinh tế…';
  }

  private renderTickers(): void {
    const remaining = new Set(this.rows.keys());
    let preceding: Element | null = null;
    for (const ticker of this.data?.tickers ?? []) {
      remaining.delete(ticker.id);
      const row = this.rows.get(ticker.id) ?? this.createTicker(ticker.id);
      this.updateTicker(row, ticker);
      const next: Element | null = preceding ? preceding.nextElementSibling : this.scroll.firstElementChild;
      if (next !== row.el) this.scroll.insertBefore(row.el, next);
      preceding = row.el;
    }
    for (const id of remaining) {
      const row = this.rows.get(id);
      if (row?.el === document.activeElement) this.viewButtons.get('market')?.focus();
      row?.el.remove();
      this.rows.delete(id);
    }
  }

  private createTicker(id: string): TickerButton {
    const control = button('zupirus-pulse-pill');
    const label = el('span', 'zupirus-pulse-label');
    const price = el('span', 'zupirus-pulse-price');
    const change = el('span', 'zupirus-pulse-change');
    control.dataset.pulseAsset = id;
    control.setAttribute('aria-controls', this.workspace.id);
    control.append(label, price, change);
    control.addEventListener('click', () => {
      this.selectedId = id;
      this.selectView('market');
    });
    const row = { el: control, label, price, change };
    this.rows.set(id, row);
    return row;
  }

  private quoteFreshness(ticker: PulseTicker): string {
    if (this.unavailable || ticker.stale === true || this.savedQuoteIds.has(ticker.id)) return 'Giá cũ';
    return ticker.stale == null ? 'Chưa rõ độ mới' : '';
  }

  private updateTicker(row: TickerButton, ticker: PulseTicker): void {
    row.el.dataset.pulsePanel = ticker.panelId;
    row.label.textContent = ticker.label;
    row.price.textContent = formatTickerPrice(ticker);
    renderChange(row.change, ticker);
    const freshness = this.quoteFreshness(ticker);
    row.el.dataset.stale = String(Boolean(freshness));
    row.el.title = [ticker.source, formatObservation(ticker.asOf), freshness].filter(Boolean).join(' · ');
    row.el.setAttribute('aria-label', [ticker.label, row.price.textContent, row.change.textContent, freshness].filter(Boolean).join('. '));
  }

  public destroy(): void {
    this.poll.stop();
    clearInterval(this.clockTimer);
    this.el.remove();
  }
}
