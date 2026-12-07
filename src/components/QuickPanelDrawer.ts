import { escapeHtml } from '@/utils/sanitize';
import { setTrustedHtml, trustedHtml } from '@/utils/dom-utils';
import { declareOverlay } from '@/utils/open-modal';
import type { Panel } from './Panel';

export interface QuickToolItem {
  panelId: string;
  label: string;
}

export const QUICK_TOOLS: readonly QuickToolItem[] = [
  { panelId: 'gold-intelligence', label: 'Vàng' },
  { panelId: 'economic-calendar', label: 'Lịch kinh tế' },
  { panelId: 'yield-curve', label: 'Lợi suất Mỹ' },
  { panelId: 'cot-positioning', label: 'Vị thế COT' },
  { panelId: 'fx', label: 'Tỷ giá ngoại hối' },
  { panelId: 'supply-chain', label: 'Chuỗi cung ứng' },
  { panelId: 'hormuz-tracker', label: 'Eo biển Hormuz' },
  { panelId: 'macro-signals', label: 'Thanh khoản và BTC' },
  { panelId: 'energy-complex', label: 'Dầu và năng lượng' },
  { panelId: 'cii', label: 'Bất ổn quốc gia (CII)' },
  { panelId: 'polymarket', label: 'Thị trường dự đoán' },
  { panelId: 'fear-greed', label: 'Tâm lý thị trường' },
];

export interface QuickPanelDrawerOptions {
  resolvePanel: (panelId: string) => Promise<Panel | null>;
  onAfterMountPanel?: (panelId: string) => void;
  onAfterRestorePanel?: (panel: Panel) => void;
  onToggleFullGrid: () => void;
  isMapOnly: () => boolean;
}

export class QuickPanelDrawer {
  private readonly opts: QuickPanelDrawerOptions;
  private readonly drawerEl: HTMLDivElement;
  private readonly menuEl: HTMLDivElement;
  private activePanelId: string | null = null;
  private restorePanel: (() => void) | null = null;
  private menuAnchor: HTMLElement | null = null;
  private returnFocus: HTMLElement | null = null;
  private panelRequest = 0;
  private readonly onDocClick: (e: MouseEvent) => void;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onResize: () => void;

