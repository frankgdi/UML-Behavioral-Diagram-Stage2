// Apply the same persistence contract through the actual unified UI for every
// editor; compare the native geometry and topology, not identical file schemas.
import assert from 'node:assert/strict';
import { browserSuite, editorActions } from './support.mjs';

await browserSuite(async (browser, url) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('dialog', (dialog) => dialog.accept());
  const { workspace, saveJson, smart: smartOpen, reopenOnlyEntry } = editorActions(page);
  const editors = [
    {
      name: 'State Machine Diagram',
      shapes: 'svg.diagram-canvas [data-node-id]',
      format: 'state-machine-diagram',
      fields: ['nodes', 'edges', 'regions'],
    },
    {
      name: 'Activity Diagram',
      shapes: '#canvas .node-hit',
      format: 'activity-diagram-layout',
      fields: ['nodes', 'edges', 'lanes', 'regions', 'notes', 'hierarchies'],
    },
    {
      name: 'Sequence Diagram',
      shapes: '.dsd-svg-canvas .dsd-reference, .dsd-svg-canvas .dsd-fragment',
      fields: ['lifelines', 'messages', 'fragments', 'references', 'interactionDefinitions', 'navigation'],
    },
  ];
  const tab = (editor) => page.getByRole('tab', { name: new RegExp('^' + editor.name) });
  const snapshot = (editor, json) => Object.fromEntries(editor.fields.map((key) => [key, json[key]]));
  // Compare rendered SVG geometry in document space, not screenshots tied
  // to a particular monitor, font rasterizer, pan offset or zoom level.
  async function renderedGeometry(editor) {
    const shapes = workspace.locator(editor.shapes);
    await shapes.first().waitFor({ state: 'attached' });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const boxes = await shapes.evaluateAll((elements) =>
      elements.map((element) => {
        const { x, y, width, height } = element.getBBox();
        return [
          element.dataset.nodeId || element.dataset.id,
          element.getAttribute('transform'),
          ...[x, y, width, height].map((n) => Math.round(n * 100) / 100),
        ];
      }),
    );
    assert.ok(
      boxes.length && boxes.every((box) => box[4] > 0 && box[5] > 0),
      editor.name + ': visible geometry',
    );
    return boxes;
  }
  // Force a different visible document before each restore. Merely switching
  // tabs or closing the saved-entry dialog must never satisfy the contract.
  async function replaceDocument(editor, originalGeometry) {
    if (editor.name === 'Activity Diagram') {
      await workspace.locator('#sample-select').selectOption('small');
      await workspace.locator('.hierarchy-frame').first().waitFor({ state: 'detached' });
    } else if (editor.name === 'Sequence Diagram') {
      await workspace.getByLabel('循序圖範例').selectOption({ index: 0 });
      await workspace.locator('.dsd-reference[data-id="payment-ref"]').first().waitFor({ state: 'detached' });
    } else {
      await workspace.getByLabel('狀態機範例').selectOption({ label: 'rs-order-conversion.smd.json' });
      await workspace.getByRole('button', { name: 'Load Preset' }).click();
      await workspace.getByText('Dispatch order', { exact: true }).first().waitFor();
    }
    // Inspect the visible state directly. A second JSON export here would
    // test the exporter rather than the precondition and burst downloads.
    const currentIds = await workspace.locator(editor.shapes).evaluateAll(elements =>
      elements.map(element => element.dataset.nodeId || element.dataset.id),
    );
    assert.notDeepEqual(currentIds, originalGeometry.map(box => box[0]), editor.name + ': distinct precondition');
  }
  await page.goto(url);
  const original = [];
  for (const editor of editors) {
    await tab(editor).click();
    if (editor.name === 'Activity Diagram') {
      await workspace.locator('#sample-select').selectOption('subactivity-nested');
      await workspace.locator('.hierarchy-frame').first().waitFor();
    }
    if (editor.name === 'Sequence Diagram') {
      await workspace
        .getByLabel('循序圖範例')
        .selectOption({ label: '8. Hierarchical Order Navigation (ref, alt, par)' });
      await workspace.locator('.dsd-reference[data-id="payment-ref"]').first().waitFor();
    }
    const before = await saveJson();
    before.geometry = await renderedGeometry(editor);
    if (editor.name === 'Sequence Diagram')
      assert.ok(before.json.navigation && before.json.references.length);
    if (editor.format) assert.equal(before.json.format, editor.format);
    if (editor.name === 'Activity Diagram') assert.equal(before.json.hierarchies.length, 3);
    for (const key of editor.fields.slice(0, 2))
      assert.ok(Array.isArray(before.json[key]) && before.json[key].length, editor.name + ': ' + key);
    await workspace.getByRole('button', { name: 'Save to Browser', exact: true }).click();
    // The activity storage probes for the optional API asynchronously.
    await reopenOnlyEntry(editor.name + ': one isolated browser entry');
    original.push(before);
  }
  // Recreate all three workspaces; browser storage must survive reload.
  await page.reload();
  for (let i = 0; i < editors.length; i++) {
    const editor = editors[i];
    await tab(editor).click();
    await replaceDocument(editor, original[i].geometry);
    await reopenOnlyEntry(editor.name + ': persistence is isolated after reload');
    const restored = await saveJson();
    assert.deepEqual(
      snapshot(editor, restored.json),
      snapshot(editor, original[i].json),
      editor.name + ': browser storage round trip',
    );
    assert.deepEqual(await renderedGeometry(editor), original[i].geometry, editor.name + ': restored SVG');
    // Open the same file from a different active workspace. Smart Open selects
    // the correct tab and must not reinterpret the saved native coordinates.
    await replaceDocument(editor, original[i].geometry);
    await tab(editors[(i + 1) % editors.length]).click();
    await smartOpen(original[i].name, original[i].buffer);
    await page.getByRole('tab', { name: new RegExp('^' + editor.name), selected: true }).waitFor();
    const smart = await saveJson();
    assert.deepEqual(
      snapshot(editor, smart.json),
      snapshot(editor, original[i].json),
      editor.name + ': Smart Open round trip',
    );
    assert.deepEqual(await renderedGeometry(editor), original[i].geometry, editor.name + ': imported SVG');
    console.log(
      'PASS',
      editor.name + ': browser storage survives reload; Smart Open preserves native document.',
    );
  }
  assert.deepEqual(errors, []);
});
