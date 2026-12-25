import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch({ ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:process.env.O3_BROWSER_CHANNEL || 'msedge'}), headless:true });
  for (const mode of ['opens-without-handle', 'blocked']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    try {
      await page.addInitScript((mode) => {
        const open = window.open.bind(window);
        window.open = (...args) => {
          if (mode === 'opens-without-handle') open(...args);
          return null;
        };
      }, mode);
      const context = page.context();
      await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
      await page.getByRole('tab', { name: /Block Definition Diagram/ }).click();
      assert.equal(await page.getByLabel('Convert To').count(), 0);
      await page.getByRole('tab', { name: /State Machine Diagram/ }).click();
      await page.getByLabel('狀態機範例').selectOption({ label: 'rs-order-conversion.smd.json' });
      await page.getByRole('button', { name: 'Load Preset' }).click();
      await page.getByLabel('Convert To').selectOption('activity');
      const openButton = page.getByRole('button', { name: 'Open Converted Diagram' });
      const previewPage = mode === 'opens-without-handle'
        ? await Promise.all([context.waitForEvent('page'), openButton.click()]).then(([tab]) => tab)
        : await openButton.click().then(async () => {
          const fallback = page.getByRole('link', { name: '開啟轉換結果' });
          const [tab] = await Promise.all([context.waitForEvent('page'), fallback.click()]);
          return tab;
        });
      const rendered = previewPage.locator('svg[aria-label="Activity diagram canvas"]').getByText('Dispatch order', { exact: true });
      await rendered.first().waitFor();
      assert.match(await previewPage.title(), /Activity Diagram/);
      assert.equal(await page.getByRole('tab', { selected: true }).innerText(), 'State Machine Diagram\n狀態機圖');
      console.log('R&S preview passed:', mode);
    } finally {
      await page.context().close();
    }
  }
} finally {
  try { await browser?.close(); }
  finally { await new Promise((resolve) => server.httpServer.close(resolve)); }
}
