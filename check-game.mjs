import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';

const game = await readFile(new URL('./docs/game.html', import.meta.url));
const server = createServer((req, res) => {
  if (req.url !== '/game.html') { res.writeHead(404).end(); return; }
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end(game);
});
await new Promise((resolve, reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
let browser;
try {
  browser = await chromium.launch({channel: process.platform === 'win32' ? 'msedge' : 'chrome'});
  const page = await browser.newPage({viewport:{width:390,height:844}, isMobile:true, hasTouch:true});
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const response = await page.goto('http://127.0.0.1:'+server.address().port+'/game.html');
  assert.equal(response.status(),200);
  assert.deepEqual(await response.body(),game);
  const state = () => page.locator('.beacon').evaluateAll(tiles => tiles.map(t => t.getAttribute('aria-pressed')));
  const moon = n => page.getByRole('button',{name:'Moon '+n,exact:true});
  const initial = await state();
  assert.equal(initial.length,9);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  for (const n of [1,5,9]) await moon(n).tap();
  assert.equal(await page.getByRole('status').innerText(),'Relay online. Round complete!');
  assert.equal(await page.locator('.beacon:disabled').count(),9);
  await page.getByRole('button',{name:'Restart round'}).tap();
  assert.deepEqual(await state(),initial);
  assert.equal(await page.locator('#moves').innerText(),'Moves: 0');
  assert.equal(await page.getByRole('status').innerText(),'');
  await moon(2).tap();
  assert.notDeepEqual(await state(),initial);
  assert.equal(await page.locator('#moves').innerText(),'Moves: 1');
  assert.deepEqual(errors,[]);
  const receipt = {service:'MOBILE_GAME_CHECK_V1', game:'Moon Relay', artifact:'game.html',
    sha256:createHash('sha256').update(game).digest('hex'), checkedAt:new Date().toISOString(),
    browser:browser.version(), viewport:'390x844', input:'emulated touch',
    completedRound:true, restartVerified:true, nextMoveVerified:true, decision:'READY_FOR_OWNER_REVIEW'};
  const json = JSON.stringify(receipt,null,2)+'\n';
  await writeFile(new URL('./docs/receipt.json',import.meta.url),json);
  process.stdout.write(json);
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
