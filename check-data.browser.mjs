import { chromium } from 'playwright-core';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {once} from 'node:events';
import assert from 'node:assert/strict';

const server = createServer(async (req,res) => {
  const path = new URL(req.url,'http://localhost').pathname;
  const file = path.endsWith('/') ? path + 'index.html' : path;
  if (!/^\/(?:checks\/)?[\w.-]+$/.test(file)) {res.writeHead(404).end(); return;}
  try {
    const body = await readFile(new URL('./docs' + file,import.meta.url));
    const mime = {mjs:'text/javascript',html:'text/html',json:'application/json'}[file.split('.').pop()];
    res.writeHead(200,{'content-type':mime}).end(body);
  } catch {res.writeHead(404).end();}
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
let browser;
try {
  browser = await chromium.launch({channel:process.platform === 'win32' ? 'msedge':'chrome'});
  const base = 'http://127.0.0.1:' + server.address().port;
  const page = await browser.newPage();
  for (const width of [390,1280]) {
    await page.setViewportSize({width,height:844});
    await page.goto(base + '/checks/translations.html');
    await page.getByRole('link',{name:'Check two JSON files'}).click();
    await page.locator('#reference-file').waitFor({state:'visible'});
    assert.equal(await page.locator('#service').inputValue(),'locale-parity');
    assert.equal(await page.locator('#source').inputValue(),'files');
    assert.equal(await page.locator('#reference-file').isVisible(),true);
    await page.goto(base);
    await page.getByRole('link',{name:'Check release data'}).click();
    for (const [service,count] of [['catalog-diff',1],['locale-parity',2]]) {
      await page.goto(base + '/checks/?service=' + service);
      assert.equal(await page.locator('#service').inputValue(),service);
      await page.locator('#example').click();
      await page.waitForFunction(()=>document.querySelector('textarea').value.includes('reference'));
      await page.locator('#run').click();
      await page.locator('#download:visible').waitFor();
      assert.equal(await page.locator('#details li').count(),count);
      const input = JSON.parse(await page.locator('#input').inputValue());
      input.candidate = input.reference;
      await page.locator('#input').fill(JSON.stringify(input));
      await page.locator('#run').click();
      await page.getByText('Passed · No differences in the checked fields').waitFor();
      const saved = page.waitForEvent('download');
      await page.locator('#download').click();
      assert.equal((await saved).suggestedFilename(),'saobit-check.json');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    }

    await page.locator('#source').selectOption('files');
    await page.locator('#run').click();
    await page.getByText('Choose both the approved reference and the proposed release.').waitFor();
    const jsonFile = (name,data) => ({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
    const ref = {pickup:{address:'Address',time:'Time: {{time}}'}};
    const next = {pickup:{address:'Adresse'}};
    await page.context().setOffline(true);
    await page.locator('#reference-file').setInputFiles(jsonFile('en.json',ref));
    await page.locator('#candidate-file').setInputFiles(jsonFile('fr.json',next));
    await page.locator('#run').click();
    await page.getByText('/pickup/time · Missing from the proposed release.').waitFor();
    next.pickup.time = 'Heure : {{time}}';
    await page.locator('#candidate-file').setInputFiles(jsonFile('fr.json',next));
    await page.locator('#run').click();
    await page.getByText('Passed · No differences in the checked fields').waitFor();
    await page.locator('#candidate-file').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{')});
    await page.locator('#run').click();
    await page.getByText('bad.json must contain valid UTF-8 JSON.').waitFor();
    assert.equal(await page.locator('#download').isVisible(),false);
    await page.locator('#candidate-file').setInputFiles({name:'fr.json',mimeType:'application/json',buffer:Buffer.from('{"x":"one","x":"two"}')});
    await page.locator('#run').click();
    await page.getByText('fr.json repeats JSON key "x".').waitFor();
    assert.equal(await page.locator('#download').isVisible(),false);
    await page.context().setOffline(false);
    console.log('PASS browser controls, sample results, corrections and download at width ' + width);
  }
} finally {
  await browser?.close();
  server.close();
}

