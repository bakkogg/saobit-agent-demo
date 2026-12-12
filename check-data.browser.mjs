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

    console.log('PASS browser controls, sample results, corrections and download at width ' + width);
  }
} finally {
  await browser?.close();
  server.close();
}

