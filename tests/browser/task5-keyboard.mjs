import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer, preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const fixture = await readFile(new URL('../../docs/o3/modification-demo.json', import.meta.url));
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const url = 'http://127.0.0.1:' + server.httpServer.address().port;
const viewport = { width: 1440, height: 950 };
let browser;
let passed = 0;
let failed = 0;

async function scenario(name, test, location = url) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(30000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const tracked = [window, document].map(target => {
      const listeners = new Set();
      const add = target.addEventListener.bind(target);
      const remove = target.removeEventListener.bind(target);
      target.addEventListener = (type, listener, options) => {
        if (type === 'keydown') listeners.add(listener);
        add(type, listener, options);
      };
      target.removeEventListener = (type, listener, options) => {
        if (type === 'keydown') listeners.delete(listener);
        remove(type, listener, options);
      };
      return listeners;
    });
    window.keyboardListeners = () => tracked.map(listeners => listeners.size);
  });
  try {
    await page.goto(location);
    const workspace = page.locator('.workspace-slot:not([hidden])');
    const tab = name => page.getByRole('tab', { name: new RegExp('^' + name) }).click();
    const press = key => page.keyboard.press(key);
    const save = async (action = () => workspace.locator('[data-save-json]').click()) => {
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), action()]);
      const document = JSON.parse(await readFile(await download.path()));
      // AD adds a fresh export timestamp even when the diagram is unchanged.
      if (document.format === 'activity-diagram-layout') {
        assert.ok(Number.isFinite(Date.parse(document.meta.savedAt)));
        delete document.meta.savedAt;
      }
      return document;
    };
    const loadSmd = async () => {
      await workspace.locator('input[aria-label="Open JSON"]').setInputFiles({
        name: 'keyboard.smd.json', mimeType: 'application/json', buffer: fixture,
      });
      const state = workspace.locator('[data-node-id="X"] .surface');
      await state.waitFor();
      return state;
    };
    const loadAd = async () => {
      await tab('Activity Diagram');
      const hit = workspace.locator('.node-hit');
      await hit.first().waitFor();
      const first = (await save()).nodes.find(node => node.type === 'action');
      assert.ok(first, 'Activity sample must contain an action');
      return { first, node: workspace.locator('.node-hit[data-id="' + first.id + '"]') };
    };
    await test({ page, workspace, tab, press, save, loadSmd, loadAd });
    assert.deepEqual(errors, [], 'Browser uncaught errors');
    passed++;
    console.log('PASS ' + name);
  } catch (error) {
    failed++;
    console.error('FAIL ' + name, error);
    if (errors.length) console.error('Browser errors:', errors);
    for (const alert of await page.getByRole('alert').allTextContents()) console.error('Page alert:', alert);
  } finally {
    await page.context().close();
  }
}

async function editText(field) {
  await field.fill('ABCDE');
  await field.press('Home');
  await field.press('Delete');
  await field.press('End');
  await field.press('Backspace');
  assert.equal(await field.inputValue(), 'BCD');
}

