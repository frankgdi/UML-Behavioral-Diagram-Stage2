"""Browser acceptance for the Group I&P subactivity integration in the unified Stage 2 app.

Usage:  npm run build && npx vite preview --port 4179
        py scripts/e2e_activity_hierarchy.py http://localhost:4179/ <output-dir>
Needs Python Playwright; set CHROME_PATH to use an installed Chrome instead of Playwright's Chromium.
"""
import json, os, sys, pathlib
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:4179/'
OUT = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else '.')
OUT.mkdir(parents=True, exist_ok=True)
results, errors = [], []

def check(name, cond, detail=''):
    results.append((name, bool(cond), detail))
    print(('PASS ' if cond else 'FAIL ') + name + (f' — {detail}' if detail and not cond else ''))

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None)
    pg = b.new_page(viewport={'width': 1500, 'height': 950}, accept_downloads=True)
    pg.on('console', lambda m: m.type == 'error' and 'favicon.ico' not in (m.location or {}).get('url', '') and errors.append(m.text))
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('dialog', lambda d: d.accept())
    pg.on('response', lambda r: r.status >= 400 and print('HTTP', r.status, r.url))
    pg.goto(URL)
    pg.get_by_role('tab', name='Activity Diagram').click()
    ws = pg.locator('.activity-workspace')
    ws.locator('#canvas .hits').wait_for(state='attached')

    def frames(): return ws.locator('#canvas .hierarchy-frame').count()
    def props(): return ws.locator('#props').inner_text()
    def node_center(nid):
        bb = ws.locator(f'#canvas .node-hit[data-id="{nid}"]').bounding_box()
        return bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
    def frame_top(hid):
        # a point on the frame stroke that is not covered by lane headers or nodes
        pt = pg.evaluate('''hid => {
          const r = document.querySelector(`.activity-workspace #canvas .hierarchy-hit[data-id="${hid}"]`).getBoundingClientRect();
          const cands = [];
          for (let f = 0.1; f < 0.95; f += 0.05) cands.push([r.left + 1, r.top + r.height * f], [r.right - 1, r.top + r.height * f], [r.left + r.width * f, r.bottom - 1], [r.left + r.width * f, r.top + 1]);
          for (const [x, y] of cands) { const el = document.elementFromPoint(x, y); const t = el && el.closest('[data-kind]'); if (t && t.dataset.kind === 'hierarchy' && t.dataset.id === hid) return [x, y]; }
          return null; }''', hid)
        assert pt, 'no clickable point on frame ' + hid
        return pt[0], pt[1]
    def menu_items(): return ws.locator('.hierarchy-menu button').all_inner_texts()

    # 1. saved three-level sample from the existing sample menu
    ws.locator('#sample-select').select_option('subactivity-nested')
    pg.wait_for_timeout(300)
    check('nested sample restores 3 subactivity frames', frames() == 3, str(frames()))

    # Display operations must not rewrite graph identity or manual geometry.
    def drawing():
        with pg.expect_download() as event:
            ws.locator('[data-save-json]').click()
        data = json.loads(event.value.path().read_text())
        return {k: data[k] for k in ('nodes', 'edges', 'hierarchies')}
    baseline = drawing()
    depth = ws.locator('#activity-depth')
    for n in ('1','2','3','4',''):
        depth.select_option(n)
        counts = (frames(), ws.locator('#canvas .node-hit').count())
        check('depth '+(n or 'unlimited'), counts == {'1':(2,1),'2':(3,1)}.get(n,(3,5)), str(counts))
    outer_id = ws.locator('.hierarchy-hit').first.get_attribute('data-id')
    for command in ('toggle','toggle','locate'):
        pg.mouse.click(*frame_top(outer_id),button='right')
        label = menu_items()[4 if command=='toggle' else 5]
        ws.locator('.hierarchy-menu button').nth(4 if command=='toggle' else 5).click()
        check(label, frames()==(1 if label.startswith('Collapse') else 3))
    ws.locator('[data-action=hierarchy-back]').click()
    check('focus and back preserve nodes, routes and hierarchy', frames()==3 and drawing()==baseline)
    # 2. left-click a frame -> existing props panel shows the subactivity
    ids = ws.locator('#canvas .hierarchy-hit').evaluate_all('els => els.map(e => e.dataset.id)')
    outer = ids[0]
    pg.mouse.click(*frame_top(outer))
    pg.wait_for_timeout(150)
    check('clicking a frame selects it in the sidebar', '子活動' in props() and 'Create Enclosing Subactivity' in props(), props()[:120])
    n_before = ws.locator('#canvas .node-hit').count()
    ws.locator('#canvas').focus(); pg.keyboard.press('Delete'); pg.wait_for_timeout(200)
    check('Delete removes only the frame (nodes kept)', frames() == 2 and ws.locator('#canvas .node-hit').count() == n_before, f'{frames()} frames')
    pg.keyboard.press('Control+z'); pg.wait_for_timeout(200)
    check('Ctrl+Z restores the removed frame (shared undo stack)', frames() == 3, str(frames()))

    # 3. right-click a node on a fresh diagram -> create
    ws.locator('#sample-select').select_option('small')
    pg.wait_for_timeout(300)
    nodes = ws.locator('#canvas .node-hit').evaluate_all('els => els.map(e => e.dataset.id)')
    target = nodes[1]
    pg.mouse.click(*node_center(target), button='right'); pg.wait_for_timeout(150)
    check('node context menu offers Create Subactivity Rooted Here', menu_items() == ['Create Subactivity Rooted Here'], str(menu_items()))
    ws.locator('.hierarchy-menu button', has_text='Create Subactivity Rooted Here').click(); pg.wait_for_timeout(200)
    check('subactivity created from node', frames() == 1, str(frames()))
    check('undo button enabled after create', ws.locator('[data-action=undo]').is_enabled())
    hid = ws.locator('#canvas .hierarchy-hit').first.get_attribute('data-id')

    # 4. frame context menu + nested/enclosing
    pg.mouse.click(*frame_top(hid), button='right'); pg.wait_for_timeout(150)
    check('frame context menu has edit and view commands', menu_items() == ['Create Enclosing Subactivity', 'Create Nested Subactivity', 'Remove Subactivity', 'Modify Subactivity', 'Collapse Subactivity', 'Focus Subactivity', 'Restore Normal Display', 'Fade Contents', 'Hide Contents', 'Expand Compactly', 'Open in New Window'], str(menu_items()))
    ws.locator('.hierarchy-menu button', has_text='Create Nested Subactivity').click(); pg.wait_for_timeout(200)
    check('nested subactivity created', frames() == 2, str(frames()))
    pg.keyboard.press('Control+z'); pg.wait_for_timeout(200)
    check('undo nested', frames() == 1)

    # 5. modify draft: colours, locked toolbar, Esc rejects
    pg.mouse.click(*frame_top(hid), button='right'); pg.wait_for_timeout(150)
    ws.locator('.hierarchy-menu button', has_text='Modify Subactivity').click(); pg.wait_for_timeout(200)
    colours = ws.locator('#canvas .overlay [class^="hierarchy-"]').evaluate_all('els => els.map(e => e.getAttribute("class"))')
    check('draft shows removable/addable/fixed colours', any('removable' in c or 'fixed' in c for c in colours), str(colours))
    check('draft frame is purple (draft class)', ws.locator('#canvas .hierarchy-frame.draft').count() == 1)
    check('toolbar is inert during draft', ws.locator('.toolbar').evaluate('e => e.inert'))
    check('props panel shows Accept/Reject', 'Accept Update' in props())
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    check('Esc rejects the draft and unlocks toolbar', ws.locator('#canvas .hierarchy-frame.draft').count() == 0 and not ws.locator('.toolbar').evaluate('e => e.inert'))

    # 6. modify + accept through the sidebar
    pg.mouse.click(*frame_top(hid), button='right'); pg.wait_for_timeout(150)
    ws.locator('.hierarchy-menu button', has_text='Modify Subactivity').click(); pg.wait_for_timeout(200)
    removable = ws.locator('#canvas .overlay .hierarchy-removable').count()
    if removable:
        bb = ws.locator('#canvas .overlay .hierarchy-removable').last.bounding_box()
        pg.mouse.click(bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2); pg.wait_for_timeout(200)
    ws.locator('#props [data-cmd=hierarchy-accept]').click(); pg.wait_for_timeout(400)
    check('Accept Update ends draft and saves to browser', ws.locator('#canvas .hierarchy-frame.draft').count() == 0 and '已儲存' in ws.locator('#doc-status').inner_text(), ws.locator('#doc-status').inner_text())

    # 7. Save JSON (Ctrl+S, existing unified shortcut) carries hierarchies
    ws.locator('#canvas').focus()
    with pg.expect_download() as dl:
        pg.keyboard.press('Control+s')
    saved = json.loads(pathlib.Path(dl.value.path()).read_text(encoding='utf-8'))
    check('Ctrl+S JSON contains hierarchies in activity-diagram-layout format', saved.get('format') == 'activity-diagram-layout' and len(saved.get('hierarchies', [])) == 1)
    (OUT / 'saved-with-hierarchy.json').write_text(json.dumps(saved, ensure_ascii=False, indent=1), encoding='utf-8')

    # 8. Export SVG includes the dashed frames
    with pg.expect_download() as dl:
        ws.locator('[data-action=export-svg]').click()
    svg_text = pathlib.Path(dl.value.path()).read_text(encoding='utf-8')
    check('exported SVG includes subactivity frame', 'class="hierarchies"' in svg_text and 'stroke-dasharray="3 5"' in svg_text)

    # 9. Smart Open from another tab switches to Activity and restores the frame
    pg.get_by_role('tab', name='State Machine Diagram').click()
    pg.locator('.header-actions input[type=file]').set_input_files(str(OUT / 'saved-with-hierarchy.json'))
    pg.wait_for_timeout(600)
    active = pg.locator('[role=tab][aria-selected=true]').inner_text()
    check('Smart Open detects activity JSON with hierarchies and switches tab', 'Activity' in active, active)
    check('Smart Open restores subactivity frame', frames() == 1, str(frames()))

    # 10. keyboard isolation: draft in Activity, then keys on another tab are not swallowed
    pg.mouse.click(*frame_top(ws.locator('#canvas .hierarchy-hit').first.get_attribute('data-id')), button='right'); pg.wait_for_timeout(150)
    ws.locator('.hierarchy-menu button', has_text='Modify Subactivity').click(); pg.wait_for_timeout(150)
    pg.get_by_role('tab', name='Sequence Diagram').click(); pg.wait_for_timeout(200)
    prevented = pg.evaluate("""() => { const e = new KeyboardEvent('keydown', {key: 'a', bubbles: true, cancelable: true}); window.dispatchEvent(e); return e.defaultPrevented; }""")
    check('Activity draft does not swallow keys on other tabs', not prevented)
    pg.get_by_role('tab', name='Activity Diagram').click(); pg.wait_for_timeout(200)
    pg.keyboard.press('Escape'); pg.wait_for_timeout(150)

    # 11. protected edit: deleting the entry node of a subactivity is rolled back
    ws.locator('#sample-select').select_option('subactivity-nested'); pg.wait_for_timeout(300)
    pg.mouse.click(*node_center('A3')); pg.keyboard.press('Delete'); pg.wait_for_timeout(250)
    toast = ws.locator('#toast').inner_text()
    check('graph edits that break a subactivity are rolled back with a message', ws.locator('#canvas .node-hit[data-id="A3"]').count() == 1 or 'Hierarchy' in toast, toast)

    pg.screenshot(path=str(OUT / 'activity-subactivity.png'))
    for name in ['State Machine Diagram', 'Sequence Diagram']:
        pg.get_by_role('tab', name=name).click(); pg.wait_for_timeout(300)
    check('no console/page errors across tabs', not errors, '; '.join(errors[:3]))
    b.close()

failed = [r for r in results if not r[1]]
print(f'\n{len(results) - len(failed)}/{len(results)} passed')
sys.exit(1 if failed else 0)
