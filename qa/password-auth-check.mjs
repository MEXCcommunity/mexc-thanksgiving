import assert from 'node:assert/strict';
import { pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createD1 } from './d1-adapter.mjs';
import { createApp } from '../worker/index.js';

// Local-only fixture credentials. These values never configure a live Site.
const password='Local-QA-Password-2026!';
const salt=randomBytes(16).toString('hex');
const hash='pbkdf2_sha256$100000$'+salt+'$'+pbkdf2Sync(password,Buffer.from(salt,'hex'),100000,32,'sha256').toString('hex');
const secret=randomBytes(32).toString('hex');
const migrationDir=new URL('../drizzle/',import.meta.url);
const migrations=(await readdir(migrationDir)).filter(name=>/^\d.*\.sql$/.test(name)).sort();
const DB=createD1({sql:(await Promise.all(migrations.map(name=>readFile(new URL(name,migrationDir),'utf8')))).join('\n')});
const ORIGIN='https://campaign.test';
const env={DB,ADMIN_PASSWORD_HASH:hash,ADMIN_SESSION_SECRET:secret};
const assets={
 '/admin/login.html':{type:'text/html; charset=utf-8',data:Buffer.from(await readFile(new URL('../admin/login.html',import.meta.url))).toString('base64')},
 '/admin/index.html':{type:'text/html; charset=utf-8',data:Buffer.from('<h1>Protected dashboard</h1>').toString('base64')},
};
const app=createApp({assets,products:[]});
const checks=[],failures=[];
class Client{
 constructor(ip='192.0.2.10'){this.ip=ip;this.cookie='';}
 async request(path,{method='GET',body,headers={},cookie=this.cookie,config=env}={}){
  const h=new Headers({'cf-connecting-ip':this.ip,...headers});if(cookie)h.set('cookie',cookie);
  if(method==='POST'){if(!h.has('origin'))h.set('origin',ORIGIN);if(!h.has('content-type'))h.set('content-type','application/json');}
  const response=await app.fetch(new Request(ORIGIN+path,{method,headers:h,...(method==='POST'?{body:typeof body==='string'?body:JSON.stringify(body??{})}:{})}),config,{});
  const setCookie=response.headers.get('set-cookie');if(setCookie)this.cookie=/Max-Age=0(?:;|$)/i.test(setCookie)?'':setCookie.split(';')[0];
  const text=await response.text();let data;try{data=JSON.parse(text);}catch{}
  return {status:response.status,text,data,headers:response.headers};
 }
 login(value=password){return this.request('/api/admin/login',{method:'POST',body:{password:value}});}
}
async function test(name,fn){try{await fn();checks.push(name);console.log('PASS',name);}catch(error){failures.push({name,message:error.message,stack:error.stack});console.error('FAIL',name,error.message);}}
const alice=new Client(),anonymous=new Client('192.0.2.11');let liveCookie;
try{
 await test('password is the default mode and anonymous or spoofed identities never reach private records',async()=>{
  const login=await anonymous.request('/admin');assert.equal(login.status,200);assert.match(login.text,/id="login-form"/);assert.ok(!login.text.includes('Protected dashboard'));assert.match(login.headers.get('cache-control'),/no-store/);
  for(const path of ['/api/admin/me','/api/admin/rows?dataset=bottles','/api/admin/export?dataset=bottles']){
   assert.equal((await anonymous.request(path)).status,401);
   assert.equal((await anonymous.request(path,{headers:{'oai-authenticated-user-id':'spoof','oai-authenticated-user-email':'owner@example.test'}})).status,401);
  }
  for(const missing of [{DB},{DB,ADMIN_PASSWORD_HASH:hash},{DB,ADMIN_PASSWORD_HASH:hash,ADMIN_SESSION_SECRET:'short'}])assert.equal((await anonymous.request('/api/admin/me',{config:missing})).status,503);
  assert.equal((await anonymous.request('/api/admin/me',{config:{...env,ADMIN_AUTH_MODE:'other'}})).status,503);
 });
 await test('Node PBKDF2 fixture verifies with WebCrypto, sets a protected eight-hour cookie, and unlocks all five tables',async()=>{
  const wrong=await alice.login('incorrect');assert.equal(wrong.status,401);assert.equal(wrong.data.error.code,'INVALID_PASSWORD');assert.equal(alice.cookie,'');
  const login=await alice.login();assert.equal(login.status,200);assert.equal(login.data.authorized,true);assert.equal(login.data.authMode,'password');
  const cookie=login.headers.get('set-cookie');assert.match(cookie,/HttpOnly/);assert.match(cookie,/Secure/);assert.match(cookie,/SameSite=Strict/);assert.match(cookie,/Path=\//);assert.match(cookie,/Max-Age=28800/);assert.ok(!cookie.includes(password)&&!cookie.includes(hash)&&!cookie.includes(secret));liveCookie=alice.cookie;
  assert.equal((await alice.request('/api/admin/me')).data.authMode,'password');assert.equal((await alice.request('/admin')).text,'<h1>Protected dashboard</h1>');
  for(const dataset of ['participants','letters','bottles','events','audit']){const data=await alice.request('/api/admin/rows?dataset='+dataset);assert.equal(data.status,200);assert.ok(Array.isArray(data.data.columns));}
  assert.equal((await alice.request('/api/admin/export?dataset=bottles')).status,200);
  const audit=await alice.request('/api/admin/rows?dataset=audit');assert.ok(audit.data.rows.some(row=>row.action==='login'&&row.actor_id==='password-admin'));
 });
 await test('signed sessions reject tampering, expiry, password rotation, secret rotation, and a different host',async()=>{
  const token=liveCookie.split('=')[1],parts=token.split('.');const changedPayload=Buffer.from(JSON.stringify({...JSON.parse(Buffer.from(parts[0],'base64url')),exp:9999999999})).toString('base64url');
  for(const value of [changedPayload+'.'+parts[1],parts[0]+'.'+parts[1].replace(/^./,c=>c==='A'?'B':'A'),'x'.repeat(1700)])assert.equal((await alice.request('/api/admin/me',{cookie:'mexc_admin_session='+value})).status,401);
  const oldNow=Date.now;try{Date.now=()=>oldNow()+8*60*60*1000+1000;assert.equal((await alice.request('/api/admin/me')).status,401);}finally{Date.now=oldNow;}
  const newSalt=randomBytes(16).toString('hex');const rotated='pbkdf2_sha256$100000$'+newSalt+'$'+pbkdf2Sync(password,Buffer.from(newSalt,'hex'),100000,32,'sha256').toString('hex');
  assert.equal((await alice.request('/api/admin/me',{config:{...env,ADMIN_PASSWORD_HASH:rotated}})).status,401);
  assert.equal((await alice.request('/api/admin/me',{config:{...env,ADMIN_SESSION_SECRET:randomBytes(32).toString('hex')}})).status,401);
  const other=await app.fetch(new Request('https://other.test/api/admin/me',{headers:{cookie:liveCookie}}),env,{});assert.equal(other.status,401);
 });
 await test('login and logout enforce JSON, Origin and fetch-site checks; credentials stay out of responses',async()=>{
  assert.equal((await anonymous.request('/api/admin/login',{method:'POST',body:{password},headers:{origin:'https://other.test'}})).status,403);
  assert.equal((await anonymous.request('/api/admin/login',{method:'POST',body:{password},headers:{'sec-fetch-site':'cross-site'}})).status,403);
  assert.equal((await anonymous.request('/api/admin/login',{method:'POST',body:'password='+password,headers:{'content-type':'application/x-www-form-urlencoded'}})).status,415);
  assert.equal((await anonymous.request('/api/admin/login',{method:'POST',body:{password:'x'.repeat(257)}})).status,400);
  const me=await alice.request('/api/admin/me');assert.ok(!me.text.includes(hash)&&!me.text.includes(secret)&&!me.text.includes(password));
  assert.equal((await alice.request('/api/admin/logout',{method:'POST',body:'x',headers:{'content-type':'text/plain'}})).status,415);
  const cross=await alice.request('/api/admin/logout',{method:'POST',body:{},headers:{origin:'https://other.test'}});assert.equal(cross.status,403);assert.equal((await alice.request('/api/admin/me')).status,200);
 });
 await test('password owner can moderate records with clear audit identity; logout revokes the old cookie server-side',async()=>{
  const publicClient=new Client('192.0.2.12');assert.equal((await publicClient.request('/api/session',{method:'POST',body:{locale:'zh'}})).status,201);const id=randomUUID();
  assert.equal((await publicClient.request('/api/bottles',{method:'POST',body:{id,text:'谢谢一直陪伴我的朋友，愿你感恩节快乐。',sender:'朋友',recipient:'Lilia',locale:'zh',consent:true,consentVersion:'2026-11-23-v1'}})).status,201);
  assert.equal((await alice.request('/api/admin/bottles/'+id+'/status',{method:'POST',body:{status:'published',note:'local password auth test'}})).status,200);
  assert.equal((await anonymous.request('/api/bottles/'+id)).status,200);
  const audit=await alice.request('/api/admin/rows?dataset=audit');assert.ok(audit.data.rows.some(row=>row.action==='moderate'&&row.actor_id==='password-admin'&&row.actor_email==='管理员（密码登录）'));
  const logout=await alice.request('/api/admin/logout',{method:'POST',body:{}});assert.equal(logout.status,200);assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);assert.equal(alice.cookie,'');
  assert.equal((await alice.request('/api/admin/me')).status,401);assert.equal((await alice.request('/api/admin/export?dataset=bottles',{cookie:liveCookie})).status,401);
  assert.equal((await alice.request('/api/admin/logout',{method:'POST',body:{}})).status,200);
 });
 await test('persistent login throttling uses hashed connecting addresses and never stores the raw address or password',async()=>{
  const noisy=new Client('192.0.2.77');for(let i=0;i<5;i++)assert.equal((await noisy.login('wrong')).status,401);
  assert.equal((await noisy.login()).status,429);const stored=await DB.prepare('SELECT scope,window_at,n FROM rate_limits WHERE scope LIKE ?').bind('admin-login:%').all();const serialized=JSON.stringify(stored.results);assert.ok(!serialized.includes('192.0.2.')&&!serialized.includes(password));assert.ok(stored.results.some(row=>row.n===6));
 });
 await test('legacy ChatGPT access exists only with explicit mode and still checks its allowlist',async()=>{
  const old={DB,ADMIN_AUTH_MODE:'chatgpt',ADMIN_EMAILS:'owner@example.test',ADMIN_AUTH_READY:'true'};
  const headers={'oai-authenticated-user-id':'site-owner','oai-authenticated-user-email':'owner@example.test'};
  assert.equal((await anonymous.request('/api/admin/me',{config:old,headers})).status,200);assert.equal((await anonymous.request('/api/admin/me',{config:old,headers:{...headers,'oai-authenticated-user-email':'other@example.test'}})).status,403);
  assert.equal((await anonymous.request('/admin',{config:old})).status,302);
 });
}finally{DB.close();}
const report={result:failures.length?'FAIL':'PASS',checks,failures};await writeFile(new URL('./password-auth-results.json',import.meta.url),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));if(failures.length)process.exitCode=1;