  constructor(opts: QuickPanelDrawerOptions) {
    this.opts = opts;

    this.drawerEl = document.createElement('div');
    this.drawerEl.className = 'zupirus-quick-drawer';
    this.drawerEl.setAttribute('role', 'dialog');
    // Mounted panels can hold unsaved inputs, such as scenario severity.
    declareOverlay(this.drawerEl, { reload: 'blocking' });
    this.drawerEl.setAttribute('aria-labelledby', 'zupirus-quick-drawer-title');
    this.drawerEl.hidden = true;

    this.menuEl = document.createElement('div');
    this.menuEl.id = 'zupirus-quick-tools';
    this.menuEl.className = 'zupirus-quick-tools';
    this.menuEl.setAttribute('role', 'region');
    this.menuEl.setAttribute('aria-label', 'Công cụ chuyên sâu');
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
        const anchor = this.menuAnchor;
        this.closeMenu();
        if (pid) void this.openPanel(pid, anchor);
        return;
      }
      if (target?.closest('[data-qtool-fullgrid]')) {
        this.closeMenu(true);
        this.closeDrawer(false);
        this.opts.onToggleFullGrid();
      }
    });

    this.onDocClick = (e: MouseEvent) => {
      if (!this.menuAnchor) return;
      const t = e.target as Node | null;
      if (t && !this.menuEl.contains(t) && !(t instanceof Element && t.closest('[data-pulse-tools], [data-zchat-tools]'))) {
        this.closeMenu();
      }
    };

    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (this.menuAnchor) this.closeMenu(true);
        else if (!this.drawerEl.hidden) this.closeDrawer();
      }
    };
    this.onResize = () => this.positionMenu();

    document.addEventListener('click', this.onDocClick);
    document.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('resize', this.onResize);
    document.body.append(this.drawerEl, this.menuEl);
  }

  public toggleMenu(anchorEl: HTMLElement): void {
    if (this.menuAnchor === anchorEl) {
      this.closeMenu(true);
      return;
    }
    this.closeMenu();
    this.renderMenu();
    this.menuAnchor = anchorEl;
    anchorEl.setAttribute('aria-expanded', 'true');
    this.menuEl.hidden = false;
    this.positionMenu();
    this.menuEl.querySelector('button')?.focus();
  }

  private positionMenu(): void {
    if (!this.menuAnchor) return;
    const bounds = this.menuAnchor.getBoundingClientRect();
    const gap = 6;
    const edge = 8;
    const mobileTabs = document.getElementById('mobileTabBar')?.getBoundingClientRect();
    const viewportBottom = mobileTabs?.height ? mobileTabs.top : window.innerHeight;
    const spaceAbove = bounds.top - gap - edge;
    const spaceBelow = viewportBottom - bounds.bottom - gap - edge;
    const openAbove = spaceBelow < this.menuEl.scrollHeight && spaceAbove > spaceBelow;
    this.menuEl.style.maxHeight = `${Math.max(0, openAbove ? spaceAbove : spaceBelow)}px`;
    this.menuEl.style.top = openAbove ? 'auto' : `${bounds.bottom + gap}px`;
    this.menuEl.style.bottom = openAbove ? `${window.innerHeight - bounds.top + gap}px` : 'auto';
  }

  public closeMenu(restoreFocus = false): void {
    const anchor = this.menuAnchor;
    this.menuAnchor = null;
    anchor?.setAttribute('aria-expanded', 'false');
    this.menuEl.hidden = true;
    if (restoreFocus) anchor?.focus();
  }

  private renderMenu(): void {
    const mapOnly = this.opts.isMapOnly();
    const itemsHtml = QUICK_TOOLS.map((it) => {
      const isAct = this.activePanelId === it.panelId && !this.drawerEl.hidden;
      return `<button type="button" data-qtool-id="${escapeHtml(it.panelId)}" ${isAct ? 'aria-current="true"' : ''}>${escapeHtml(it.label)}</button>`;
    }).join('');

    setTrustedHtml(
      this.menuEl,
      trustedHtml(
        `
        <div class="zupirus-quick-tools-grid">${itemsHtml}</div>
        <button type="button" data-qtool-fullgrid="1">${mapOnly ? 'Hiện tất cả bảng' : 'Quay về bản đồ'}</button>
        `,
        'QuickPanelDrawer menu',
      ),
    );
  }

  public async openPanel(panelId: string, anchor?: HTMLElement | null): Promise<void> {
    if (this.activePanelId === panelId && !this.drawerEl.hidden) {
      this.drawerEl.querySelector<HTMLButtonElement>('[data-qdrawer-close]')?.focus();
      return;
    }
    this.restorePanel?.();
    this.restorePanel = null;
    this.returnFocus = anchor ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const request = ++this.panelRequest;

    const meta = QUICK_TOOLS.find((t) => t.panelId === panelId);
    const title = meta?.label || panelId;

    this.drawerEl.hidden = false;
    this.activePanelId = panelId;
    setTrustedHtml(
      this.drawerEl,
      trustedHtml(
        `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:9px 14px;border-bottom:1px solid var(--border);background:var(--surface,rgba(128,128,128,0.06));flex-shrink:0;">
          <div id="zupirus-quick-drawer-title" style="font-size:12.5px;font-weight:700;color:var(--text);">${escapeHtml(title)}</div>
          <button type="button" data-qdrawer-close="1" style="padding:2px 8px;border-radius:4px;border:1px solid var(--border);background:transparent;color:var(--text);font-size:12px;font-weight:700;cursor:pointer;">✕ Đóng</button>
        </div>
        <div class="zupirus-quick-drawer-body" data-qdrawer-body="1">
          <div role="status" style="padding:24px;text-align:center;font-size:12px;color:var(--text-dim);">Đang tải dữ liệu bảng...</div>
        </div>
        `,
        'QuickPanelDrawer loading shell',
      ),
    );

    this.drawerEl.querySelector<HTMLButtonElement>('[data-qdrawer-close]')?.focus();
    const panel = await this.opts.resolvePanel(panelId).catch(() => null);
    if (request !== this.panelRequest) {
      if (panel && !panel.getElement().closest('.zupirus-quick-drawer')) this.opts.onAfterRestorePanel?.(panel);
      return;
    }

    const body = this.drawerEl.querySelector<HTMLElement>('[data-qdrawer-body]');
    if (!body) return;

    if (!panel) {
      setTrustedHtml(
        body,
        trustedHtml(
          `<div role="status" style="padding:20px;text-align:center;font-size:12px;color:var(--text-dim);">Không tải được bảng. Đóng bảng và thử lại.</div>`,
          'QuickPanelDrawer missing panel',
        ),
      );
      return;
    }

    const el = panel.getElement();
    const parent = el.parentNode;
    const nextSibling = el.nextSibling;
    const display = el.style.display;
    const wasHidden = el.classList.contains('hidden');
    this.restorePanel = () => {
      el.style.display = display;
      el.classList.toggle('hidden', wasHidden);
      if (parent) parent.insertBefore(el, nextSibling?.parentNode === parent ? nextSibling : null);
      else el.remove();
      this.opts.onAfterRestorePanel?.(panel);
    };

    el.style.display = '';
    el.classList.remove('hidden');
    body.replaceChildren(el);

    this.opts.onAfterMountPanel?.(panelId);
  }

  public closeDrawer(restoreFocus = true): void {
    this.panelRequest += 1;
    this.restorePanel?.();
    this.restorePanel = null;
    this.drawerEl.hidden = true;
    this.activePanelId = null;
    if (restoreFocus) this.returnFocus?.focus();
    this.returnFocus = null;
  }

  public destroy(): void {
    this.closeDrawer(false);
    this.closeMenu();
    document.removeEventListener('click', this.onDocClick);
    document.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('resize', this.onResize);
    this.drawerEl.remove();
    this.menuEl.remove();
  }
}
