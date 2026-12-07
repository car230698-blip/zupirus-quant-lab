import { expect, test } from '@playwright/test';

const releaseAt = new Date(Date.now() + 3_600_000).toISOString();
const event = {
  title: 'Quyết định lãi suất FOMC',
  country: 'US',
  date: releaseAt.slice(0, 10),
  timestamp: releaseAt,
  impact: 'high',
  precision: 'instant',
};

test('Vite routes Finance requests to the same API handlers', async ({ request }) => {
  const pulse = await request.get('/api/market-pulse');
  expect([200, 503]).toContain(pulse.status());
  expect(await pulse.json()).toHaveProperty('tickers');

  const chat = await request.post('/api/zupirus-ai-chat', {
    headers: { Origin: new URL(pulse.url()).origin },
    data: { messages: [] },
  });
  expect(chat.status()).toBe(400);
  expect(await chat.json()).toEqual({ error: 'empty_messages' });
});

test('Finance calendar distinguishes a source outage from an empty schedule', async ({ page, baseURL }) => {
  let calendarStatus = 'unavailable';
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === '/api/market-pulse') {
      return route.fulfill({ json: {
        status: 'partial',
        tickers: [{
          id: 'XAUUSD', symbol: 'XAUUSD', label: 'XAU/USD', price: 2081,
          panelId: 'gold-intelligence', source: 'Nguồn kiểm thử',
        }],
        upcomingEvents: [],
        nextEvent: null,
        calendarStatus,
      } });
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: {} });
    return route.continue();
  });

  await page.goto('/dashboard');
  const calendar = page.locator('[data-finance-view="calendar"]');
  await calendar.click();
  await expect(page.getByText('Lịch kinh tế đang gián đoạn')).toBeVisible();

  calendarStatus = 'ok';
  await page.reload();
  await calendar.click();
  await expect(page.getByText('Chưa có sự kiện sắp tới')).toBeVisible();
});