async function verifyAppUnmount() {
  const dev = await createServer({
    server: { host: '127.0.0.1', port: 0 },
    plugins: [{
      name: 'task5-app-lifecycle',
      configureServer(server) {
        server.middlewares.use(async (request, response, next) => {
          if (request.url !== '/__task5-lifecycle') return next();
          try {
            const source = `<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div>
              <script type="module">
                import React from 'react';
                import { createRoot } from 'react-dom/client';
                import { App } from '/src/App.tsx';
                import * as services from '/src/editor/graphicalEditingServices.ts';
                import '/src/index.css';
                window.umlGraphicalEditing = services;
                window.mountKeyboardApp = () => {
                  const root = createRoot(document.getElementById('root'));
                  root.render(React.createElement(App));
                  window.unmountKeyboardApp = () => root.unmount();
                };
              </script></body></html>`;
            response.setHeader('Content-Type', 'text/html');
            response.end(await server.transformIndexHtml(request.url, source));
          } catch (error) {
            next(error);
          }
        });
      },
    }],
  });
  try {
    await dev.listen();
    const location = 'http://127.0.0.1:' + dev.httpServer.address().port + '/__task5-lifecycle';
    await scenario('SMD, SD and AD remove keyboard listeners on application unmount', async ({ page, loadAd }) => {
      await page.waitForFunction(() => typeof window.mountKeyboardApp === 'function');
      const listeners = () => page.evaluate(() => window.keyboardListeners());
      const initial = await listeners();
      for (let i = 0; i < 2; i++) {
        await page.evaluate(() => window.mountKeyboardApp());
        await loadAd();
        const mounted = await listeners();
        assert.ok(mounted[0] >= initial[0] + 3, 'Expected SMD, AD and shell window listeners');
        assert.ok(mounted[1] >= initial[1] + 1, 'Expected the SD document listener');
        await page.evaluate(() => window.unmountKeyboardApp());
        await page.getByRole('tablist').waitFor({ state: 'detached' });
        assert.deepEqual(await listeners(), initial);
      }
    }, location);
  } finally {
    await dev.close();
  }
}

