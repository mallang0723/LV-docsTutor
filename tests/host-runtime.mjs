// Run the real host worker against an in-memory content/storage responder.
// No host database, account, network, or source file is changed.
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {TARGET_DOCS,OWNER} from '../src/core.js';
import assert from 'node:assert/strict';

const host=process.argv[2];
if(!host)throw Error('Usage: bun tests/host-runtime.mjs HOST_SOURCE [BACKEND_BUNDLE]');
const entry=resolve(process.argv[3]||'dist/backend.js');
const docs=await Promise.all(TARGET_DOCS.map(async path=>({path,content:await readFile(join(host,'user-docs/docs',path),'utf8')})));
const directory=await mkdtemp(join(tmpdir(),'docs-tutor-runtime-'));
const books=[],entries=[],store=new Map(),calls=[],logs=[];
const character={id:'character',name:'Fixture',world_book_ids:['personal']};
let next=1,phase=0,timer,child;
const done=Promise.withResolvers();
const page=(rows,msg)=>({data:rows.slice(msg.offset||0,(msg.offset||0)+(msg.limit||200)),total:rows.length});
const send=message=>{child.postMessage(message);};
const run=()=>send({type:'frontend_message',userId:'fixture-user',frontendSessionId:'fixture-session',payload:{id:`run-${phase}`,op:'run',args:{docs,characterIds:[character.id]}}});
try {
  child=new Worker(pathToFileURL(join(resolve(host),'src/spindle/worker-runtime.ts')).href);
  child.onerror=event=>done.reject(Error(event.message));
  child.onmessage=({data:msg})=>{
      if(msg.type==='log') {
        logs.push(msg.message);
        if(msg.message==='__worker_ready__')run();
        return;
      }
      if(msg.type==='frontend_message') {
        try {
          assert.equal(msg.userId,'fixture-user');assert.equal(msg.frontendSessionId,'fixture-session');
          if(msg.payload.step)return;
          assert.equal(msg.payload.error,undefined);
          assert.equal(msg.payload.result.links[0].status,'linked');
          if(phase++===0) {
            entries.push({id:'foreign',world_book_id:books[0].id,content:'Keep'});
            entries.push({id:'stale',world_book_id:books[0].id,comment:'stale',extensions:{[OWNER]:true}});
            run();
          } else done.resolve(msg.payload.result);
        } catch(error){done.reject(error);}
        return;
      }
      if(!msg.requestId)return;
      calls.push(msg.type);
      let result,error;
      switch(msg.type) {
        case 'permissions_get_granted':result=['characters','world_books'];break;
        case 'characters_get':result=character;break;
        case 'characters_update':Object.assign(character,msg.input);result=character;break;
        case 'world_books_list':result=page(books,msg);break;
        case 'world_books_get':result=books.find(b=>b.id===msg.worldBookId)||null;break;
        case 'world_books_create':result={...msg.input,id:'book'};books.push(result);break;
        case 'world_book_entries_list':result=page(entries,msg);break;
        case 'world_book_entries_create':result={...msg.input,id:`entry-${next++}`,world_book_id:msg.worldBookId};entries.push(result);break;
        case 'world_book_entries_update':result=entries.find(e=>e.id===msg.entryId);Object.assign(result,msg.input);break;
        case 'world_book_entries_delete':entries.splice(entries.findIndex(e=>e.id===msg.entryId),1);result=true;break;
        case 'user_storage_read':if(store.has(msg.path))result=store.get(msg.path);else error='File not found';break;
        case 'user_storage_write':store.set(msg.path,msg.data);result=true;break;
        default:error=`Unexpected host call: ${msg.type}`;done.reject(Error(error));
      }
      send({type:'response',requestId:msg.requestId,...(error?{error}:{result})});
  };
  timer=setTimeout(()=>done.reject(Error(`Worker timeout; last call=${calls.at(-1)}; last step=${logs.at(-1)}`)),10000);
  send({type:'init',manifest:{identifier:'runtime_fixture',entry_backend:pathToFileURL(entry).href,permissions:['characters','world_books']},storagePath:directory});
  const result=await done.promise;
  assert.equal(books.length,1);
  assert.equal(entries.length,result.total+1);
  assert.ok(entries.some(e=>e.id==='foreign'));
  assert.ok(!entries.some(e=>e.id==='stale'));
  assert.deepEqual(character.world_book_ids,['personal','book']);
  console.log(JSON.stringify({result:'pass',documents:docs.length,entries:result.total,runs:phase,calls:calls.length,steps:logs.filter(x=>x.startsWith('[docs-tutor]')).length}));
} finally {
  clearTimeout(timer);child?.terminate();
  await rm(directory,{recursive:true,force:true});
}