test('Finance guests can dismiss the dashboard tab limit without signing in', async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    const tabs = ['tab-1', 'tab-2', 'tab-3'].map((id) => ({
      id, name: id, panelSettings: {}, panelOrder: [], bottomSet: [],
    }));
    localStorage.setItem('wm_show_panels', '1');
    localStorage.setItem('worldmonitor-tabs-v1:finance', JSON.stringify({ activeTabId: tabs[0]!.id, tabs }));
  });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (url.pathname === '/api/product-catalog') {
      return route.fulfill({ json: { tiers: [{ id: 'pro_business' }] } });
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: {} });
    return route.continue();
  });

  await page.goto('/dashboard');
  const addTab = page.locator('.dashboard-tab-add');
  await expect(addTab).toHaveAccessibleName(/locked/i);
  await addTab.click();
  const notice = page.locator('.tab-cap-notice');
  await expect(notice).toContainText('limit of 3 dashboard tabs');
  await expect(notice.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
  await notice.getByRole('button', { name: 'Close' }).click();
  await expect(notice).toHaveCount(0);
  await expect(addTab).toBeFocused();
  await expect(page.locator('.dashboard-tablist [role="tab"]')).toHaveCount(3);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`Finance navigation and AI at ${viewport.width} × ${viewport.height}`, async ({ page, baseURL }) => {
    await page.setViewportSize(viewport);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const questions: string[] = [];
    const clerkRequests: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).hostname === 'clerk.zupirus.test') clerkRequests.push(request.url());
    });
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== baseURL) return route.abort();
      if (url.pathname === '/api/market-pulse') {
        return route.fulfill({ json: {
          status: 'partial',
          tickers: [{
            id: 'XAUUSD', symbol: 'XAUUSD', label: 'XAU/USD', price: 2081, changePct: 0.55,
            panelId: 'gold-intelligence', asOf: '2026-12-04T18:00:00.000Z', stale: true, source: 'Nguồn kiểm thử',
          }],
          nextEvent: event,
          upcomingEvents: [event],
        } });
      }
      if (url.pathname === '/api/zupirus-ai-chat') {
        questions.push(route.request().postDataJSON().messages.at(-1).content);
        return route.fulfill({ json: {
          reply: 'Tóm tắt thị trường từ dữ liệu kiểm thử.',
          actions: [{ type: 'open_quick_panel', panelId: 'gold-intelligence', label: 'Mở thông tin vàng' }],
          snapshotSources: 1,
          snapshotStatus: 'partial',
        } });
      }
      if (url.pathname === '/api/product-catalog') {
        return route.fulfill({ json: { tiers: [{ id: 'pro_business' }] } });
      }
      if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 503, json: {} });
      return route.continue();
    });

    await page.goto('/dashboard');
    const market = page.locator('[data-finance-view="market"]');
    const calendar = page.locator('[data-finance-view="calendar"]');
    const map = page.locator('[data-finance-view="map"]');
    const drawer = page.locator('.zupirus-quick-drawer');
    const openPanel = page.locator('[data-finance-open-panel]');

    await expect(map).toBeVisible();
    await expect(page).toHaveURL((url) => url.origin === baseURL && url.pathname === '/dashboard');
    await expect(page.locator('.auth-header-widget, .cl-modal')).toHaveCount(0);
    if (viewport.width < 768) {
      await expect(page.locator('#mobileMenu')).toHaveAttribute('inert', '');
      await expect(page.locator('#regionBottomSheet')).toHaveAttribute('inert', '');
      await page.locator('[data-mobile-tab="more"]').click();
      await expect(page.locator('#mobileMenu')).not.toHaveAttribute('inert');
      await expect(page.locator('#mobileMenu a[href$="/pro#pricing"]')).toHaveCount(0);
      await expect(page.locator('#mobileAuthFallback')).toHaveCount(0);
      await page.locator('#mobileMenuSettings').click();
    } else {
      await page.locator('#unifiedSettingsBtn').click();
    }
    await expect(page.locator('[data-settings-home]')).toBeVisible();
    await expect(page.locator('[data-settings-nav="display"]')).toBeVisible();
    await expect(page.locator('[data-settings-signin], [data-settings-nav="account"]')).toHaveCount(0);
    await page.locator('[data-settings-nav="ai"]').click();
    await expect(page.locator('#us-cloud-label')).toBeVisible();
    await expect(page.locator('.ai-flow-cta-link, .export-locked-cta')).toHaveCount(0);
    await page.locator('.unified-settings-close').click();
    if (viewport.width < 768) await expect(page.locator('#mobileMenu')).toHaveAttribute('inert', '');
    await expect(page.locator('#footerDownloadMount, .site-footer-download-link')).toHaveCount(0);
    await market.click();
    const gold = page.locator('[data-pulse-panel="gold-intelligence"]');
    await expect(gold).toBeVisible();
    await gold.focus();
    await page.keyboard.press('Enter');
    await expect(openPanel).toBeVisible();
    await expect(page.getByText('Nguồn kiểm thử', { exact: false }).last()).toBeVisible();
    await openPanel.click();
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute('data-reload-policy', 'blocking');
    await page.locator('[data-qdrawer-close]').click();
    await expect(drawer).toBeHidden();

    await calendar.click();
    await expect(page.getByText(event.title, { exact: false }).last()).toBeVisible();
    await page.locator('[data-finance-open-calendar]').click();
    await expect(drawer).toBeVisible();
    await page.locator('[data-qdrawer-close]').click();
    await map.click();

    await page.locator('[data-zchat-toggle]').click();
    await expect(page.locator('.zupirus-chat-card')).toHaveAttribute('data-reload-policy', 'blocking');
    await page.locator('[data-zchat-input]').fill('Phân tích vàng');
    await page.locator('[data-zchat-send]').click();
    const suggestion = page.locator('[data-zchat-act-msg]').first();
    await expect(suggestion).toBeVisible();
    await expect(drawer).toBeHidden();
    await suggestion.click();
    await expect(drawer).toBeVisible();
    expect(questions).toEqual(['Phân tích vàng']);
    expect(clerkRequests).toEqual([]);
    expect(errors).toEqual([]);
  });
}
