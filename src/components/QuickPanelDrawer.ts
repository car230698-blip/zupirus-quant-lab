import { escapeHtml } from '@/utils/sanitize';
import { setTrustedHtml, trustedHtml } from '@/utils/dom-utils';
import type { Panel } from './Panel';

export interface QuickToolItem {
  panelId: string;
  label: string;
  desc: string;
}

export const QUICK_TOOLS: QuickToolItem[] = [
  { panelId: 'gold-intelligence', label: 'Thông tin Vàng (XAU)', desc: 'Giá, biên độ 52w, COT, quỹ GLD & NHTW' },
  { panelId: 'economic-calendar', label: 'Lịch Kinh tế', desc: 'Sự kiện CPI, NFP, FOMC, ECB, BoJ' },
  { panelId: 'yield-curve', label: 'Đường cong Lợi suất Mỹ', desc: 'Lợi suất TPCP Mỹ 1M–30Y & chênh lệch 10Y-2Y' },
  { panelId: 'cot-positioning', label: 'Vị thế Quỹ lớn (COT)', desc: 'Báo cáo CFTC vị thế Long/Short của quỹ đầu cơ' },
  { panelId: 'fx', label: 'Tỷ giá Ngoại hối (FX)', desc: 'Căng thẳng tiền tệ & tỷ giá giao ngay' },
  { panelId: 'supply-chain', label: 'Eo biển & Chuỗi cung ứng', desc: 'Hormuz, Suez, Bab el-Mandeb, giá cước & mô phỏng' },
  { panelId: 'hormuz-tracker', label: 'Theo dõi Eo biển Hormuz', desc: 'Trạng thái lưu thông tàu dầu & lưu lượng hàng ngày' },
  { panelId: 'macro-signals', label: '7 Tín hiệu Thanh khoản & BTC', desc: 'Chế độ BUY/CASH, JPY ROC, QQQ/XLP & Fear/Greed' },
  { panelId: 'energy-complex', label: 'Phức hợp Năng lượng', desc: 'Dầu WTI, Brent, khí tự nhiên & tồn kho EIA' },
  { panelId: 'cii', label: 'Bất ổn Quốc gia (CII)', desc: 'Bảng xếp hạng rủi ro địa chính trị theo quốc gia' },
  { panelId: 'polymarket', label: 'Dự đoán Thị trường (Polymarket)', desc: 'Xác suất lãi suất Fed & địa chính trị' },
];

export interface QuickPanelDrawerOptions {
  resolvePanel: (panelId: string) => Promise<Panel | null>;
  onAfterMountPanel?: (panelId: string, panel: Panel) => void;
  onToggleFullGrid: () => void;
  isMapOnly: () => boolean;
}

export class QuickPanelDrawer {
  private readonly opts: QuickPanelDrawerOptions;
  private readonly drawerEl: HTMLDivElement;
  private readonly menuEl: HTMLDivElement;
  private activePanelId: string | null = null;
  private activePanel: Panel | null = null;
  private originalParent: Node | null = null;
  private originalNextSibling: Node | null = null;
  private menuOpen = false;
  private readonly onDocClick: (e: MouseEvent) => void;
  private readonly onKeyDown: (e: KeyboardEvent) => void;

