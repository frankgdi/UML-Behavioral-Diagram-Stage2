import {preview} from 'vite'
import {chromium} from 'playwright-core'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const server=await preview({preview:{host:'127.0.0.1',port:0}}),url='http://127.0.0.1:'+server.httpServer.address().port
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH})
const kinds={SD:'sequence',SMD:'state-machine',AD:'activity'}
try{
for(const [kind,key] of Object.entries(kinds))try{
 console.log('BEGIN',kind);const p=await browser.newPage({viewport:{width:1650,height:1020}})
 p.context().setDefaultTimeout(60000); p.context().on('dialog',d=>d.accept())
 await p.goto(url)
 const panel=p.locator('.process-inspector:has(#process-target-select)')
 await panel.locator('summary').first().click()
 await panel.locator('details summary').click()
 await p.locator('#process-target-select').selectOption(kind)
 await panel.locator('textarea').first().fill('ref Prepare')
 const context=JSON.parse(fs.readFileSync('fixtures/rs-order-conversion.smd.json')).meta.context
 context.definitions={Prepare:{kind,source:'i1 . C'}}
 await panel.locator('textarea').nth(1).fill(JSON.stringify(context))
 const [q]=await Promise.all([p.context().waitForEvent('page'),panel.getByText('Generate preview',{exact:true}).click()])
 await q.waitForLoadState()
 await q.locator('.activity-workspace #canvas .hits').first().waitFor({state:'attached'});await q.waitForTimeout(500)
 async function save(){
 const [dl]=await Promise.all([q.waitForEvent('download'),q.getByText('Save Project',{exact:true}).click()])
 return JSON.parse(fs.readFileSync(await dl.path()))}
 console.log('preview loaded');const doc=await save()
 console.log(kind,Object.keys(doc.diagrams),String(JSON.stringify(doc.diagrams[key]?.meta)).slice(0,450))
 await q.goto(url)
 await q.getByLabel('Open File (Smart)').setInputFiles({name:'ctx.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))})
 await q.getByText(/Opened project "ctx.json"/).waitFor()
 const original=(await save()).diagrams[key]
 assert.match(JSON.stringify(original),/Prepare/)
 for(const target of Object.values(kinds).filter(t=>t!==key)){
 await q.getByLabel('Convert To').selectOption(target)
 const [tab]=await Promise.all([q.context().waitForEvent('page'),q.getByText('Open Converted Diagram',{exact:true}).click()])
 await tab.waitForLoadState()
 await tab.locator('.activity-workspace #canvas .hits').first().waitFor({state:'attached'});await tab.waitForTimeout(500)
 console.log('converted',target);const [download]=await Promise.all([tab.waitForEvent('download'),tab.getByText('Save Project',{exact:true}).click()])
 const out=JSON.parse(fs.readFileSync(await download.path())).diagrams[target]
 console.log('TARGET',kind,target,await tab.title(),Object.keys(out),JSON.stringify(out).match(/.{0,30}Prepare.{0,30}/g)?.slice(0,6))
 if(target==='activity') assert.ok(out.nodes.some(n=>n.type==='call' && n.ref==='Prepare'))
 else if(target==='state-machine') assert.ok(out.nodes.some(n=>n.submachine?.id==='Prepare'))
 else { assert.ok(out.references.some(r=>r.targetDiagramId==='Prepare')); assert.ok(out.interactionDefinitions.Prepare) }
 await tab.close()
 await q.waitForTimeout(350)
 console.log(kind,target,await q.locator('.global-banner').allTextContents())
 const norm=d=>JSON.parse(JSON.stringify(d,(k,v)=>['savedAt','panX','panY'].includes(k)?undefined:v))
 assert.deepEqual(norm((await save()).diagrams[key]),norm(original))
 console.log('UNCHANGED',kind,target)
 }
 await p.context().close()
}catch(e){console.log(kind,String(e.stack).slice(0,600));process.exitCode=1}
}finally{await browser.close();await server.close()}
