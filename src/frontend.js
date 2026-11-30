import {mountTutor} from './ui.js';
import {readDocuments,hostLocales} from './documents.js';
import {createRpc} from './rpc.js';

export function setup(ctx,{rpcTimeoutMs}={}) {
  let alive=true;
  const controller=new AbortController(),rpc=createRpc(ctx,{timeoutMs:rpcTimeoutMs});
  const fetcher=(url)=>fetch(url,{credentials:'same-origin',signal:controller.signal});
  const unmount=mountTutor(ctx,{listCharacters:()=>rpc.request('characters')},async(characterIds,progress)=>{
    progress('공식 가이드 영어 원문 읽는 중... (번역·모델 호출 없음)');
    const docs=await readDocuments(fetcher);
    progress('설치된 한국어 UI 단어집 확인 중...');
    let locales;
    try{locales=await hostLocales(document,fetcher);}catch{locales={en:{},ko:{}};}
    if(!alive)throw Error('확장이 비활성화되었습니다.');
    progress(`docs ${docs.length}편 읽기 완료. 로어북 항목 갱신·장착 중...`);
    const result=await rpc.request('run',{docs,locales,characterIds},progress);
    progress(`항목 ${result.total}개 · 상시 지시문+단어집 ${result.constantCharacters}자 · 설치 UI 대응 ${result.localeTerms}개`);
    return result;
  });
  return ()=>{
    alive=false;controller.abort();unmount();rpc.dispose();
  };
}
