// Run npm run build first. Same optional browser tooling as stage2-regression.mjs.
import assert from 'node:assert/strict';
import { browserSuite, editorActions } from './support.mjs';

await browserSuite(async (browser, url) => {
  const context = await browser.newContext({ viewport: { width: 1500, height: 1100 }, acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.getByRole('tab', {name: /^Sequence Diagram/}).click();
  const { workspace, button, saveJson } = editorActions(page);
  await workspace.getByLabel('循序圖範例').selectOption({label:'8. Hierarchical Order Navigation (ref, alt, par)'});
  await button('Fit to View').click();
  const ref = page.locator('.dsd-reference[data-id="payment-ref"]').first();
  const alt = page.locator('.dsd-fragment[data-id="order-alt"]').first();
  const par = page.locator('.dsd-fragment[data-id="order-par"]').first();
  const svg = workspace.locator('.dsd-svg-canvas');
  const viewport = workspace.locator('.dsd-viewport');
  const openMenu = async frame => {
    const border = frame.locator('[data-frame-key]').first();
    const box = await border.boundingBox(); assert.ok(box);
    await page.mouse.click(box.x + box.width / 2, box.y + 1, { button: 'right' });
    await page.getByText('Interaction Display', {exact:true}).waitFor();
  };
  const command = async (frame, name) => { await openMenu(frame); await page.getByRole('button',{name,exact:true}).click(); };
  const mode = async (frame, expected) => assert.equal(await frame.getAttribute('data-display-mode'), expected);
  const save = async () => (await saveJson()).json;
  const initial=await save();
  await command(ref,'Collapse'); await mode(ref,'collapsed');
  await command(ref,'Expand Compactly'); await mode(ref,'compact');
  await command(ref,'Expand'); await mode(ref,'expanded');
  await command(ref,'Fade Contents'); await mode(ref,'faded');
  await command(ref,'Show Normally');
  await command(ref,'Hide Contents'); await mode(ref,'hidden');
  await command(ref,'Show Normally'); await mode(ref,'expanded');
  for(const [frame,operator] of [[par,'par'],[alt,'alt']]) {
    await command(frame,'Collapse'); await mode(frame,'collapsed');
    assert.equal(await frame.getAttribute('data-operator'),operator);
    await command(frame,'Expand');
  }
  const transform=await viewport.getAttribute('transform');
  await svg.focus(); await page.keyboard.press('1'); await mode(ref,'collapsed');
  await page.keyboard.press('2'); await mode(ref,'expanded');
  await page.keyboard.press('3'); await mode(page.locator('.dsd-reference[data-id="authorize-ref"]').first(),'expanded');
  assert.equal(await viewport.getAttribute('transform'),transform);
  await page.keyboard.press('Control+='); assert.notEqual(await viewport.getAttribute('transform'),transform);
  const b = await svg.boundingBox(); assert.ok(b);
  const beforeWheel = await viewport.getAttribute('transform');
  await page.mouse.move(b.x + b.width * .5, b.y + b.height * .5);
  await page.mouse.wheel(0,-120);
  await page.waitForFunction(previous => document.querySelector('.dsd-viewport').getAttribute('transform') !== previous, beforeWheel);
  const beforePan = await viewport.getAttribute('transform');
  // Fit leaves empty viewport space outside the diagram; drag there, not on a message.
  await button('Fit to View').click();
  const fitted = await viewport.getAttribute('transform');
  await page.mouse.move(b.x+b.width-10,b.y+b.height-10); await page.mouse.down();
  await page.mouse.move(b.x+b.width-65,b.y+b.height-65); await page.mouse.up();
  assert.notEqual(await viewport.getAttribute('transform'),fitted);
  assert.notEqual(beforePan,beforeWheel);
  await button('Fit to View').click();
  await openMenu(ref);
  const [child] = await Promise.all([context.waitForEvent('page'),page.getByRole('button',{name:'Open in New Window',exact:true}).click()]);
  await child.getByText('Referenced from: ProcessOrder',{exact:true}).waitFor();
  const toggle=child.getByLabel('Show External Context'); await toggle.uncheck();
  assert.equal(await child.getByText('Referenced from: ProcessOrder',{exact:true}).count(),0);
  await toggle.check();
  await child.locator('.sequence-workspace').getByRole('button',{name:'Save to Browser',exact:true}).click();
  await child.reload(); await child.getByText('Referenced from: ProcessOrder',{exact:true}).waitFor();
  await child.close();
  const after=await save(); for(const field of ['lifelines','messages','fragments','references','interactionDefinitions']) assert.deepEqual(after[field],initial[field]);
  await button('Save to Browser').click(); await page.reload();
  await page.getByRole('tab',{name:/^Sequence Diagram/}).click();
  await workspace.getByLabel('循序圖範例').selectOption({label:'8. Hierarchical Order Navigation (ref, alt, par)'});
  assert.equal((await save()).navigation.depth,after.navigation.depth);
  // Tab switching must not leave a Sequence context menu active over another editor.
  await button('Fit to View').click(); await openMenu(ref); await page.getByRole('tab',{name:/^State Machine Diagram/}).click();
  assert.equal(await page.locator('.dsd-context-menu:visible').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Sequence navigation browser acceptance passed.');
});
