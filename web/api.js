/* Same-origin campaign API. No identities, credentials, or admin permissions live here. */
(() => {
  'use strict';
  let sessionPromise;
  const uuid=()=>crypto.randomUUID();
  async function request(path,{method='GET',body,timeout=15000}={}){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
    try{
      const response=await fetch('/api'+path,{method,credentials:'same-origin',cache:'no-store',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:controller.signal});
      let data;try{data=await response.json();}catch{data=null;}
      if(!response.ok){const error=new Error(data?.error?.message||'The request could not be completed.');error.code=data?.error?.code||'REQUEST_FAILED';error.status=response.status;throw error;}
      if(!data||typeof data!=='object')throw Object.assign(new Error('The server returned an invalid response.'),{code:'INVALID_RESPONSE'});
      return data;
    }catch(error){
      if(error.name==='AbortError')throw Object.assign(new Error('The request timed out. Your input is still here; please retry.'),{code:'NETWORK_ERROR'});
      if(error instanceof TypeError)throw Object.assign(new Error('The server could not be reached. Your input is still here; please retry.'),{code:'NETWORK_ERROR'});
      throw error;
    }finally{clearTimeout(timer);}
  }
  async function session(){
    if(!sessionPromise)sessionPromise=request('/session',{method:'POST',body:{locale:document.documentElement.lang.startsWith('zh')?'zh':'en'}}).catch(error=>{sessionPromise=null;throw error;});
    return sessionPromise;
  }
  async function write(path,body){await session();return request(path,{method:'POST',body});}
  window.CampaignAPI={
    uuid,session,
    stats:()=>request('/stats'),
    letter:body=>write('/letters',body),
    sendBottle:body=>write('/bottles',body),
    random:exclude=>request('/bottles/random'+(exclude?'?'+new URLSearchParams({exclude}):'')),
    search:(q,page=1)=>request('/bottles?'+new URLSearchParams({q,page:String(page),limit:'50'})),
    bottle:id=>request('/bottles/'+encodeURIComponent(id)),
    event:body=>write('/events',{id:uuid(),...body})
  };
})();
