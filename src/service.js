import {withTimeout,HOST_TIMEOUT_MS,HostTimeoutError} from './timeout.js';
import {BOOK_NAME, OWNER, TARGET_DOCS, buildEntries, resolveGlossary} from './core.js';

export async function allPages(load) {
  const rows=[];
  for (let offset=0; offset<100000; offset+=200) {
    const page=await load({limit:200,offset});
    if (!Array.isArray(page?.data)) throw Error('목록 응답 형식이 바뀌었습니다.');
    rows.push(...page.data);
    if (rows.length>=page.total || !page.data.length) return rows;
  }
  throw Error('목록 크기가 한도를 넘었습니다.');
}

export function createService(api,{timeoutMs=HOST_TIMEOUT_MS}={}) {
  const busy=new Set(),unsettled=new Map(); let alive=true;
  const log=step=>{const line=`[docs-tutor] step ${step}`;if(api.log?.info)api.log.info(line);else console.info(line);};
  function operation(user,progress=()=>{}) {
    const step=value=>{log(value);progress(value);};
    const call=async(name,invoke)=>{
      check();step(`${name} start`);
      const active=unsettled.get(user)||new Set();unsettled.set(user,active);
      const request=Promise.resolve().then(invoke);active.add(request);
      const settled=()=>{active.delete(request);if(!active.size)unsettled.delete(user);};
      request.then(settled,settled);
      try {
        const result=await withTimeout(name,()=>request,timeoutMs);
        check();step(`${name} done`);return result;
      } catch(error) {
        step(`${name} ${error instanceof HostTimeoutError?'timeout':'error'}`);
        throw Error(error instanceof HostTimeoutError?error.message:`${name}: ${error?.message||String(error)}`,{cause:error});
      }
    };
    return {step,call};
  }
  const check=()=>{if(!alive)throw Error('확장이 비활성화되어 중단했습니다. 완료된 변경은 유지됩니다.');};
  async function characters(user,progress) {
    const {call}=operation(user,progress);
    return (await allPages(opts=>call('characters.list',()=>api.characters.list({...opts,userId:user})))).map(({id,name})=>({id,name}));
  }
  async function run(user,input,progress) {
    if(busy.has(user))throw Error('이미 작업 중입니다.');
    if(unsettled.has(user))throw Error('이전 호스트 호출의 완료 여부가 불명확합니다. 서버 상태를 확인하고 응답 복구 후 재실행하세요.');
    const {step,call}=operation(user,progress);
    busy.add(user);
    try {
      check();step('validate');
      if(!Array.isArray(input.characterIds)||!input.characterIds.length||input.characterIds.length>100)throw Error('캐릭터를 최소 1개 선택해야 합니다.');
      if(!Array.isArray(input.docs)||input.docs.length!==TARGET_DOCS.length||new Set(input.docs.map(d=>d.path)).size!==TARGET_DOCS.length||input.docs.some(d=>!TARGET_DOCS.includes(d.path)||typeof d.content!=='string'||!d.content.trim()||d.content.length>150000))throw Error('docs를 읽지 못했습니다: 화이트리스트 원문이 모두 필요합니다.');
      for(const id of input.characterIds)if(!await call('characters.get',()=>api.characters.get(id,user)))throw Error('선택한 캐릭터가 없습니다.');
      step('plan');
      const glossary=resolveGlossary(input.locales?.en,input.locales?.ko);
      const planned=buildEntries(input.docs,glossary);
      const books=await allPages(opts=>call('world_books.list',()=>api.world_books.list({...opts,userId:user})));
      const saved=await call('userStorage.getJson',()=>api.userStorage.getJson('owned.json',{userId:user,fallback:null}));
      let book=saved?.id ? await call('world_books.get',()=>api.world_books.get(saved.id,user)) : null;
      if(book?.metadata?.docs_tutor_owner!==OWNER)book=null;
      if(!book) {
        const same=books.filter(b=>b.name===BOOK_NAME);
        if(same.some(b=>b.metadata?.docs_tutor_owner!==OWNER)||same.length>1)throw Error('같은 이름의 월드북이 있지만 소유권을 확인할 수 없어 건드리지 않습니다.');
        book=same[0];
      }
      check();
      if(!book)book=await call('world_books.create',()=>api.world_books.create({name:BOOK_NAME,description:'공식 가이드 영어 원문 기반 초보자용 지식 · 한국어 답변',metadata:{docs_tutor_owner:OWNER}},user));
      await call('userStorage.setJson',()=>api.userStorage.setJson('owned.json',{id:book.id},{userId:user}));
      const old=await allPages(opts=>call('world_books.entries.list',()=>api.world_books.entries.list(book.id,{...opts,userId:user})));
      const owned=old.filter(e=>e.extensions?.[OWNER]===true);
      const retained=new Set();
      step(`entries.write count=${planned.length}`);
      for(const entry of planned) {
        check();
        const existing=owned.find(e=>e.comment===entry.comment&&!retained.has(e.id));
        if(existing){await call('world_books.entries.update',()=>api.world_books.entries.update(existing.id,entry,user));retained.add(existing.id);}
        else await call('world_books.entries.create',()=>api.world_books.entries.create(book.id,entry,user));
      }
      // Only after all replacement writes succeeded: never delete foreign entries.
      step('entries.cleanup');
      for(const entry of owned)if(!retained.has(entry.id)){check();await call('world_books.entries.delete',()=>api.world_books.entries.delete(entry.id,user));}
      step('characters.attach');
      const links=[];
      for(const id of [...new Set(input.characterIds)]) {
        check();
        try {
          const current=await call('characters.get',()=>api.characters.get(id,user));
          if(!current)throw Error('캐릭터가 삭제되었습니다.');
          if(!current.world_book_ids.includes(book.id)){check();await call('characters.update',()=>api.characters.update(id,{world_book_ids:[...current.world_book_ids,book.id]},user));}
          links.push({id,status:'linked'});
        } catch(error) {if(error.cause instanceof HostTimeoutError||!alive)throw error;links.push({id,status:'failed',error:error.message});}
      }
      step('complete');
      return {bookId:book.id,total:planned.length,links,constantCharacters:planned.at(-1).content.length,localeTerms:glossary.filter(t=>t.source.startsWith('installed:')).length};
    } catch(error) {step('failed');throw error;} finally {busy.delete(user);}
  }
  return {characters,run,dispose(){alive=false;}};
}
