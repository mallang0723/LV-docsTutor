import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {newId} from '../src/ids.js';

const V4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function withCrypto(crypto,fn){
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'crypto');
  Object.defineProperty(globalThis,'crypto',{value:crypto,configurable:true});
  try{return fn();}
  finally{if(descriptor)Object.defineProperty(globalThis,'crypto',descriptor);else delete globalThis.crypto;}
}

test('newId prefers the SDK and preserves its method receiver',()=>{
  const expected='12345678-1234-4234-8234-123456789abc';
  let calls=0;
  const uuid={v4(){assert.equal(this,uuid);calls++;return expected;}};
  withCrypto(undefined,()=>assert.equal(newId({uuid}),expected));
  assert.equal(calls,1);
});

test('older hosts and HTTP/LAN use random bytes when SDK v4 is not a function',()=>{
  let calls=0;
  const crypto={getRandomValues(bytes){
    assert.equal(this,crypto);
    assert.ok(bytes instanceof Uint8Array);
    assert.equal(bytes.length,16);
    calls++;
    return bytes.fill(255);
  }};
  // Fail even on a guarded read of the blocked API.
  Object.defineProperty(crypto,'randomUUID',{get(){throw Error('blocked API accessed');}});
  withCrypto(crypto,()=>{
    for(const ctx of [undefined,null,{}, {uuid:null},{uuid:{}},{uuid:{v4:null}},{uuid:{v4:'unavailable'}}]){
      assert.equal(newId(ctx),'ffffffff-ffff-4fff-bfff-ffffffffffff');
    }
  });
  assert.equal(calls,7);
});

test('HTTP/LAN without the secure-context API sets v4 and variant bits',()=>{
  withCrypto({getRandomValues:bytes=>bytes.fill(0)},()=>{
    assert.equal(newId({}),'00000000-0000-4000-8000-000000000000');
  });
});

test('random-byte fallback produces distinct RFC 4122 v4 IDs',()=>{
  const ids=Array.from({length:200},()=>newId());
  for(const id of ids)assert.match(id,V4);
  assert.equal(new Set(ids).size,ids.length);
});

test('built frontend contains no blocked UUID API, including aliases and comments',()=>{
  const manifest=JSON.parse(readFileSync(new URL('../spindle.json',import.meta.url),'utf8'));
  const bundle=readFileSync(new URL('../'+manifest.entry_frontend,import.meta.url),'utf8');
  // Intentionally stricter than the host scan: forbid the name anywhere in the artifact.
  assert.doesNotMatch(bundle,/randomUUID/);
  assert.match(bundle,/getRandomValues/);
  assert.match(bundle,/newId\(ctx\)/);
});
