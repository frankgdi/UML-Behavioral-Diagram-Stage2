// IBD final task (Groups Q / T / L): browser acceptance of the completed notation and the v1 import.
// Run with the dev server on port 5173:  npm run dev   then   node tests/integration/ibd-completion.browser.mjs
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
const out = 'test-evidence/ibd'; await mkdir(out, { recursive: true });
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH, headless: true });
const errors = [];
async function open() {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  page.on('pageerror', (e) => errors.push(e.message)); page.on('dialog', (d) => d.accept());
  page.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('/favicon.ico') && errors.push(m.text()));
  await page.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle' });
  return page;
}
const step = (s) => console.log('ok -', s);
const key = async (locator) => { await locator.focus(); await locator.press('Enter'); };
try {
  const page = await open();
  const ibd = page.getByRole('region', { name: 'Shared IBD workspace' });
  const canvas = ibd.getByLabel('Shared IBD canvas');
  const element = (name) => ibd.getByRole('button', { name });
  const background = async () => { await canvas.click({ position: { x: 6, y: 6 } }); };

  // BDD → internals of the selected block.
  await page.getByRole('tab', { name: /Block Definition Diagram/ }).click();
  await page.getByRole('button', { name: 'Open Library BDD' }).click();
  await page.getByRole('button', { name: 'Load Station example' }).click();
  await page.getByRole('button', { name: 'Open internal structure (IBD)' }).click();
  await element('Part left : Sensor').waitFor();
  step('the BDD opens the internal structure of the selected block');

  // Conjugation off and on again.
  await key(element(/^Port leftIn : ~SampleLink/));
  await ibd.getByLabel('Conjugated', { exact: true }).uncheck();
  await element(/^Port leftIn : SampleLink/).waitFor();
  await ibd.getByLabel('Conjugated', { exact: true }).check();
  await element(/^Port leftIn : ~SampleLink/).waitFor();
  step('conjugation can be cleared and set');

  // Port compartments.
  await ibd.getByLabel('Show flows').check();
  await canvas.getByText('in reading : Sample').waitFor();
  step('enlarged port shows effective flow directions');

  // Unnamed role; resizing; local type.
  await key(element('Part left : Sensor'));
  await ibd.getByLabel('Part name', { exact: true }).fill(''); await ibd.getByLabel('Part name', { exact: true }).press('Enter');
  await element('Part : Sensor').waitFor();
  const width = () => element(/^Part (left )?: \[?Sensor/).locator('rect').first().evaluate((r) => Number(r.getAttribute('width')));
  await ibd.getByLabel('Part width').fill('260'); await ibd.getByLabel('Part width').press('Enter');
  await page.waitForFunction(() => document.querySelector('[data-key="R1"] rect').getAttribute('width') === '260');
  const handle = await ibd.locator('.ibd-resize').boundingBox();
  await page.mouse.move(handle.x + 4, handle.y + 4); await page.mouse.down(); await page.mouse.move(handle.x + 44, handle.y + 34, { steps: 4 }); await page.mouse.up();
  assert.ok(await width() > 261, 'handle resizes the part');
  await ibd.getByLabel('Create local type').click();
  await element('Part : [Sensor]').waitFor();
  await ibd.getByLabel('Local value sampleRate').fill('100'); await ibd.getByLabel('Local value sampleRate').press('Tab');
  await ibd.getByLabel('Show values').check();
  await canvas.getByText('sampleRate : Frequency = 100 [Hz]').waitFor();
  await element('Part right : Sensor').waitFor();
  step('unnamed role, resize by field and handle, property-specific type with a local value');

  // A note on a connector, a bound reference, and dragging the connector's own label.
  await key(element('Connector IBD1::wire2'));
  await ibd.getByLabel('Connector name').fill('k2'); await ibd.getByLabel('Connector name').press('Enter');
  const label = canvas.locator('[data-label-of="#IBD1::wire2"]');
  const at = await label.boundingBox();
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2); await page.mouse.down(); await page.mouse.move(at.x + 5, at.y + 60, { steps: 5 }); await page.mouse.up();
  assert.ok((await label.boundingBox()).y > at.y + 30, 'label moved');
  await ibd.getByLabel('Note text').fill('max 5 m'); await ibd.getByLabel('Add note', { exact: true }).click();
  await element(/^Note max 5 m/).waitFor();
  await background();
  await ibd.getByLabel('Bound reference name').fill('main'); await ibd.getByLabel('Bound path').selectOption({ label: 'right' });
  await ibd.getByLabel('Add bound reference', { exact: true }).click();
  await element('Reference main : Sensor = right [1]').waitFor();
  step('connector label moves, note attached to a connector, bound reference');

  // Remove one interaction use: the declarations stay.
  await key(element('Part : [Sensor]'));
  await ibd.getByLabel('Remove use USE1').click();
  await ibd.getByText('No interaction uses.').waitFor();
  await ibd.getByText(/3 declared operations, 0 used/).waitFor();
  step('removing an interaction use keeps all three declared operations');
  await page.screenshot({ path: out + '/ibd-completed.png' });

  // Import a version 1 file and bind its names.
  await page.getByLabel('v1 IBD file').setInputFiles('examples/ibd/legacy-v1.json');
  await element('Part left : Sensor?').waitFor();
  const panel = ibd.getByRole('region', { name: 'Unresolved v1 names' });
  await panel.waitFor();
  await page.screenshot({ path: out + '/v1-import.png' });
  for (const [text, target] of [['Sensor — left', 'System::Sensor (same name)'], ['Sensor — right', 'System::Sensor (same name)'], ['Controller — control', 'System::Controller (same name)']]) {
    await ibd.getByLabel(`Declaration for ${text}`).selectOption({ label: target });
    await ibd.getByLabel(`Bind ${text}`).click();
  }
  await panel.waitFor({ state: 'detached' });
  assert.equal(await element(/^Port data : SampleLink/).count(), 2);
  assert.equal(await element(/^Connector/).count(), 2);
  step('v1 file imported; every name bound by an explicit choice');

  // Save the project, reopen it in a clean page, regenerate without geometry.
  const dl = page.waitForEvent('download'); await page.getByRole('button', { name: 'Save Project' }).click();
  await (await dl).saveAs(out + '/completed.json');
  const lib = JSON.parse(await readFile(out + '/completed.json', 'utf8')).diagrams['block-definition'];
  const imported = lib.ibdContexts.at(-1);
  assert.deepEqual(imported.connectors.map((c) => c.source.portPath[0]), ['P1', 'P1']);
  assert.equal(imported.legacyDocument.blockName, 'Field station');
  const fresh = await open();
  await fresh.locator('.app-header input[type=file]').setInputFiles(out + '/completed.json');
  await fresh.getByRole('tab', { name: /Internal Block Diagram/ }).click();
  const again = fresh.getByRole('region', { name: 'Shared IBD workspace' });
  await again.getByRole('button', { name: 'Part : [Sensor]' }).waitFor();
  await again.getByRole('button', { name: /^Note max 5 m/ }).waitFor();
  const names = async () => (await again.locator('svg [role=button]').evaluateAll((all) => all.map((e) => e.getAttribute('aria-label')))).sort();
  const before = await names();
  await again.getByRole('button', { name: 'Regenerate Layout' }).click();
  assert.deepEqual(await names(), before);
  step('reopened project regenerates the same structure without its geometry');

  assert.deepEqual(errors, []);
  console.log('PASS IBD completion in the integrated app');
} finally { await browser.close(); }