try {
  browser = await chromium.launch({ ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:process.env.O3_BROWSER_CHANNEL || 'msedge'}), headless:true });

  await scenario('SMD Delete, Backspace and Escape', async ({ workspace, loadSmd, press, save }) => {
    for (const key of ['Delete', 'Backspace']) {
      const node = await loadSmd();
      await node.click();
      await workspace.getByRole('complementary', { name: '屬性' }).getByRole('textbox', { name: '名稱', exact: true }).waitFor();
      await press('Escape');
      await workspace.getByRole('complementary', { name: '屬性' }).getByRole('textbox', { name: '名稱', exact: true }).waitFor({ state: 'hidden' });
      await press(key);
      assert.ok((await save()).nodes.some(node => node.id === 'X'));
      await node.click();
      await press(key);
      await node.waitFor({ state: 'detached' });
      assert.ok(!(await save()).nodes.some(node => node.id === 'X'));
    }
  });

  await scenario('SMD property input and inactive selection', async ({ workspace, tab, loadSmd, press, save }) => {
    const node = await loadSmd();
    await node.click();
    await editText(workspace.getByRole('complementary', { name: '屬性' }).getByRole('textbox', { name: '名稱', exact: true }));
    assert.equal((await save()).nodes.find(node => node.id === 'X').label, 'BCD');
    const before = await save();
    await tab('Sequence Diagram');
    await press('Delete');
    await press('Backspace');
    await press('Escape');
    await tab('State Machine Diagram');
    assert.deepEqual(await save(), before);
  });

  await scenario('SMD hierarchy draft Escape discards membership changes', async ({ page, workspace, loadSmd, press, save }) => {
    await loadSmd();
    const before = await save();
    const boundary = workspace.locator('[data-region-id="linear"] .region-hit');
    const point = await boundary.evaluate(shape => {
      const box = shape.getBBox();
      return new DOMPoint(box.x, box.y + box.height / 2).matrixTransform(shape.getScreenCTM()).toJSON();
    });
    await page.mouse.click(point.x, point.y, { button: 'right' });
    await workspace.getByRole('menuitem', { name: 'Modify Submachine', exact: true }).click();
    const legend = workspace.getByRole('list', { name: 'Modification Mode' });
    await legend.waitFor();
    const member = workspace.locator('[data-node-id="S5"]');
    await member.and(workspace.locator('[data-eligibility="removable"]')).waitFor();
    await member.locator('.surface').click();
    await member.and(workspace.locator('[data-eligibility="addable"]')).waitFor();
    await press('Escape');
    await legend.waitFor({ state: 'hidden' });
    assert.deepEqual(await save(), before);
  });

  await scenario('SD active Escape cancels fragment drawing without changing model', async ({ page, workspace, tab, press, save }) => {
    await tab('Sequence Diagram');
    const before = await save();
    const banner = page.locator('.dsd-draw-banner');
    await workspace.getByRole('button', { name: '+ Fragment', exact: true }).click();
    await banner.waitFor();
    await press('Escape');
    await banner.waitFor({ state: 'hidden' });
    assert.deepEqual(await save(), before);
  });

  await scenario('SD tab switch cancels fragment drawing without Escape', async ({ page, workspace, tab, save }) => {
    await tab('Sequence Diagram');
    const before = await save();
    const banner = page.locator('.dsd-draw-banner');
    await workspace.getByRole('button', { name: '+ Fragment', exact: true }).click();
    await banner.waitFor();
    await tab('Activity Diagram');
    await banner.waitFor({ state: 'hidden' });
    await tab('Sequence Diagram');
    assert.equal(await banner.getAttribute('hidden'), '');
    assert.deepEqual(await save(), before);
  });

  await scenario('SD editable focus protects native text and drawing mode', async ({ page, workspace, tab, press, save }) => {
    await tab('Sequence Diagram');
    const before = await save();
    const banner = page.locator('.dsd-draw-banner');
    await workspace.getByRole('button', { name: '+ Fragment', exact: true }).click();
    await banner.waitFor();
    const field = page.locator('#keyboard-test-editable');
    await page.evaluate(() => {
      const editable = document.createElement('div');
      editable.id = 'keyboard-test-editable';
      editable.contentEditable = 'plaintext-only';
      editable.textContent = 'ABCDE';
      document.querySelector('.app-header').append(editable);
    });
    await field.focus();
    for (const key of ['Home', 'Delete', 'End', 'Backspace', 'Escape']) await press(key);
    assert.equal(await field.textContent(), 'BCD');
    assert.equal(await banner.getAttribute('hidden'), null);
    assert.deepEqual(await save(), before);
  });

  await scenario('AD arrows, undo, redo, deletion and mode Escape', async ({ workspace, loadAd, press, save }) => {
    const { first, node } = await loadAd();
    const point = async () => {
      const { x, y } = (await save()).nodes.find(node => node.id === first.id);
      return [x, y];
    };
    await node.click();
    await press('ArrowRight');
    await press('Shift+ArrowDown');
    assert.deepEqual(await point(), [first.x + 1, first.y + 10]);
    await press('Control+z');
    assert.deepEqual(await point(), [first.x + 1, first.y]);
    await press('Control+y');
    assert.deepEqual(await point(), [first.x + 1, first.y + 10]);
    await press('Control+z');
    await press('Control+Shift+z');
    assert.deepEqual(await point(), [first.x + 1, first.y + 10]);
    await node.click();
    await press('Delete');
    await node.waitFor({ state: 'detached' });
    await press('Control+z');
    await node.click();
    await press('Backspace');
    await node.waitFor({ state: 'detached' });
    const connect = workspace.locator('[data-action="mode-connect"]');
    await connect.click();
    await workspace.locator('[data-action="mode-connect"].active').waitFor();
    await press('Escape');
    assert.ok(!(await connect.getAttribute('class'))?.split(' ').includes('active'));
  });

  await scenario('Keyboard listener cleanup across editor changes and AD remounts', async ({ page, workspace, tab, loadSmd, loadAd, press }) => {
    await loadAd();
    await tab('State Machine Diagram');
    const node = await loadSmd();
    const initial = await page.evaluate(() => window.keyboardListeners());
    for (let i = 0; i < 3; i++) {
      await node.click();
      await press('Escape');
      await workspace.getByRole('complementary', { name: '屬性' })
        .getByRole('textbox', { name: '名稱', exact: true }).waitFor({ state: 'hidden' });
      await tab('Sequence Diagram');
      await workspace.getByRole('button', { name: '+ Fragment', exact: true }).click();
      await press('Escape');
      await workspace.locator('.dsd-draw-banner').waitFor({ state: 'hidden' });
      await tab('Activity Diagram');
      await tab('State Machine Diagram');
    }
    assert.deepEqual(await page.evaluate(() => window.keyboardListeners()), initial);

    await loadAd();
    const cycles = await workspace.locator('.activity-workspace').evaluate(root => {
      const initial = window.keyboardListeners();
      const results = [];
      for (let i = 0; i < 3; i++) {
        const clone = root.cloneNode(true);
        const editor = window.mountActivityEditor(clone);
        const mounted = window.keyboardListeners();
        editor.destroy();
        results.push({ mounted, destroyed: window.keyboardListeners() });
      }
      return { initial, results };
    });
    for (const { mounted, destroyed } of cycles.results) {
      assert.deepEqual(mounted, [cycles.initial[0] + 1, cycles.initial[1]]);
      assert.deepEqual(destroyed, cycles.initial);
    }
  });

  await scenario('AD property input, native undo and inactive selection', async ({ workspace, tab, loadAd, press, save }) => {
    const { first, node } = await loadAd();
    await node.click();
    const label = workspace.locator('textarea[data-field="label"]');
    await editText(label);
    const position = async () => {
      const { x, y } = (await save(() => press('Control+s'))).nodes.find(node => node.id === first.id);
      return [x, y];
    };
    const beforeArrow = await position();
    await label.press('ArrowLeft');
    assert.deepEqual(await position(), beforeArrow);
    await label.press('X');
    assert.equal(await label.inputValue(), 'BCXD');
    await label.press('Control+z');
    assert.equal(await label.inputValue(), 'BCD');
    await label.press('Tab');
    const before = await save();
    const edited = before.nodes.find(node => node.id === first.id);
    assert.equal(edited.label, 'BCD');
    await tab('State Machine Diagram');
    for (const key of ['Delete', 'Backspace', 'ArrowRight', 'Control+z']) await press(key);
    await tab('Activity Diagram');
    assert.deepEqual(await save(), before);
  });

  await scenario('AD hierarchy draft Escape, editable focus and property editing', async ({ page, workspace, loadAd, tab, press, save }) => {
    const { first, node } = await loadAd();
    await node.click({ button: 'right' });
    await workspace.getByRole('menuitem', { name: 'Create Subactivity Rooted Here' }).click();
    const modify = workspace.getByRole('button', { name: 'Modify Subactivity' });
    const draft = workspace.locator('.hierarchy-frame.draft');
    const before = await save();
    assert.ok(before.hierarchies.length > 0);
    await modify.click();
    await draft.waitFor();
    assert.equal(await workspace.getByRole('toolbar', { includeHidden: true }).getAttribute('inert'), '');
    await press('Escape');
    await draft.waitFor({ state: 'detached' });
    assert.deepEqual(await save(), before);

    await modify.click();
    await draft.waitFor();
    await tab('Sequence Diagram');
    await press('Escape');
    assert.equal(await page.locator('.hierarchy-frame.draft').count(), 1);
    await tab('Activity Diagram');
    const removable = workspace.locator('.hierarchy-removable').first();
    await removable.waitFor();
    const draftMembers = workspace.locator('#props .row').filter({ hasText: '草稿成員' });
    const oldCount = await draftMembers.innerText();
    const point = await removable.evaluate(rect => {
      const box = rect.getBBox();
      return new DOMPoint(box.x + box.width / 2, box.y + box.height / 2)
        .matrixTransform(rect.getScreenCTM()).toJSON();
    });
    await page.mouse.click(point.x, point.y);
    assert.notEqual(await draftMembers.innerText(), oldCount);
    // Simulate editable focus entering the property panel during a draft.
    const field = workspace.locator('#keyboard-draft-field');
    await workspace.locator('#props').evaluate(panel => {
      const input = document.createElement('input');
      input.id = 'keyboard-draft-field';
      panel.append(input);
    });
    await editText(field);
    await field.press('Escape');
    await draft.waitFor({ state: 'detached' });
    assert.deepEqual(await save(), before);

    await node.click();
    await editText(workspace.locator('textarea[data-field="label"]'));
    const edited = await save();
    assert.equal(edited.nodes.find(node => node.id === first.id).label, 'BCD');
    const membership = ({ hierarchies }) => hierarchies.map(({ id, parentId, entryNode, memberNodes }) =>
      ({ id, parentId, entryNode, memberNodes }));
    assert.deepEqual(membership(edited), membership(before));
  });

  await scenario('Standalone AD Ctrl+S while editing, and listener removal', async ({ page, loadAd }) => {
    await loadAd();
    await page.evaluate(() => {
      const frame = document.createElement('iframe');
      frame.title = 'Standalone Activity editor';
      frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:100';
      const scripts = [...document.querySelectorAll('script[data-activity-src]')]
        .map(script => '<script src="' + script.src + '"></script>').join('');
      const styles = [...document.querySelectorAll('link[rel="stylesheet"]')]
        .map(link => '<link rel="stylesheet" href="' + link.href + '">').join('');
      frame.srcdoc = styles + document.querySelector('.activity-workspace').outerHTML
        + '<script>window.UMLLayoutCore=parent.UMLLayoutCore;window.AFIActivityHierarchy=parent.AFIActivityHierarchy;window.UMLInteraction=parent.UMLInteraction;window.PrettyAD={processAlgebraSyntax:parent.PrettyAD.processAlgebraSyntax,importPartitions:parent.PrettyAD.importPartitions};</script>' + scripts
        + '<script>window.editor = mountActivityEditor(document.querySelector(".activity-workspace"));</script>';
      document.body.append(frame);
    });
    const frame = page.frameLocator('iframe[title="Standalone Activity editor"]');
    const canvas = frame.locator('#canvas');
    await canvas.locator('.node-hit[data-id="receive"]').waitFor({ state: 'attached' });
    const frameHandle = await page.locator('iframe').elementHandle();
    const documentFrame = await frameHandle.contentFrame();
    assert.deepEqual(await documentFrame.evaluate(() => window.keyboardListeners()), [1, 0]);
    const field = frame.locator('#props textarea[data-field="label"]');
    const node = canvas.locator('.node-hit[data-id="receive"]');
    await node.click();
    await editText(field);
    const [file] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), field.press('Control+s')]);
    const saved = JSON.parse(await readFile(await file.path()));
    assert.equal(saved.nodes.find(node => node.id === 'receive').label, 'BCD');
    await documentFrame.evaluate(() => window.editor.destroy());
    assert.deepEqual(await documentFrame.evaluate(() => window.keyboardListeners()), [0, 0]);
  });

  await scenario('Ctrl+S and Meta+S route once to each active editor', async ({ page, workspace, tab, press, save }) => {
    await page.evaluate(() => {
      window.keyboardSaveClicks = [];
      document.addEventListener('click', event => {
        const button = event.target.closest('[data-save-json]');
        if (button) window.keyboardSaveClicks.push(button.closest('.workspace-slot').hidden);
      }, true);
    });
    for (const [name, format] of [
      ['State Machine Diagram', 'state-machine-diagram'],
      ['Activity Diagram', 'activity-diagram-layout'],
      ['Sequence Diagram', 'sequence-diagram'],
    ]) {
      await tab(name);
      const expected = await save();
      assert.equal(expected.format, format);
      for (const key of ['Control+s', 'Meta+s']) {
        await page.evaluate(() => { window.keyboardSaveClicks.length = 0; });
        assert.deepEqual(await save(() => press(key)), expected);
        assert.deepEqual(await page.evaluate(() => window.keyboardSaveClicks), [false]);
      }
    }
  });

  await verifyAppUnmount();
  console.log('Task 5 keyboard: ' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exitCode = 1;
} finally {
  try { await browser?.close(); }
  finally { await new Promise(resolve => server.httpServer.close(resolve)); }
}
