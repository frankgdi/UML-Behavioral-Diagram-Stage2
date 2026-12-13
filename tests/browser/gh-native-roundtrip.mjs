// Apply the same persistence contract through the actual unified UI for every
// editor; compare the native geometry and topology, not identical file schemas.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { preview } from 'vite';
import { launchVerificationBrowser } from './support.mjs';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await launchVerificationBrowser();
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  const url = 'http://127.0.0.1:' + server.httpServer.address().port;
  const workspace = page.locator('.workspace-slot:not([hidden])');
  const editors = [
    { name: 'State Machine Diagram', format: 'state-machine-diagram', fields: ['nodes', 'edges', 'regions'] },
    { name: 'Activity Diagram', format: 'activity-diagram-layout', fields: ['nodes', 'edges', 'lanes', 'regions', 'notes', 'hierarchies'] },
    { name: 'Sequence Diagram', fields: ['lifelines', 'messages', 'fragments'] },
  ];
  const tab = editor => page.getByRole('tab', { name: new RegExp('^' + editor.name) });
  const saveJson = async () => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      workspace.getByRole('button', { name: 'Save JSON', exact: true }).click(),
    ]);
    const buffer = await readFile(await download.path());
    return { name: download.suggestedFilename(), buffer, json: JSON.parse(buffer) };
  };
  const snapshot = (editor, json) => Object.fromEntries(editor.fields.map(key => [key, json[key]]));
  await page.goto(url);
  const original = [];
  for (const editor of editors) {
    await tab(editor).click();
    if (editor.name === 'Activity Diagram') {
      await workspace.locator('#sample-select').selectOption('subactivity-nested');
      await workspace.locator('.hierarchy-frame').first().waitFor();
    }
    const before = await saveJson();
    if (editor.format) assert.equal(before.json.format, editor.format);
    if (editor.name === 'Activity Diagram') assert.equal(before.json.hierarchies.length, 3);
    for (const key of editor.fields.slice(0, 2)) assert.ok(Array.isArray(before.json[key]) && before.json[key].length, editor.name + ': ' + key);
    await workspace.getByRole('button', { name: 'Save to Browser', exact: true }).click();
    // The activity storage probes for the optional API asynchronously.
    await workspace.getByRole('button', { name: '開啟瀏覽器存檔', exact: true }).click();
    const open = workspace.getByRole('button', { name: '開啟', exact: true });
    await open.first().waitFor();
    assert.equal(await open.count(), 1, editor.name + ': one isolated browser entry');
    await open.click();
    await open.waitFor({ state: 'hidden' });
    original.push(before);
  }
  // Recreate all three workspaces; browser storage must survive reload.
  await page.reload();
  for (let i = 0; i < editors.length; i++) {
    const editor = editors[i];
    await tab(editor).click();
    await workspace.getByRole('button', { name: '開啟瀏覽器存檔', exact: true }).click();
    const open = workspace.getByRole('button', { name: '開啟', exact: true });
    await open.first().waitFor();
    assert.equal(await open.count(), 1, editor.name + ': persistence is isolated after reload');
    await open.click();
    await open.waitFor({ state: 'hidden' });
    const restored = await saveJson();
    assert.deepEqual(snapshot(editor, restored.json), snapshot(editor, original[i].json), editor.name + ': browser storage round trip');
    // Open the same file from a different active workspace. Smart Open selects
    // the correct tab and must not reinterpret the saved native coordinates.
    await tab(editors[(i + 1) % editors.length]).click();
    await page.locator('input[aria-label="Open File (Smart)"]').setInputFiles({
      name: original[i].name, buffer: original[i].buffer, mimeType: 'application/json',
    });
    await page.getByRole('tab', { name: new RegExp('^' + editor.name), selected: true }).waitFor();
    const smart = await saveJson();
    assert.deepEqual(snapshot(editor, smart.json), snapshot(editor, original[i].json), editor.name + ': Smart Open round trip');
    console.log('PASS', editor.name + ': browser storage survives reload; Smart Open preserves native document.');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}
