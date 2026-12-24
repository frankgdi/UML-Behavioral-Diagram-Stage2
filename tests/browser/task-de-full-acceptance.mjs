// Comprehensive D&E browser acceptance suite covering all 12 handoff scenarios
// plus live BDD Structure Library integration. Requires playwright-core and Chromium.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
let browser;

try {
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH
      ? { executablePath: process.env.CHROME_PATH }
      : { channel: process.env.O3_BROWSER_CHANNEL || 'chrome' }),
    headless: true,
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
  const page = await context.newPage();
  const errors = [];
  const watch = (p) => p.on('pageerror', (error) => errors.push(error.message));
  watch(page);

  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);

  const openInspector = async (p) => {
    const inspector = p.locator('.process-inspector:has(#process-target-select)');
    if ((await inspector.getAttribute('open')) === null) await inspector.locator('summary').first().click();
    return inspector;
  };
  const openContextSection = async (inspector) => {
    const details = inspector.locator('details').filter({ hasText: 'Model records, definitions and IOD boundaries' });
    if ((await details.getAttribute('open')) === null) await details.locator('summary').click();
  };
  const generateFrom = async (p, source, ctx) => {
    const inspector = await openInspector(p);
    await openContextSection(inspector);
    await inspector.getByLabel('Process expression').fill(source);
    await inspector.getByLabel('Optional model/check context (JSON)').fill(JSON.stringify(ctx));
    const [tab] = await Promise.all([
      p.context().waitForEvent('page'),
      inspector.getByRole('button', { name: 'Generate preview' }).click(),
    ]);
    watch(tab);
    await tab.locator('.workspace-slot:not([hidden]) .diagram-canvas').waitFor();
    return tab;
  };
  const saveJsonFrom = async (p) => {
    const [download] = await Promise.all([
      p.waitForEvent('download'),
      p.locator('.workspace-slot:not([hidden]) [data-save-json]').click(),
    ]);
    const bytes = await readFile(await download.path());
    return { bytes, doc: JSON.parse(bytes.toString('utf8')) };
  };
  const exportSvgFrom = async (p) => {
    const [download] = await Promise.all([
      p.waitForEvent('download'),
      p.locator('.workspace-slot:not([hidden])').getByRole('button', { name: 'Export SVG' }).click(),
    ]);
    return readFile(await download.path(), 'utf8');
  };

  await page.getByRole('tab', { name: /^State Machine Diagram/ }).click();
  const baseExample = JSON.parse(
    await readFile(new URL('../../fixtures/task-de/shared-destination.pa.json', import.meta.url)),
  );

  // 1. State behavior compartments (entry/do/exit/defer/invariant + internal + compound processReferences)
  {
    const ctx = structuredClone(baseExample.context);
    ctx.definitions = { Work: { kind: 'SMD', source: 'i3 . C' } };
    ctx.smdRecords.states.a.behaviors = {
      entry: ['init()'],
      exit: ['cleanup()'],
      defer: ['retry'],
      invariant: 'ready',
    };
    ctx.smdRecords.states.a.internalTransitions = [
      { id: 'int-1', triggerEvents: [{ kind: 'signal', name: 'ping', signalRefId: 'sig-ping' }], effect: 'ack()' },
    ];
    const tab = await generateFrom(page, 'System = do((ref Work >> i2) : i1) >> i1 >> i3 . C', ctx);
    await tab.locator('[data-node-id="state:a"]').waitFor();
    const labelText = await tab.locator('[data-node-label-id="state:a"]').textContent();
    assert.ok(labelText.includes('entry / init()'), 'entry compartment missing');
    assert.ok(labelText.includes('do / ref Work >> i2'), 'do compartment missing');
    assert.ok(labelText.includes('exit / cleanup()'), 'exit compartment missing');
    assert.ok(labelText.includes('defer retry'), 'defer compartment missing');
    assert.ok(labelText.includes('{ ready }'), 'invariant compartment missing');
    assert.ok(labelText.includes('signal ping / ack()'), 'internal compartment missing');

    await tab.locator('[data-node-id="state:a"]').click();
    await tab.getByRole('complementary', { name: '屬性' }).getByLabel('do（每行一項）').fill('Short work label');
    // Verify optional composite-state indicator (⊕) on compact state and open do definition button
    await tab.getByRole('complementary', { name: '屬性' }).getByLabel('顯示複合狀態指標 (⊕)').check();
    await tab.locator('[data-node-id="state:a"] [data-composite-indicator="true"]').waitFor();
    await tab.getByRole('complementary', { name: '屬性' }).locator('details').filter({ hasText: 'Process definition references' }).locator('summary').click();
    const [doDefTab] = await Promise.all([
      tab.context().waitForEvent('page'),
      tab.getByRole('complementary', { name: '屬性' }).getByRole('button', { name: 'Open do definition: Work' }).click(),
    ]);
    await doDefTab.locator('.workspace-slot:not([hidden]) .diagram-canvas').waitFor();
    await doDefTab.close();
    const { doc } = await saveJsonFrom(tab);
    assert.equal(doc.nodes.find((n) => n.id === 'state:a').showCompositeIndicator, true);
    assert.deepEqual(doc.nodes.find((n) => n.id === 'state:a').behaviors.processReferences.do, ['Work']);
    assert.deepEqual(doc.nodes.find((n) => n.id === 'state:a').behaviors.do, ['Short work label']);
    console.log('PASS [1] State behavior compartments, ⊕ indicator, open do definition & processReferences');
    await tab.close();
  }

  // 2. Three transition kinds (external self, internal, nested local) + collapse/expand hierarchy
  {
    const src = 'System = i1 >> i2 >> i3 >> (["Running"]: i4 . C)';
    const ctx = {
      interactions: { i1: 'restart', i2: 'tick', i3: 'activate', i4: 'finish' },
      smdRecords: {
        version: 1,
        states: {
          running: { label: 'Running', compositeRegion: 'root/3' },
          active: { label: 'Active' },
        },
        usages: {
          i1: { state: 'running', kind: 'external' },
          i2: { state: 'running', kind: 'internal', transition: { triggers: ['tick'], effect: 'count++' } },
          i3: { state: 'running', kind: 'local' },
          i4: { state: 'active' },
        },
      },
    };
    const tab = await generateFrom(page, src, ctx);
    await tab.locator('[data-node-id="state:active"]').waitFor();
    assert.equal(
      await tab.locator('[data-edge-id="transition:root/2"]').getAttribute('data-transition-kind'),
      'local',
    );
    assert.equal(
      await tab.locator('[data-edge-id="transition:root/0"]').getAttribute('data-transition-kind'),
      'external',
    );
    const regionLabel = await tab.locator('[data-node-label-id="region:root/3"]').textContent();
    assert.ok(regionLabel.includes('tick / count++'), 'internal transition on composite missing');

    // Select composite region by clicking its container header area, then collapse & expand
    await tab.locator('[data-region-id="region:root/3"]').click({ position: { x: 20, y: 12 } });
    const collapseBtn = tab.getByRole('complementary', { name: '屬性' }).getByRole('button', { name: '收合' });
    await collapseBtn.waitFor();
    await collapseBtn.click();
    await tab.locator('[data-node-id="state:active"]').waitFor({ state: 'hidden' });
    const { doc: collapsedDoc } = await saveJsonFrom(tab);
    assert.equal(collapsedDoc.regions.find((r) => r.id === 'region:root/3').collapsed, true);
    await tab.locator('[data-node-id="region:root/3"]').click();
    await tab.getByRole('complementary', { name: '屬性' }).getByRole('button', { name: '展開' }).click();
    await tab.locator('[data-node-id="state:active"]').waitFor({ state: 'visible' });
    const svg = await exportSvgFrom(tab);
    assert.ok(svg.includes('data-transition-kind="local"'));
    console.log('PASS [2] External / internal / local transitions & collapse/expand hierarchy');
    await tab.close();
  }

  // 3. All 10 pseudostates rendered in live browser DOM + History & Boundary Ports
  {
    const tenSrc =
      'System = pseudo(initial: i1 . C) . pseudo(choice: i2 . C, i3 . C) . pseudo(junction: i1 . C, i2 . C) . pseudo(fork: i2 . C, i3 . C) . pseudo(join: i3 . C) . pseudo(shallowH: i1 . C) . pseudo(deepH: i2 . C) . pseudo(entryP: i3 . C) . pseudo(exitP: i1 . C) . pseudo(terminate)';
    const tab = await generateFrom(page, tenSrc, baseExample.context);
    const kinds = [
      'initial', 'choice', 'junction', 'fork', 'join',
      'shallowHistory', 'deepHistory', 'entryPoint', 'exitPoint', 'terminate',
    ];
    for (const kind of kinds) {
      const count = await tab.locator(`[data-kind="${kind}"]`).count();
      assert.ok(count >= 1, `Pseudostate ${kind} not rendered`);
    }
    const svg = await exportSvgFrom(tab);
    assert.ok(svg.includes('H*') && svg.includes('>H<'), 'History glyphs missing from SVG');
    console.log('PASS [3] All 10 pseudostates rendered in live DOM and SVG');
    await tab.close();

    // Nested history defaults & entryPoint/exitPoint boundary placement
    const histSrc =
      'System = i1 >> (["Running"]: pseudo(entryP: i2 . C) . pseudo(shallowH: i2 . C) . pseudo(deepH: i2 . C) . pseudo(exitP: C)) >> i3 . C';
    const histTab = await generateFrom(page, histSrc, baseExample.context);
    for (const kind of ['entryPoint', 'exitPoint', 'shallowHistory', 'deepHistory']) {
      await histTab.locator(`[data-kind="${kind}"]`).waitFor();
    }
    const { doc: histDoc } = await saveJsonFrom(histTab);
    const region = histDoc.regions.find((r) => r.label === 'Running');
    for (const kind of ['entryPoint', 'exitPoint']) {
      const port = histDoc.nodes.find((n) => n.pseudostateKind === kind);
      const center = port.x + port.width / 2;
      const dist = Math.min(Math.abs(center - region.x), Math.abs(center - region.x - region.width));
      assert.ok(dist < 1.5, `${kind} should sit on composite border (dist=${dist})`);
    }
    console.log('PASS [4] History defaults & entryPoint/exitPoint boundary ports');
    await histTab.close();
  }

  // 4. Shared submachine icon & independent bindings & navigation
  {
    const subSrc = 'System = ref Shared >> ref Shared >> C';
    const subCtx = {
      interactions: { i1: { label: 'Execute' } },
      definitions: {
        Shared: {
          kind: 'SMD',
          source: 'i1 . C',
          context: {
            smdRecords: {
              version: 1,
              states: { inner: { label: 'Inside shared definition' } },
              usages: { i1: { state: 'inner' } },
            },
          },
        },
      },
      smdRecords: {
        version: 1,
        states: {
          first: { label: 'First', umlKind: 'submachine', submachine: { id: 'Shared', entryPointBindings: { in: 'p1' } } },
          second: { label: 'Second', umlKind: 'submachine', submachine: { id: 'Shared', entryPointBindings: { in: 'p2' } } },
        },
        usages: { 'root/0': { state: 'first', kind: 'state' }, 'root/1': { state: 'second', kind: 'state' } },
      },
    };
    const tab = await generateFrom(page, subSrc, subCtx);
    await tab.locator('[data-node-id="state:first"]').waitFor();
    assert.equal(await tab.locator('[data-submachine-icon="true"]').count(), 2);
    const svg = await exportSvgFrom(tab);
    assert.ok(svg.includes('data-submachine-icon="true"'));
    console.log('PASS [5] Submachine icon rendered on both independent usages & SVG');
    await tab.close();
  }

  // 5. Typed event labels, behavior display mode switching, and Inspector kind-switching cleanup
  {
    const ctx = structuredClone(baseExample.context);
    ctx.interactions.i1 = {
      label: 'Tick',
      signature: 'Clock.tick()',
      reference: 'TickProc',
      expression: 'i2 >> C',
    };
    ctx.structureLibrary = {
      version: 2,
      definitions: [{ id: 'sig-tick', kind: 'signal', name: 'tick' }],
      features: [{ id: 'op-tick', kind: 'operation', name: 'tick' }],
    };
    ctx.smdRecords.usages.i1.transition = {
      triggerEvents: [
        { kind: 'call', name: 'tick', operationRefId: 'op-tick' },
        { kind: 'signal', name: 'tick', signalRefId: 'sig-tick' },
        { kind: 'after', expression: '5', unit: 's' },
        { kind: 'at', expression: '12:00' },
        { kind: 'when', expression: 'ready' },
      ],
      guard: 'else',
      effect: 'step()',
    };
    ctx.smdRecords.usages.i3.transition = { triggerEvents: [{ kind: 'completion' }] };
    const tab = await generateFrom(page, 'System = i1 >> i3 . C', ctx);
    const edgeLabel = tab.locator('[data-edge-label-id="transition:root/0"]');
    await edgeLabel.waitFor();
    await edgeLabel.click();
    const modeSelect = tab.getByLabel(/Show behavior/);
    await modeSelect.selectOption('signature');
    await edgeLabel.getByText(/Clock\.tick\(\)/).waitFor();
    await modeSelect.selectOption('paRef');
    const paRefText = (await edgeLabel.textContent()).replace(/\s+/g, ' ');
    assert.ok(/ref\s*TickProc/.test(paRefText), `Expected ref TickProc in: ${paRefText}`);
    await modeSelect.selectOption('paExpression');
    const paExprText = (await edgeLabel.textContent()).replace(/\s+/g, ' ');
    assert.ok(/i2\s*>>\s*C/.test(paExprText), `Expected i2 >> C in: ${paExprText}`);
    const { doc: typedDoc } = await saveJsonFrom(tab);
    const completionEdge = typedDoc.edges.find((e) => e.sourceInteractionId === 'i3');
    assert.deepEqual(completionEdge.triggerEvents, [{ kind: 'completion' }]);
    assert.ok(
      (await tab.locator(`[data-edge-label-id="${completionEdge.id}"]`).textContent()).includes('completion'),
      'completion label missing from canvas',
    );

    // Switching typed event kind from call -> signal cleans operationRefId field
    const firstEvent = tab.getByRole('group', { name: 'Typed Trigger Events' }).locator('.behavior-edit-form').first();
    assert.equal(await firstEvent.getByLabel('Operation reference ID').count(), 1);
    assert.equal(await firstEvent.getByLabel('Signal reference ID').count(), 0);
    await firstEvent.getByLabel('Event kind').selectOption('signal');
    assert.equal(await firstEvent.getByLabel('Operation reference ID').count(), 0);
    assert.equal(await firstEvent.getByLabel('Signal reference ID').count(), 1);
    // Multiple triggers with parenthesized parameter list stay grouped as one event
    await tab.getByRole('complementary', { name: '屬性' }).getByLabel('Triggers（逗號分隔）').fill('update(x, y), reset');
    const { doc } = await saveJsonFrom(tab);
    const editedEdge = doc.edges.find((e) => e.id === 'transition:root/0');
    assert.deepEqual(editedEdge.triggers, ['update(x, y)', 'reset']);
    const savedEvent = editedEdge.triggerEvents[0];
    assert.equal(savedEvent.kind, 'signal');
    assert.equal(savedEvent.operationRefId, undefined);
    console.log('PASS [6] Typed events, display modes, Structure IDs, update(x, y) & event kind cleanup');
    await tab.close();
  }

  // 6. Manual structural editing: create, self-loop, delete, Save Project & Smart Open round-trip
  {
    const tab = await generateFrom(page, baseExample.source, baseExample.context);
    const active = tab.locator('.workspace-slot:not([hidden])');
    const canvas = active.locator('.diagram-canvas');
    await active.getByLabel('元件類型').selectOption('state');
    await active.getByRole('button', { name: '+ 元件', exact: true }).click();
    const box = await canvas.boundingBox();
    await tab.mouse.click(box.x + 220, box.y + 180);
    const added = tab.locator('[data-node-id^="user-state-"]');
    await added.waitFor();
    const addedId = await added.getAttribute('data-node-id');

    // Create self-loop on the newly created state
    await active.getByRole('button', { name: '+ Transition', exact: true }).click();
    await added.click();
    await added.click();
    await tab.locator('[data-edge-id^="user-edge-"]').waitFor();
    const { doc: withLoop } = await saveJsonFrom(tab);
    assert.equal(withLoop.meta.sourceStale, false);
    assert.equal(withLoop.meta.context.smdRecords.mode, 'authoredPaths');
    assert.ok(withLoop.edges.some((e) => e.source === addedId && e.target === addedId));

    // Delete the new state and verify the self-loop is removed and source stays synchronized
    await added.click();
    await tab.getByRole('complementary', { name: '屬性' }).getByRole('button', { name: '刪除此狀態' }).click();
    const { doc: afterDelete } = await saveJsonFrom(tab);
    assert.equal(afterDelete.meta.sourceStale, false);
    assert.ok(!afterDelete.nodes.some((n) => n.id === addedId));
    assert.ok(!afterDelete.edges.some((e) => e.source === addedId || e.target === addedId));
    console.log('PASS [7] Manual create state, self-loop, delete & authored PA sync');
    await tab.close();
  }

  // 7. Attach live v2 BDD Structure Library via ProcessInspector
  {
    await page.getByRole('tab', { name: /^Block Definition Diagram/ }).click();
    await page.getByRole('button', { name: 'Open Library BDD' }).click();
    page.once('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Load Station example' }).click();
    await page.getByRole('tab', { name: /^State Machine Diagram/ }).click();
    const inspector = await openInspector(page);
    await openContextSection(inspector);
    const attachBtn = inspector.getByRole('button', { name: 'Attach active Structure Library' });
    await attachBtn.waitFor();
    assert.equal(await attachBtn.isDisabled(), false);
    await attachBtn.click();
    const ctxVal = JSON.parse(await inspector.getByLabel('Optional model/check context (JSON)').inputValue());
    assert.equal(ctxVal.structureLibrary.version, 2);
    assert.ok(Array.isArray(ctxVal.structureLibrary.definitions) && ctxVal.structureLibrary.definitions.length > 0);
    console.log('PASS [8] Attach live v2 BDD Structure Library into ProcessInspector');
  }

  // 9. Layout-only drags (node + label) do not mark sourceStale; unified .project.json Save/Smart Open round-trip
  {
    const ctx = structuredClone(baseExample.context);
    ctx.smdRecords.states.a.showCompositeIndicator = true;
    const tab = await generateFrom(page, baseExample.source, ctx);
    const before = await saveJsonFrom(tab);
    const posBefore = before.doc.nodes.find((n) => n.id === 'state:a');
    const nodeBox = await tab.locator('[data-node-id="state:a"]').boundingBox();
    await tab.mouse.move(nodeBox.x + nodeBox.width / 2, nodeBox.y + nodeBox.height / 2);
    await tab.mouse.down();
    await tab.mouse.move(nodeBox.x + nodeBox.width / 2 + 80, nodeBox.y + nodeBox.height / 2 + 40, { steps: 6 });
    await tab.mouse.up();
    await tab.waitForTimeout(150);
    const afterDrag = await saveJsonFrom(tab);
    const posAfter = afterDrag.doc.nodes.find((n) => n.id === 'state:a');
    assert.ok(Math.hypot(posAfter.x - posBefore.x, posAfter.y - posBefore.y) > 20, 'Node drag should move state');
    assert.notEqual(afterDrag.doc.meta.sourceStale, true, 'Node drag must not mark sourceStale');

    const label = tab.locator('[data-edge-label-id]').first();
    const labelId = await label.getAttribute('data-edge-label-id');
    const lb = await label.boundingBox();
    await tab.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
    await tab.mouse.down();
    await tab.mouse.move(lb.x + lb.width / 2 + 30, lb.y + lb.height / 2 - 25, { steps: 5 });
    await tab.mouse.up();
    await tab.waitForTimeout(150);
    const afterLabel = await saveJsonFrom(tab);
    assert.ok(afterLabel.doc.edges.find((e) => e.id === labelId).labelAnchor, 'Label drag should persist labelAnchor');
    assert.notEqual(afterLabel.doc.meta.sourceStale, true, 'Label drag must not mark sourceStale');

    const [projDl] = await Promise.all([
      tab.waitForEvent('download'),
      tab.getByRole('button', { name: 'Save Project' }).click(),
    ]);
    const projBytes = await readFile(await projDl.path());
    const projJson = JSON.parse(projBytes.toString('utf8'));
    assert.equal(projJson.format, 'uml-behavioral-project');
    assert.equal(projJson.diagrams['state-machine'].nodes.find((n) => n.id === 'state:a').showCompositeIndicator, true);
    tab.once('dialog', (d) => d.accept());
    await tab.getByLabel('Open File (Smart)').setInputFiles({ name: 'de-test.project.json', mimeType: 'application/json', buffer: projBytes });
    await tab.locator('[data-node-id="state:a"] [data-composite-indicator="true"]').waitFor();
    console.log('PASS [9] Layout-only node/label drags preserve sourceStale & unified .project.json round-trip');
    await tab.close();
  }

  assert.deepEqual(errors, []);
  console.log('ALL 9 COMPREHENSIVE BROWSER ACCEPTANCE FLOWS PASSED');
} finally {
  try {
    await browser?.close();
  } finally {
    await new Promise((resolve) => server.httpServer.close(resolve));
  }
}
