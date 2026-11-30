// Bundled UI checks with routed fixtures; no listening server or host account.
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {TARGET_DOCS} from '../src/core.js';
if(!process.env.PLAYWRIGHT_MODULE)throw Error('Set PLAYWRIGHT_MODULE to the installed Playwright module.');
const {chromium}=await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE)).href);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_BIN||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
const errors=[],checks=[];
try {
  const page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    if(url.hostname!=='fixture.test')return route.abort();
    if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><body></body></html>'});
    if(path==='/api/v1/docs/catalog')return route.fulfill({json:TARGET_DOCS.map(path=>({path}))});
    if(path.startsWith('/api/v1/docs/file/'))return route.fulfill({body:'# Official guide\n\n## Start\n\nSample.'});
    if(/^\/(tests|dist)\/[\w-]+\.js$/.test(path))return route.fulfill({contentType:'application/javascript',body:await readFile(resolve('.'+path),'utf8')});
    return route.abort();
  });
  for(const [name,options,expected] of [
    ['success',{},'✅ 완료'],
    ['unanswered host',{stallCall:'characters.get',timeoutMs:30},'characters.get:'],
    ['partial write',{stallCall:'world_books.entries.create',timeoutMs:30},'world_books.entries.create:'],
    ['missing backend',{dropBackend:true,rpcTimeoutMs:30},'백엔드 응답 시간 초과'],
  ]) {
    await page.goto('https://fixture.test');
    await page.evaluate(async options=>{window.fixture=(await import('/tests/browser-fixture.js')).mountFixture(undefined,options);},options);
    await page.getByRole('button',{name:'Docs Tutor 로어북 생성·장착',exact:true}).click();
    if(!options.dropBackend) {
      await page.locator('.mdtl-charlist input').check();
      await page.getByRole('button',{name:'로어북 생성 + 장착',exact:true}).click();
    }
    await page.waitForFunction(text=>document.querySelector('.mdtl-log').textContent.includes(text),expected);
    const log=page.locator('.mdtl-log');
    const snapshot=await page.evaluate(()=>window.fixture.snapshot());
    if(name==='success') {
      assert.equal(snapshot.books.length,1);assert.ok(snapshot.entries.length>17);
      assert.deepEqual(snapshot.characters[0].world_book_ids,['personal',snapshot.books[0].id]);
    } else {
      assert.equal(await log.getAttribute('data-kind'),'error');
      if(name==='unanswered host')assert.equal(snapshot.books.length,0);
      if(name==='partial write'){assert.equal(snapshot.books.length,1);assert.equal(snapshot.entries.length,0);}
    }
    assert.equal(await page.getByRole('button',{name:'로어북 생성 + 장착',exact:true}).isDisabled(),false);
    await page.evaluate(()=>window.fixture.dispose());checks.push(name);
  }
  assert.deepEqual(errors,[]);console.log(JSON.stringify({result:'pass',checks}));
} finally {await browser.close();}
