import {createService} from './service.js';

export function install(api,options) {
  const service=createService(api,options);
  const off=api.onFrontendMessage(async(message,userId,frontendSessionId)=>{
    if(!message||typeof message.id!=='string'||message.id.length>100)return;
    try {
      const progress=step=>api.sendToFrontend({id:message.id,step},userId,{frontendSessionId});
      if(api.log?.info)api.log.info(`[docs-tutor] step ${message.op} received`);
      progress(`${message.op} received`);
      let result;
      if(message.op==='characters')result=await service.characters(userId,progress);
      else if(message.op==='run')result=await service.run(userId,message.args||{},progress);
      else throw Error('알 수 없는 요청');
      api.sendToFrontend({id:message.id,result},userId,{frontendSessionId});
    } catch(error) {api.sendToFrontend({id:message.id,error:error?.message||String(error)},userId,{frontendSessionId});}
  });
  return ()=>{service.dispose();off();};
}
if(globalThis.spindle)install(globalThis.spindle);
