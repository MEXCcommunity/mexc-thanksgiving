import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import { createD1 } from './d1-adapter.mjs';
import { createApp } from '../worker/index.js';

// Isolated in-process fixtures. No production credentials or network traffic.
const ORIGIN='https://campaign.example.test';
const migrationDir=new URL('../drizzle/',import.meta.url);
const migrations=(await readdir(migrationDir)).filter(name=>/^\d.*\.sql$/.test(name)).sort();
const sql=(await Promise.all(migrations.map(name=>readFile(new URL(name,migrationDir),'utf8')))).join('\n');
const DB=createD1({sql});
const fixture=(text,type='text/html; charset=utf-8')=>({type,data:Buffer.from(text).toString('base64')});
const assets={'/index.html':fixture('<h1>Public campaign</h1>'),'/styles.css':fixture('body{}','text/css'),'/admin/index.html':fixture('<h1>Private dashboard</h1>'),'/admin/login.html':fixture('<form id="login-form"></form>')};
const app=createApp({assets,products:[]});
const env={DB,ADMIN_AUTH_MODE:'chatgpt',ADMIN_EMAILS:'owner@example.test',ADMIN_AUTH_READY:'true'};
const ownerHeaders={'oai-authenticated-user-id':'fixture-owner','oai-authenticated-user-email':'owner@example.test'};
const checks=[],failures=[];
class Browser{
 constructor(headers={}){this.cookies=new Map();this.headers=headers;}
 async request(path='/',{method='GET',headers={},config=env,context}={}){
  const h=new Headers({'user-agent':'Mozilla/5.0 CampaignBrowser/1.0',...this.headers,...headers});
  if(this.cookies.size&&!h.has('cookie'))h.set('cookie',[...this.cookies].map(([k,v])=>k+'='+v).join('; '));
  const pending=[];
  const ctx=context??{waitUntil(promise){pending.push(promise);}};
  const response=await app.fetch(new Request(ORIGIN+path,{method,headers:h}),config,ctx);
  for(const value of response.headers.getSetCookie()){
   const pair=value.split(';')[0],index=pair.indexOf('=');this.cookies.set(pair.slice(0,index),pair.slice(index+1));
  }
  const text=await response.text();await Promise.all(pending);
  let data;try{data=JSON.parse(text);}catch{}
  return {status:response.status,headers:response.headers,text,data};
 }
}
const owner=new Browser(ownerHeaders);
async function summary(){const r=await owner.request('/api/admin/summary');assert.equal(r.status,200,r.text);return r.data;}
async function test(name,fn){try{await DB.exec('DELETE FROM page_views');await fn();checks.push(name);console.log('PASS',name);}catch(error){failures.push({name,message:error.message,stack:error.stack});console.error('FAIL',name,error.message);}}
async function visits(){return (await DB.prepare('SELECT COUNT(*) AS n FROM page_views').first()).n;}
try{
 await test('unengaged visitors count as PV and cookie-based UV, independently of campaign participation',async()=>{
  const a=new Browser(),b=new Browser();
  const first=await a.request();assert.equal(first.status,200);assert.match(first.headers.get('cache-control'),/no-store/);
  const cookie=first.headers.get('set-cookie');assert.match(cookie,/^mexc_analytics_visitor=[a-f0-9]{64};/);assert.match(cookie,/HttpOnly/);assert.match(cookie,/SameSite=Lax/);assert.match(cookie,/Secure/);assert.match(cookie,/Max-Age=31536000/);
  await a.request('/index.html');let traffic=(await summary()).traffic;assert.deepEqual(traffic.totals,{pv:2,uv:1});
  await b.request('/?utm_source=X&name=PrivateNickname');traffic=(await summary()).traffic;assert.deepEqual(traffic.totals,{pv:3,uv:2});
  for(const table of ['participants','letter_receipts','bottles','events'])assert.equal((await DB.prepare('SELECT COUNT(*) AS n FROM '+table).first()).n,0,table+' was changed by passive visits');
  const rows=(await DB.prepare('SELECT * FROM page_views').all()).results;assert.ok(rows.every(r=>r.path==='/'&&/^[a-f0-9]{64}$/.test(r.visitor_hash)));
  const serialized=JSON.stringify(rows);for(const value of ['PrivateNickname','utm_source','Mozilla',...a.cookies.values()])assert.ok(!serialized.includes(value),'Raw analytics input leaked');
  const expected=createHash('sha256').update(a.cookies.get('mexc_analytics_visitor')).digest('hex');assert.equal(rows.filter(r=>r.visitor_hash===expected).length,2);
 });
 await test('static resources, admin, API, HEAD, invalid routes and failed methods never add PV',async()=>{
  const a=new Browser();
  for(const [path,method,status] of [['/styles.css','GET',200],['/admin','GET',302],['/admin/index.html','GET',302],['/api/stats','GET',200],['/api/health','GET',200],['/','HEAD',200],['/index.html','HEAD',200],['/missing','GET',404],['/','POST',405]]){
   const result=await a.request(path,{method});assert.equal(result.status,status,path);assert.equal(result.headers.get('set-cookie'),null,path+' set analytics cookie');
  }
  assert.equal(await visits(),0);assert.equal((await a.request('/api/health')).data.schemaVersion,2);
  await owner.request('/admin');await summary();assert.equal(await visits(),0);
  // Public navigation by an administrator remains a genuine public page load.
  await owner.request('/');assert.equal(await visits(),1);
 });
 await test('recognizable crawlers, social previews, prefetch and non-document fetches are excluded',async()=>{
  const a=new Browser();
  for(const headers of [
   {'user-agent':'Googlebot/2.1'},{'user-agent':'Twitterbot/1.0'},{'user-agent':'facebookexternalhit/1.1'},
   {'user-agent':'Slack-LinkExpanding/1.0 Preview'},{purpose:'prefetch'},{'sec-purpose':'prefetch;prerender'},
   {'sec-fetch-dest':'image'},{'sec-fetch-dest':'empty'},{accept:'application/json'},
  ]){const result=await a.request('/',{headers});assert.equal(result.status,200);assert.equal(result.headers.get('set-cookie'),null);}
  assert.equal(await visits(),0);
  await a.request('/',{headers:{'sec-fetch-dest':'document',accept:'text/html,application/xhtml+xml'}});assert.equal(await visits(),1);
 });
 await test('traffic is private and absent from public stats; rows and full CSV support visit dates',async()=>{
  const a=new Browser();await a.request();
  for(const path of ['/api/admin/summary','/api/admin/rows?dataset=traffic','/api/admin/export?dataset=traffic'])assert.equal((await a.request(path)).status,401);
  const passwordMode={...env,ADMIN_AUTH_MODE:'password',ADMIN_PASSWORD_HASH:'pbkdf2_sha256$100000$'+'0'.repeat(32)+'$'+'0'.repeat(64),ADMIN_SESSION_SECRET:'0'.repeat(64)};
  assert.equal((await a.request('/api/admin/summary',{headers:ownerHeaders,config:passwordMode})).status,401);
  const publicStats=(await a.request('/api/stats')).data;assert.deepEqual(Object.keys(publicStats).sort(),['opened','participants','publishedBottles','submittedBottles'].sort());
  const rows=await owner.request('/api/admin/rows?dataset=traffic');assert.equal(rows.status,200);assert.equal(rows.data.total,1);assert.deepEqual(rows.data.columns.map(c=>c.key),['id','visitor_hash','path','created_at']);
  const csv=await owner.request('/api/admin/export?dataset=traffic');assert.equal(csv.status,200);assert.match(csv.headers.get('content-type'),/text\/csv/);assert.match(csv.text,/visitor_hash/);assert.equal(csv.text.trim().split('\r\n').length,2);
  assert.equal((await owner.request('/api/admin/rows?dataset=traffic&from=2000-01-01&to=2000-01-02')).data.total,0);
 });
 await test('Beijing midnight and seven calendar days use period UV, not summed daily UV',async()=>{
  const rows=[
   ['A','2026-11-24T15:59:59.999Z'],['A','2026-11-24T16:00:00.000Z'],
   ['B','2026-11-30T15:59:59.999Z'],['A','2026-11-30T16:00:00.000Z'],
   ['C','2026-12-01T15:59:59.999Z'],['D','2026-12-01T16:00:00.000Z'],
  ];
  for(const [visitor,at] of rows)await DB.prepare('INSERT INTO page_views(id,visitor_hash,path,created_at) VALUES(?,?,?,?)').bind(randomUUID(),createHash('sha256').update(visitor).digest('hex'),'/',at).run();
  const realNow=Date.now;let traffic;
  try{Date.now=()=>Date.parse('2026-12-01T15:00:00.000Z');traffic=(await summary()).traffic;}finally{Date.now=realNow;}
  assert.deepEqual(traffic.totals,{pv:6,uv:4});assert.deepEqual(traffic.today,{pv:2,uv:2});assert.deepEqual(traffic.last7Days,{pv:4,uv:3});assert.equal(traffic.timeZone,'Asia/Shanghai');assert.equal(traffic.firstRecordedAt,rows[0][1]);
  assert.equal(traffic.daily.length,7);assert.equal(traffic.daily[0].date,'2026-11-25');assert.equal(traffic.daily[6].date,'2026-12-01');assert.deepEqual(traffic.daily[1],{date:'2026-11-26',pv:0,uv:0});
  assert.equal(traffic.daily.reduce((n,d)=>n+d.pv,0),traffic.last7Days.pv);assert.equal(traffic.daily.reduce((n,d)=>n+d.uv,0),4);
  const dateRows=await owner.request('/api/admin/rows?dataset=traffic&from=2026-12-01&to=2026-12-01');assert.equal(dateRows.data.total,2);
 });
 await test('simultaneous requests append all views without overwriting and zero-fill empty summaries',async()=>{
  let traffic=(await summary()).traffic;assert.deepEqual(traffic.totals,{pv:0,uv:0});assert.equal(traffic.firstRecordedAt,null);assert.ok(traffic.daily.every(day=>day.pv===0&&day.uv===0));
  const sameVisitor='mexc_analytics_visitor='+'a'.repeat(64),otherVisitor='mexc_analytics_visitor='+'b'.repeat(64);
  const pending=[];const ctx={waitUntil(promise){pending.push(promise);}};
  const responses=await Promise.all(Array.from({length:30},(_,i)=>app.fetch(new Request(ORIGIN+'/',{headers:{cookie:i<20?sameVisitor:otherVisitor}}),env,ctx)));
  assert.ok(responses.every(r=>r.status===200));assert.equal(pending.length,30);await Promise.all(pending);
  traffic=(await summary()).traffic;assert.deepEqual(traffic.totals,{pv:30,uv:2});
 });
 await test('missing or broken analytics storage preserves homepage response and logs no visitor data',async()=>{
  const a=new Browser();const messages=[],original=console.error;console.error=(...args)=>messages.push(args.join(' '));
  try{
   for(const config of [{...env,DB:null},{...env,DB:{prepare(){throw Error('sensitive internal database detail');}}}]){
    const result=await a.request('/',{config,context:{}});assert.equal(result.status,200);assert.equal(result.text,'<h1>Public campaign</h1>');
   }
  }finally{console.error=original;}
  assert.deepEqual(messages,['Page view recording failed','Page view recording failed']);assert.equal(await visits(),0);
 });
 await test('invalid analytics cookies are replaced and unavailable public documents are never counted',async()=>{
  const a=new Browser();a.cookies.set('mexc_analytics_visitor','invalid');await a.request();assert.match(a.cookies.get('mexc_analytics_visitor'),/^[a-f0-9]{64}$/);assert.equal(await visits(),1);
  const withoutDocument=createApp({assets:{},products:[]});const response=await withoutDocument.fetch(new Request(ORIGIN+'/'),env,{});assert.equal(response.status,404);assert.equal(response.headers.get('set-cookie'),null);assert.equal(await visits(),1);
 });
}finally{DB.close();}
const report={result:failures.length?'FAIL':'PASS',checks,failures};
await writeFile(new URL('./pv-results.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));if(failures.length)process.exitCode=1;