  constructor(opts: QuickPanelDrawerOptions) {
    this.opts = opts;

    this.drawerEl = document.createElement('div');
    this.drawerEl.className = 'zupirus-quick-drawer';
    this.drawerEl.hidden = true;

    this.menuEl = document.createElement('div');
    this.menuEl.style.cssText =
      'position:fixed;top:76px;right:12px;width:min(330px,calc(100vw - 24px));max-height:calc(100dvh - 96px);overflow-y:auto;border-radius:10px;border:1px solid var(--border,#2a2a2a);background:var(--bg,#11161f);color:var(--text);box-shadow:0 16px 48px rgba(0,0,0,0.45);z-index:9985;padding:6px;';
    this.menuEl.hidden = true;

    this.drawerEl.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-qdrawer-close]')) {
        this.closeDrawer();
      }
    });

    this.menuEl.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      const toolBtn = target?.closest<HTMLElement>('[data-qtool-id]');
      if (toolBtn) {
        const pid = toolBtn.dataset.qtoolId || '';
        this.closeMenu();
        if (pid) void this.openPanel(pid);
        return;
      }
      if (target?.closest('[data-qtool-fullgrid]')) {
        this.closeMenu();
        this.closeDrawer();
        this.opts.onToggleFullGrid();
      }
    });

    this.onDocClick = (e: MouseEvent) => {
      if (!this.menuOpen) return;
      const t = e.target as Node | null;
      if (t && !this.menuEl.contains(t) && !(t instanceof Element && t.closest('[data-pulse-tools], [data-zchat-tools]'))) {
        this.closeMenu();
      }
    };

    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (this.menuOpen) this.closeMenu();
        else if (!this.drawerEl.hidden) this.closeDrawer();
      }
    };

    document.addEventListener('click', this.onDocClick);
    document.addEventListener('keydown', this.onKeyDown);
    document.body.append(this.drawerEl, this.menuEl);
  }

  public toggleMenu(anchorEl?: HTMLElement): void {
    if (this.menuOpen) {
      this.closeMenu();
      return;
    }
    this.renderMenu();
    if (anchorEl) {
      const r = anchorEl.getBoundingClientRect();
      this.menuEl.style.top = `${Math.max(40, Math.round(r.bottom + 6))}px`;
    }
    this.menuEl.hidden = false;
    this.menuOpen = true;
  }

  public closeMenu(): void {
    this.menuEl.hidden = true;
    this.menuOpen = false;
  }

  private renderMenu(): void {
    const mapOnly = this.opts.isMapOnly();
    const itemsHtml = QUICK_TOOLS.map((it) => {
      const isAct = this.activePanelId === it.panelId && !this.drawerEl.hidden;
      return `
        <button type="button" data-qtool-id="${escapeHtml(it.panelId)}" style="display:block;width:100%;text-align:left;padding:8px 10px;border-radius:7px;border:1px solid ${isAct ? '#10b981' : 'transparent'};background:${isAct ? 'rgba(16,185,129,0.1)' : 'transparent'};color:var(--text);cursor:pointer;margin-bottom:2px;">
          <div style="font-size:12px;font-weight:700;color:var(--text);">${escapeHtml(it.label)}</div>
          <div style="font-size:10.5px;color:var(--text-dim);margin-top:1px;">${escapeHtml(it.desc)}</div>
        </button>
      `;
    }).join('');

    setTrustedHtml(
      this.menuEl,
      trustedHtml(
        `
        <div style="padding:6px 10px 4px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-dim);">
          Mở lẻ 1 bảng trên bản đồ
        </div>
        ${itemsHtml}
        <div style="border-top:1px solid var(--border);margin-top:6px;padding-top:6px;">
          <button type="button" data-qtool-fullgrid="1" style="display:flex;align-items:center;justify-content:space-between;width:100%;padding:8px 10px;border-radius:7px;border:none;background:rgba(128,128,128,0.08);color:var(--text);font-size:11.5px;font-weight:600;cursor:pointer;">
            <span>${mapOnly ? '◫ Hiện toàn bộ lưới bảng bên phải' : '🗺 Thu gọn về Bản đồ Full màn hình'}</span>
          </button>
        </div>
        `,
        'QuickPanelDrawer menu',
      ),
    );
  }

  public async openPanel(panelId: string): Promise<void> {
    if (this.activePanelId === panelId && !this.drawerEl.hidden) {
      return;
    }
    this.restoreActivePanel();

    const meta = QUICK_TOOLS.find((t) => t.panelId === panelId);
    const title = meta?.label || panelId;

    this.drawerEl.hidden = false;
    this.activePanelId = panelId;
    setTrustedHtml(
      this.drawerEl,
      trustedHtml(
        `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:9px 14px;border-bottom:1px solid var(--border);background:var(--surface,rgba(128,128,128,0.06));flex-shrink:0;">
          <div style="font-size:12.5px;font-weight:700;color:var(--text);">📊 ${escapeHtml(title)}</div>
          <button type="button" data-qdrawer-close="1" style="padding:2px 8px;border-radius:4px;border:1px solid var(--border);background:transparent;color:var(--text);font-size:12px;font-weight:700;cursor:pointer;">✕ Đóng</button>
        </div>
        <div class="zupirus-quick-drawer-body" data-qdrawer-body="1">
          <div style="padding:24px;text-align:center;font-size:12px;color:var(--text-dim);">Đang tải dữ liệu bảng...</div>
        </div>
        `,
        'QuickPanelDrawer loading shell',
      ),
    );

    const panel = await this.opts.resolvePanel(panelId);
    if (this.activePanelId !== panelId || this.drawerEl.hidden) return;

    const body = this.drawerEl.querySelector<HTMLElement>('[data-qdrawer-body]');
    if (!body) return;

    if (!panel) {
      setTrustedHtml(
        body,
        trustedHtml(
          `<div style="padding:20px;text-align:center;font-size:12px;color:var(--text-dim);">Không tìm thấy bảng (${escapeHtml(panelId)}).</div>`,
          'QuickPanelDrawer missing panel',
        ),
      );
      return;
    }

    const el = panel.getElement();
    this.originalParent = el.parentNode;
    this.originalNextSibling = el.nextSibling;
    this.activePanel = panel;

    el.style.display = '';
    el.classList.remove('hidden');
    body.replaceChildren(el);

    this.opts.onAfterMountPanel?.(panelId, panel);
  }

  public closeDrawer(): void {
    this.restoreActivePanel();
    this.drawerEl.hidden = true;
    this.activePanelId = null;
  }

  private restoreActivePanel(): void {
    if (!this.activePanel) return;
    const el = this.activePanel.getElement();
    if (this.originalParent) {
      if (this.originalNextSibling && this.originalNextSibling.parentNode === this.originalParent) {
        this.originalParent.insertBefore(el, this.originalNextSibling);
      } else {
        this.originalParent.appendChild(el);
      }
    }
    this.activePanel = null;
    this.originalParent = null;
    this.originalNextSibling = null;
  }

  public destroy(): void {
    this.restoreActivePanel();
    document.removeEventListener('click', this.onDocClick);
    document.removeEventListener('keydown', this.onKeyDown);
    this.drawerEl.remove();
    this.menuEl.remove();
  }
}
