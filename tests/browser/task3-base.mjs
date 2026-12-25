import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer, preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const host = '127.0.0.1';
const workflow = await readFile(new URL('../../src/sequence/pretty/workflow.json', import.meta.url));
const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:process.env.O3_BROWSER_CHANNEL || 'msedge'}), headless:true });

async function checkWorkspace(server) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.route('**/activity-lib/hierarchy.js', async (route) => {
      const original = await route.fetch();
      // Read the Vite handshake in the classic hierarchy script before its UI loads.
      await route.fulfill({
        response: original,
        body: await original.text() + '\nwindow.task3ClassicProbe = window.AFIActivityHierarchy;',
      });
    });
    await page.goto('http://' + host + ':' + server.httpServer.address().port);
    const tab = (name) => page.getByRole('tab', { name });
    const workspace = page.locator('.workspace-slot:not([hidden])');
    const smartOpen = async (name, buffer) => page.locator('input[aria-label="Open File (Smart)"]').setInputFiles({
      name, buffer, mimeType: 'application/json',
    });
    const save = async (name = 'Save JSON') => {
      const [file] = await Promise.all([
        page.waitForEvent('download'), workspace.getByRole('button', { name, exact: true }).click(),
      ]);
      return readFile(await file.path());
    };

    const activity = tab(/^Activity Diagram/);
    await activity.click();
    const canvas = workspace.getByLabel('Activity diagram canvas');
    await canvas.locator('.hits').waitFor({ state: 'attached' });
    assert.deepEqual(await page.evaluate(() => ({
      protocolVersion: window.task3ClassicProbe.protocolVersion,
      status: window.task3ClassicProbe.status,
      methods: ['stageEdit', 'validate', 'projectView'].every(name => typeof window.task3ClassicProbe[name] === 'function'),
      same: window.task3ClassicProbe === window.AFIActivityHierarchy,
      frozen: Object.isFrozen(window.task3ClassicProbe),
    })), { protocolVersion: 1, status: 'ready', methods: true, same: true, frozen: true });
    await workspace.getByLabel('活動圖範例').selectOption('subactivity-nested');
    await canvas.locator('.hierarchy-frame').nth(2).waitFor();
    assert.equal(await canvas.locator('.hierarchy-frame').count(), 3);
    const fullActivity = JSON.parse(await save());
    const middle = canvas.locator('.hierarchy-hit[data-id="processing"]');
    const point = await middle.evaluate(frame => {
      const box = frame.getBoundingClientRect();
      for (const fraction of [0.2, 0.4, 0.6, 0.8]) {
        for (const [x, y] of [
          [box.left + box.width * fraction, box.top], [box.left, box.top + box.height * fraction],
        ]) {
          if (document.elementFromPoint(x, y) === frame) return { x, y };
        }
      }
      throw Error('Could not click the middle subactivity frame');
    });
    await page.mouse.click(point.x, point.y);
    const action = name => workspace.getByRole('button', { name, exact: true });
    await action('Collapse Subactivity').click();
    assert.equal(await canvas.locator('.hierarchy-frame').count(), 2);
    assert.deepEqual(await canvas.locator('.node-hit').evaluateAll(nodes => nodes.map(node => node.dataset.id)), ['A1']);
    assert.equal(await canvas.locator('.edge-hit').count(), 0);
    const collapsedActivity = JSON.parse(await save());
    delete collapsedActivity.meta.savedAt;
    delete fullActivity.meta.savedAt;
    // G/H now saves a presentation record on explicit hierarchy navigation.
    // Verify every new field, then compare every original document field.
    const camera=collapsedActivity.meta.navigationGH.camera;
    assert.ok([camera.x,camera.y,camera.k].every(Number.isFinite) && camera.k>0);
    assert.deepEqual(collapsedActivity, {
      ...fullActivity, meta: { ...fullActivity.meta, navigationGH: {
        camera, display:{rootId:null,depth:null,expansion:{processing:false}},
        external:true,level:null,modes:{},offsets:{},windows:{},
      }},
    });
    const exportSvg = (await save('Export SVG')).toString();
    assert.equal((exportSvg.match(/data-hierarchy="/g) ?? []).length, 3);
    const exportPng = await save('PNG');
    assert.deepEqual([...exportPng.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    await action('Focus Subactivity').click();
    assert.deepEqual(await canvas.locator('.node-hit').evaluateAll(nodes => nodes.map(node => node.dataset.id)),
      ['A2', 'A3', 'A4', 'A5']);
    assert.equal(await canvas.locator('.hierarchy-frame[data-hierarchy="payment-sequence"]').count(), 0);
    await action('Parent Subactivity').click();
    assert.equal(await canvas.locator('.hierarchy-frame').count(), 3);
    await action('Show All Subactivities').click();
    assert.equal(await action('Parent Subactivity').isDisabled(), true);
    assert.equal(await canvas.locator('.node-hit').count(), 5);

    await smartOpen('pretty-workflow.json', workflow);
    await workspace.locator('.combined-fragment').first().waitFor();
    const divider = workspace.locator('.uml-operand-divider line[stroke-dasharray="6 4"]').first();
    await divider.waitFor({ state: 'attached' });
    const sequenceJson = await save();
    const sequence = JSON.parse(sequenceJson);
    assert.ok(sequence.fragments.some((fragment) => fragment.parentId));
    assert.ok(sequence.fragments.some((fragment) => fragment.operands?.some((operand) => operand.guard)));
    await smartOpen('workflow-saved.json', sequenceJson);
    await workspace.getByText(/已原樣匯入循序圖存檔/).waitFor();
    const reopened = JSON.parse(await save());
    assert.deepEqual(reopened.fragments, sequence.fragments);
    assert.deepEqual(reopened.messages, sequence.messages);
    assert.deepEqual(reopened.lifelines, sequence.lifelines);

    const bdd = tab(/^Block Definition Diagram/);
    await bdd.click();
    await workspace.getByRole('button', { name: '＋ Block', exact: true }).click();
    await workspace.getByLabel('BDD 畫布').click({ position: { x: 300, y: 240 } });
    const block = workspace.locator('[data-bdd-block]');
    await block.waitFor();
    const bddJson = await save();
    assert.equal(JSON.parse(bddJson).blocks.length, 1);

    await activity.click();
    await canvas.locator('.hierarchy-frame').nth(2).waitFor();
    assert.equal(await canvas.locator('.hierarchy-frame').count(), 3);
    assert.equal(await page.evaluate(() => window.task3ClassicProbe === window.AFIActivityHierarchy), true);
    await smartOpen('bdd-saved.json', bddJson);
    await block.waitFor();
    assert.equal(await block.count(), 1);
    assert.equal(await bdd.getAttribute('aria-selected'), 'true');
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

try {
  const dev = await createServer({ server: { host, port: 0, open: false } });
  try {
    await dev.listen();
    await checkWorkspace(dev);
    console.log('PASS Task 3 dev: AD bridge, hierarchy view and export, nested SD round trip and BDD Smart Open.');
  } finally {
    await dev.close();
  }
  const production = await preview({ preview: { host, port: 0 } });
  try {
    await checkWorkspace(production);
    console.log('PASS Task 3 preview: AD bridge, hierarchy view and export, nested SD round trip and BDD Smart Open.');
  } finally {
    await new Promise((resolve) => production.httpServer.close(resolve));
  }
} finally {
  await browser.close();
}
