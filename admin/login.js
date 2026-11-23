(() => {
  'use strict';
  const form=document.getElementById('login-form'),password=document.getElementById('admin-password'),submit=document.getElementById('login-submit'),error=document.getElementById('login-error'),toggle=document.getElementById('toggle-password');
  toggle.addEventListener('click',()=>{const visible=password.type==='password';password.type=visible?'text':'password';toggle.textContent=visible?'隐藏':'显示';toggle.setAttribute('aria-pressed',String(visible));password.focus();});
  password.addEventListener('input',()=>{error.hidden=true;password.removeAttribute('aria-invalid');});
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(submit.disabled)return;error.hidden=true;submit.disabled=true;submit.textContent='正在登录…';
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
    try{
      const response=await fetch('/api/admin/login',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'content-type':'application/json'},body:JSON.stringify({password:password.value}),signal:controller.signal});
      let data;try{data=await response.json();}catch{throw Error('暂时无法完成登录，请稍后重试。');}
      if(!response.ok)throw Error(data?.error?.message||'登录未成功，请重试。');
      if(data?.authorized!==true)throw Error('登录未成功，请重试。');
      password.value='';window.location.replace('/admin');
    }catch(cause){error.textContent=cause.name==='AbortError'?'登录请求超时，请重试。':cause instanceof TypeError?'无法连接后台，请检查网络后重试。':cause.message;error.hidden=false;password.setAttribute('aria-invalid','true');password.focus();}
    finally{clearTimeout(timer);submit.disabled=false;submit.textContent='登录后台';}
  });
})();
