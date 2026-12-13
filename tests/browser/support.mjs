import { chromium } from 'playwright-core';

// Use one explicit browser for the Node and Python Playwright suites.
// With no override, use Playwright's installed Chromium.
export async function launchVerificationBrowser() {
  const executablePath = process.env.CHROME_PATH;
  const channel = process.env.O3_BROWSER_CHANNEL;
  return chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : channel ? { channel } : {}),
  });
}
