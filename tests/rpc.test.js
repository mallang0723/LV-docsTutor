import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRpc} from '../src/rpc.js';
import {install} from '../src/backend.js';
import {TARGET_DOCS} from '../src/core.js';
import {withTimeout} from '../src/timeout.js';

function bridge() {
  let frontend,backend;const sent=[];
  const api={
    log:{info(){}},
    onFrontendMessage(fn){backend=fn;return()=>{backend=null;};},
    sendToFrontend(message,user,session){sent.push({message,user,session});frontend?.(message);},
  };
  const ctx={uuid:{v4:()=> 'request-id'},
    onBackendMessage(fn){frontend=fn;return()=>{frontend=null;};},
    sendToBackend(message){void backend?.(message,'user','session');},
  };
  return {api,ctx,sent,receive:message=>frontend?.(message)};
}

test('unanswered first run call returns a routed error instead of hanging with zero writes',async()=>{
  const f=bridge(),steps=[];
  f.api.characters={get:()=>new Promise(()=>{})};
  const stop=install(f.api,{timeoutMs:10}),rpc=createRpc(f.ctx,{timeoutMs:100});
  try {
    await assert.rejects(rpc.request('run',{
      characterIds:['character'],docs:TARGET_DOCS.map(path=>({path,content:'# Guide'})),
    },step=>steps.push(step)),/characters.get.*시간 초과/);
    assert.ok(steps.some(step=>step.includes('run received')));
    assert.ok(steps.some(step=>step.includes('characters.get start')));
    assert.equal(f.sent.at(-1).user,'user');
    assert.deepEqual(f.sent.at(-1).session,{frontendSessionId:'session'});
    assert.match(f.sent.at(-1).message.error,/characters.get/);
  } finally {rpc.dispose();stop();}
});

test('missing backend and synchronous send failure both reject and clean up',async()=>{
  const f=bridge(),rpc=createRpc(f.ctx,{timeoutMs:10});
  await assert.rejects(rpc.request('run'),/요청 수신 확인 대기/);
  f.ctx.sendToBackend=()=>{throw Error('disconnected');};
  await assert.rejects(rpc.request('run'),/disconnected/);
  rpc.dispose();
});

test('step messages extend the idle deadline and late responses are ignored',async()=>{
  const f=bridge(),rpc=createRpc(f.ctx,{timeoutMs:20});
  const result=rpc.request('run');
  const interval=setInterval(()=>f.receive({id:'request-id',step:'entries.write'}),5);
  await new Promise(resolve=>setTimeout(resolve,50));
  clearInterval(interval);
  f.receive({id:'request-id',result:{total:3}});
  assert.deepEqual(await result,{total:3});
  f.receive({id:'request-id',error:'late'});
  const next=rpc.request('run');rpc.dispose();
  await assert.rejects(next,/비활성화/);
});

test('bounded calls propagate synchronous errors and timeout stalled response bodies',async()=>{
  await assert.rejects(withTimeout('read',()=>{throw Error('permission denied');},10),/permission denied/);
  await assert.rejects(withTimeout('docs.body',()=>new Promise(()=>{}),10),/docs.body.*시간 초과/);
});
