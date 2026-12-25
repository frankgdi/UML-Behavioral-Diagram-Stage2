// Isolated browser test of the actual native modal code. Does not load React/Vite
// or test the unified app. Install playwright-core locally or provide the module
// location; set AFO_BROWSER_EXECUTABLE for a system Chromium.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.AFO_PLAYWRIGHT_PATH || 'playwright-core');
const root = new URL('../../',import.meta.url);
const paths = new Set(['/src/sequence/features/hierarchy/fields.js','/src/sequence/editor/interactionModal.js','/src/sequence/shared/fragmentProperties.js','/src/sequence/editor/editor.css']);
const server = createServer(async (req,res)=>{
  try {
    if (req.url === '/') {
      res.setHeader('Content-Type','text/html');
      res.end(`<!doctype html><html><head><link rel="stylesheet" href="/src/sequence/editor/editor.css"></head><body><main id="host"></main>
      <script type="module">
        import {createElementModal} from "/src/sequence/editor/interactionModal.js";
        window.inspector = createElementModal(document.querySelector("#host"));
        window.lastPatch = null;
      </script></body></html>`);
    } else if (paths.has(req.url)) {
      res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');
      res.end(await readFile(new URL(req.url.slice(1),root)));
    } else { res.statusCode=404;res.end(); }
  } catch {res.statusCode=500;res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
  const executablePath = process.env.AFO_BROWSER_EXECUTABLE;
  browser = await chromium.launch({headless:true,...(executablePath?{executablePath}:{channel:process.env.O3_BROWSER_CHANNEL || 'msedge'})});
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>window.inspector);
  await page.evaluate(()=>window.inspector.openFragmentDialog({
    fragment:{id:'alt',type:'alt',origin:'generated',operands:[{guard:'a'},{guard:'b'},{guard:'c'}]},
    onSave:patch=>window.lastPatch=patch,
  }));
  await page.getByLabel('Operand 3 guard (optional)',{exact:true}).fill('x || y');
  await page.getByRole('button',{name:'Update Fragment',exact:true}).click();
  assert.deepEqual((await page.evaluate(()=>window.lastPatch)).operandGuards,['a','b','x || y']);
  console.log('PASS: independent operand guard controls preserve literal pipes and other guards');
  await page.evaluate(()=>window.inspector.openFragmentDialog({
    fragment:{id:'loop',type:'loop',loopBounds:{max:'5'},operands:[{guard:''}]},
    onSave:patch=>window.lastPatch=patch,
  }));
  assert.equal(await page.getByLabel('Loop minimum').inputValue(),'');
  assert.equal(await page.getByLabel('Loop maximum').inputValue(),'5');
  await page.getByLabel('Loop minimum').fill('9');
  await page.getByRole('button',{name:'Update Fragment',exact:true}).click();
  assert.match(await page.locator('.dsd-form-error').textContent(),/exceed/);
  await page.getByLabel('Loop maximum').fill('*');
  await page.getByRole('button',{name:'Update Fragment',exact:true}).click();
  assert.deepEqual((await page.evaluate(()=>window.lastPatch)).loopBounds,{min:'9',max:'*'});
  console.log('PASS: independent loop bounds initialize correctly and reject inverted ranges');
  await page.evaluate(()=>window.inspector.openReferenceDialog({
    reference:{id:'ref1',label:'Pay',targetDiagramId:'Pay',participantBindings:{f:'a'}},
    definitions:{Pay:{diagramId:'Pay',lifelines:['f']},Other:{diagramId:'Other',lifelines:[{id:'x',label:'X'}]}},
    lifelines:[{id:'a',label:'A'},{id:'b',label:'B'}],
    onSave:patch=>window.lastPatch=patch,
  }));
  assert.equal(await page.locator('label').filter({hasText:'Bind f (f)'}).locator('select').inputValue(),'a');
  await page.getByLabel('Target interaction definition').selectOption('Other');
  await page.locator('label').filter({hasText:'Bind X (x)'}).locator('select').selectOption('b');
  await page.getByRole('button',{name:'Update Ref',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.lastPatch),{label:'Pay',targetDiagramId:'Other',participantBindings:{x:'b'}});
  console.log('PASS: reference definition selector and per-participant binding controls');
  assert.deepEqual(errors,[]);
  console.log('3/3 isolated Chromium modal checks passed; no page errors.');
} finally {
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
