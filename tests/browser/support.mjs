import { chromium, firefox, webkit } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { preview } from 'vite';

// Use one explicit browser for the Node and Python Playwright suites.
// With no override, use Playwright's installed Chromium.
export async function launchVerificationBrowser() {
  const engine = process.env.GH_BROWSER || 'chromium';
  if (engine === 'firefox') return firefox.launch({ headless: true });
  if (engine === 'webkit') return webkit.launch({ headless: true });
  assert.equal(engine, 'chromium', 'Unknown GH_BROWSER');
  const executablePath = process.env.CHROME_PATH;
  const channel = process.env.O3_BROWSER_CHANNEL;
  return chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : channel ? { channel } : {}),
  });
}

// Full verification owns one production preview. Direct script invocations
// get a temporary server with exactly the same configuration.
export async function withPreview(run) {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
  try {
    return await run('http://127.0.0.1:' + server.httpServer.address().port + '/');
  } finally {
    await new Promise(resolve => server.httpServer.close(resolve));
  }
}

export async function browserSuite(run) {
  async function execute(url) {
    const browser = await launchVerificationBrowser();
    try {
      await run(browser, url);
    } finally {
      await browser.close();
    }
  }
  const url = process.env.GH_VERIFICATION_URL;
  if (!url) return withPreview(execute);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  return execute(url);
}

// Scope all actions to the visible editor. Register download listeners before
// clicking, including on fast local builds where the event fires immediately.
export function editorActions(page) {
  const workspace = page.locator('.workspace-slot:not([hidden])');
  const button = name => workspace.getByRole('button', { name, exact: true });
  const smart = (name, buffer) => page.locator('input[aria-label="Open File (Smart)"]')
    .setInputFiles({ name, buffer, mimeType: 'application/json' });
  async function download(action) {
    const [file] = await Promise.all([page.waitForEvent('download'), action()]);
    const path = await file.path();
    assert.ok(path);
    return { name: file.suggestedFilename(), buffer: await readFile(path) };
  }
  async function saveJson() {
    const file = await download(() => button('Save JSON').click());
    return { ...file, json: JSON.parse(file.buffer) };
  }
  async function reopenOnlyEntry(label) {
    await button('開啟瀏覽器存檔').click();
    const open = button('開啟');
    await open.first().waitFor();
    assert.equal(await open.count(), 1, label);
    await open.click();
    await open.waitFor({ state: 'hidden' });
  }
  return { workspace, button, smart, download, saveJson, reopenOnlyEntry };
}
