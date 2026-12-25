"""Optional browser check. Start the local Vite app first. See README.md."""
import json
import os
import sys
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:5173/'
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    page = browser.new_page(viewport={'width': 1550, 'height': 990})
    page.set_default_timeout(10000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: dialog.accept())
    page.goto(URL)
    # The Activity workspace loads asynchronously, even while hidden.
    def wait_ready():
        page.locator('#sample-select option').first.wait_for(state='attached')

    wait_ready()

    def click(name):
        page.get_by_role('button', name=name, exact=True).first.click()

    def manager():
        panel = page.locator('details').filter(has=page.get_by_text('Shared Libraries', exact=True)).first
        if not panel.evaluate('el => el.open'):
            panel.locator('summary').first.click()
        return panel

    def row(kind, name):
        panel = manager()
        panel.locator('select').first.select_option(kind)
        panel.get_by_role('button', name=name, exact=True).click()
        return json.loads(panel.locator('textarea').first.input_value())

    def check_call():
        call = row('interactions', 'Read sensor')
        assert call['operationRefId'] == 'OP1'
        assert call['signature'] == 'Sensor.readValue(channel)'

    def save_and_check(name):
        with page.expect_download() as downloaded:
            click('Save Project')
        data = json.loads(downloaded.value.path().read_text(encoding='utf-8'))
        saved = data['sharedLibraries']
        exchange = saved['exchange']
        for records in [saved['structure']['features'], exchange['structure'],
                        data['diagrams']['block-definition']['features']]:
            assert [r['name'] for r in records if r['id'] == 'OP1'] == [name]
            assert sorted(r['id'] for r in records if r.get('typeId') == 'B2') == ['left', 'right']
        call = next(r for r in exchange['interactions'] if r['id'] == 'I1')
        assert call['operationRefId'] == 'OP1' and call['operation'] == name
        assert call['signature'] == f'Sensor.{name}(channel)'
        assert exchange['usages'] == baseline
        print('PASS saved BDD, structure, exchange and site bindings', name)
        return data

    def reopen(data, name):
        page.reload()
        wait_ready()
        page.get_by_label('Open File (Smart)').set_input_files({
            'name': 'member3.project.json', 'mimeType': 'application/json',
            'buffer': json.dumps(data).encode()})
        page.locator('.global-banner').filter(has_text='Opened project').wait_for()
        assert row('structure', name)['id'] == 'OP1'
        assert row('interactions', 'Read sensor')['signature'] == f'Sensor.{name}(channel)'
        save_and_check(name)

    from pathlib import Path
    baseline = json.loads((Path(__file__).resolve().parents[2] /
        'examples/group-c-libraries/LibraryExample.json').read_text(encoding='utf-8'))['usages']
    panel = manager()
    click('Preview Station example')
    click('Commit import')
    # Generate the view first so the latest history entry is the operation edit.
    page.get_by_role('tab', name='Internal Block Diagram').click()
    click('Generate shared IBD')
    op = row('structure', 'read')
    assert op['id'] == 'OP1'
    op['name'] = 'readValue'
    editor = panel.locator('textarea').first
    editor.fill(json.dumps(op))
    click('Save record')
    check_call()
    page.get_by_role('tab', name='Block Definition Diagram').click()
    click('Undo library')
    assert json.loads(editor.input_value())['signature'] == 'Sensor.read(channel)'
    undone = save_and_check('read')
    click('Redo library')
    assert json.loads(editor.input_value())['signature'] == 'Sensor.readValue(channel)'

    # Dirty text should survive history changes until explicitly discarded.
    draft = json.loads(editor.input_value())
    draft['name'] = 'Unsaved call'
    editor.fill('')
    editor.fill(json.dumps(draft))
    click('Undo library')
    assert json.loads(editor.input_value()) == draft
    click('Redo library')
    assert json.loads(editor.input_value()) == draft
    check_call()
    workspace = page.locator('.workspace-slot:visible')
    assert 'readValue(' in ''.join(workspace.locator('svg').all_text_contents())
    page.get_by_role('tab', name='Internal Block Diagram').click()
    for role in ['left', 'right']:
        page.get_by_text(role + ' : Sensor', exact=True).first.wait_for(state='visible')

    redone = save_and_check('readValue')
    for action, name in [('Undo shared edit', 'read'), ('Redo shared edit', 'readValue')]:
        page.get_by_role('button', name=action, exact=True).press('Enter')
        save_and_check(name)
    reopen(undone, 'read')
    reopen(redone, 'readValue')
    for role in ['left', 'right']:
        page.get_by_text(role + ' : Sensor', exact=True).first.wait_for(state='visible')
    # Simulate a previously saved project with an out-of-date exchange copy.
    exchange = redone['sharedLibraries']['exchange']
    next(r for r in exchange['structure'] if r['id'] == 'OP1')['name'] = 'old'
    exchange['interactions'][0].update(operation='old', signature='Sensor.old(channel)')
    reopen(redone, 'readValue')
    assert not errors, errors
    print('PASS rename, BDD/IBD undo and redo, drafts, roles, reopen and stale exchange repair')
    browser.close()
