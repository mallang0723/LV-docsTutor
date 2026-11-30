import {newId} from './ids.js';
import {HOST_TIMEOUT_MS} from './timeout.js';

export function createRpc(ctx,{timeoutMs=HOST_TIMEOUT_MS+5000}={}) {
  const pending=new Map();let alive=true;
  const finish=(id,error,result)=>{
    const item=pending.get(id);if(!item)return;
    pending.delete(id);clearTimeout(item.timer);
    if(error)item.reject(error);else item.resolve(result);
  };
  const arm=(id,item)=>{
    clearTimeout(item.timer);
    item.timer=setTimeout(()=>finish(id,Error(`백엔드 응답 시간 초과 (${item.lastStep}). 서버 변경이 일부 완료되었을 수 있습니다. 단계 로그와 상태를 확인하세요.`)),timeoutMs);
  };
  const off=ctx.onBackendMessage(message=>{
    const item=pending.get(message?.id);if(!item)return;
    if(typeof message.step==='string') {
      item.lastStep=message.step;arm(message.id,item);
      item.progress?.(`로어북 작업: ${message.step}`);
      return;
    }
    finish(message.id,message.error?Error(message.error):null,message.result);
  });
  return {
    request(op,args={},progress) {
      return new Promise((resolve,reject)=>{
        if(!alive)return reject(Error('확장이 비활성화되었습니다.'));
        const id=newId(ctx),item={resolve,reject,progress,lastStep:'요청 수신 확인 대기'};
        pending.set(id,item);arm(id,item);
        try{ctx.sendToBackend({id,op,args});}catch(error){finish(id,error);}
      });
    },
    dispose() {
      alive=false;off();
      for(const id of pending.keys())finish(id,Error('확장이 비활성화되었습니다.'));
    },
  };
}
