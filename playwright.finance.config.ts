import { defineConfig } from '@playwright/test';

const host = '127.0.0.1';
const port = 4491;
const baseURL = `http://${host}:${port}`;
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  testDir: './e2e',
  testMatch: 'finance-web.spec.ts',
  timeout: 45_000,
  use: {
    baseURL,
    browserName: 'chromium',
    launchOptions: executablePath ? { executablePath } : undefined,
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: `npm run dev -- --host ${host} --port ${port} --strictPort`,
    url: `${baseURL}/dashboard`,
    env: {
      VITE_E2E: '1',
      WM_E2E_OFFLINE: '1',
      VITE_CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from('clerk.zupirus.test$').toString('base64')}`,
    },
    reuseExistingServer: false,
  },
});
