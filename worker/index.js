const EVENT_TYPES=new Set(['ocean_enter','bottle_open','letter_share_click','bottle_share_click','campaign_share_click','letter_download','letter_link_copy','bottle_link_copy','bottle_search']);
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const CONSENT='2026-11-23-v1';
const BASE_HEADERS={'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin','Cross-Origin-Resource-Policy':'same-origin'};
const count=s=>[...new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(s)].length;
const unsafe=/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f<>@]|https?:|www\./i;
const unsafeText=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f<>@]|https?:|www\./i;
function fail(status,code,message){throw Object.assign(new Error(message),{status,code});}
function json(value,status=200,headers={}){return new Response(JSON.stringify(value),{status,headers:{...BASE_HEADERS,'content-type':'application/json; charset=utf-8','cache-control':'private, no-store',...headers}});}
function text(value,status=200,headers={}){return new Response(value,{status,headers:{...BASE_HEADERS,'content-type':'text/html; charset=utf-8','cache-control':'private, no-store',...headers}});}
function alias(value,required=false){if(typeof value!=='string')fail(400,'VALIDATION','昵称格式不正确');const v=value.normalize('NFC').trim().replace(/\s+/g,' ');if((required&&!v)||count(v)>24||unsafe.test(v))fail(400,'VALIDATION','昵称请使用 1–24 个字符，不含链接或特殊控制字符');return v;}
function locale(value){if(!['en','zh'].includes(value))fail(400,'VALIDATION','请选择中文或英文');return value;}
function id(value){if(typeof value!=='string'||!UUID.test(value))fail(400,'VALIDATION','记录编号格式不正确');return value;}
function message(value){if(typeof value!=='string')fail(400,'VALIDATION','请填写感谢留言');const v=value.normalize('NFC').trim();if(count(v)<10||count(v)>280||v.length>4096||unsafeText.test(v))fail(400,'VALIDATION','留言需为 10–280 个字符，不含链接或特殊控制字符');return v;}
async function body(request){if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))fail(415,'JSON_REQUIRED','请使用 JSON 提交');if(Number(request.headers.get('content-length')||0)>16384)fail(413,'TOO_LARGE','提交内容过长');const reader=request.body?.getReader();if(!reader)fail(400,'JSON_REQUIRED','提交内容为空');let size=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16384){await reader.cancel();fail(413,'TOO_LARGE','提交内容过长');}chunks.push(value);}const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}try{const data=JSON.parse(new TextDecoder().decode(bytes));if(!data||Array.isArray(data)||typeof data!=='object')throw Error();return data;}catch{fail(400,'INVALID_JSON','提交内容格式不正确');}}
function sameOrigin(request){const origin=request.headers.get('origin');if((origin&&origin!==new URL(request.url).origin)||request.headers.get('sec-fetch-site')==='cross-site')fail(403,'ORIGIN','请从活动页面提交');}
const now=()=>new Date().toISOString();
async function sha(value){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');}
function token(){return [...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,'0')).join('');}
const ANALYTICS_COOKIE='mexc_analytics_visitor';
const DAY_MS=86400000;
const BEIJING_OFFSET=8*60*60*1000;
// Count only successful public document requests, never API/assets/admin traffic.
function isPageView(request,path){
 if(request.method!=='GET'||!['/','/index.html'].includes(path))return false;
 const purpose=[request.headers.get('purpose'),request.headers.get('sec-purpose')].join(' ');
 if(/prefetch|prerender/i.test(purpose))return false;
 if(/bot\b|crawler|spider|slurp|preview|facebookexternalhit|facebot|whatsapp/i.test(request.headers.get('user-agent')||''))return false;
 const destination=request.headers.get('sec-fetch-dest');
 if(destination&&!['document','iframe','frame'].includes(destination))return false;
 const accept=request.headers.get('accept');
 return !accept||/text\/html|\*\/\*/i.test(accept);
}
function analyticsVisitor(request){
 const value=request.headers.get('cookie')?.split(';').map(v=>v.trim()).find(v=>v.startsWith(ANALYTICS_COOKIE+'='))?.slice(ANALYTICS_COOKIE.length+1);
 return value&&/^[a-f0-9]{64}$/.test(value)?value:token();
}
async function recordPageView(db,visitor,at){
 if(!db)throw Error('Analytics storage unavailable');
 await db.prepare('INSERT INTO page_views(id,visitor_hash,path,created_at) VALUES(?,?,?,?)').bind(crypto.randomUUID(),await sha(visitor),'/',at).run();
}
async function trafficSummary(db){
 const today=new Date(Date.now()+BEIJING_OFFSET).toISOString().slice(0,10);
 const startToday=Date.parse(today+'T00:00:00+08:00'),startWeek=startToday-6*DAY_MS,endTomorrow=startToday+DAY_MS;
 const [totals,todayTotals,weekTotals,days]=await Promise.all([
  db.prepare('SELECT COUNT(*) AS pv,COUNT(DISTINCT visitor_hash) AS uv,MIN(created_at) AS firstRecordedAt FROM page_views').first(),
  db.prepare('SELECT COUNT(*) AS pv,COUNT(DISTINCT visitor_hash) AS uv FROM page_views WHERE created_at>=? AND created_at<?').bind(new Date(startToday).toISOString(),new Date(endTomorrow).toISOString()).first(),
  db.prepare('SELECT COUNT(*) AS pv,COUNT(DISTINCT visitor_hash) AS uv FROM page_views WHERE created_at>=? AND created_at<?').bind(new Date(startWeek).toISOString(),new Date(endTomorrow).toISOString()).first(),
  db.prepare("SELECT date(created_at,'+8 hours') AS date,COUNT(*) AS pv,COUNT(DISTINCT visitor_hash) AS uv FROM page_views WHERE created_at>=? AND created_at<? GROUP BY date(created_at,'+8 hours') ORDER BY date").bind(new Date(startWeek).toISOString(),new Date(endTomorrow).toISOString()).all()
 ]);
 const byDate=new Map(days.results.map(row=>[row.date,row]));
 const daily=Array.from({length:7},(_,i)=>{const date=new Date(startWeek+i*DAY_MS+BEIJING_OFFSET).toISOString().slice(0,10),row=byDate.get(date);return {date,pv:row?.pv||0,uv:row?.uv||0};});
 return {totals:{pv:totals.pv,uv:totals.uv},today:todayTotals,last7Days:weekTotals,daily,firstRecordedAt:totals.firstRecordedAt,timeZone:'Asia/Shanghai'};
}
function cookie(request){const value=request.headers.get('cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith('mexc_campaign_session='))?.slice(22);return value&&/^[a-f0-9]{64}$/.test(value)?value:null;}
async function participant(request,env,required=true){const value=cookie(request);const p=value?await env.DB.prepare('SELECT id,locale,created_at,last_seen_at,engaged_at FROM participants WHERE session_hash=?').bind(await sha(value)).first():null;if(!p&&required)fail(401,'SESSION_REQUIRED','请刷新页面后重试');return p;}
async function engage(db,p,lang=p.locale){await db.prepare('UPDATE participants SET last_seen_at=?, engaged_at=COALESCE(engaged_at,?),locale=? WHERE id=?').bind(now(),now(),lang,p.id).run();}
async function rate(db,key){const minute=Math.floor(Date.now()/60000);const row=await db.prepare('INSERT INTO rate_limits(scope,window_at,n) VALUES(?,?,1) ON CONFLICT(scope) DO UPDATE SET n=CASE WHEN window_at=excluded.window_at THEN n+1 ELSE 1 END,window_at=excluded.window_at RETURNING n').bind(key,minute).first();if(row.n>60)fail(429,'RATE_LIMIT','操作较频繁，请稍后重试');}
const ADMIN_SESSION_COOKIE='mexc_admin_session';
const ADMIN_SESSION_TTL=8*60*60;
const encoder=new TextEncoder();
function adminMode(env){const mode=String(env.ADMIN_AUTH_MODE||'password');if(!['password','chatgpt'].includes(mode))fail(503,'ADMIN_CONFIG','后台登录配置不完整，请联系站点所有者');return mode;}
function passwordConfig(env){const verifier=String(env.ADMIN_PASSWORD_HASH||''),secret=String(env.ADMIN_SESSION_SECRET||'');const match=/^pbkdf2_sha256\$100000\$([a-f0-9]{32})\$([a-f0-9]{64})$/i.exec(verifier);if(!match||!/^[a-f0-9]{64,128}$/i.test(secret)||secret.length%2)fail(503,'ADMIN_CONFIG','后台登录尚未配置，请联系站点所有者');return {verifier,secret,salt:match[1],digest:match[2]};}
function hexBytes(value){return Uint8Array.from(value.match(/../g)||[],pair=>parseInt(pair,16));}
function equalBytes(a,b){let diff=a.length^b.length;for(let i=0;i<Math.max(a.length,b.length);i++)diff|=(a[i]||0)^(b[i]||0);return diff===0;}
function base64url(value){return btoa(String.fromCharCode(...new Uint8Array(value))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function unbase64url(value){if(!/^[A-Za-z0-9_-]+$/.test(value))throw Error('Invalid base64url');return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(value.length/4)*4,'=')),c=>c.charCodeAt(0));}
function adminCookieValue(request){return request.headers.get('cookie')?.split(';').map(value=>value.trim()).find(value=>value.startsWith(ADMIN_SESSION_COOKIE+'='))?.slice(ADMIN_SESSION_COOKIE.length+1)||null;}
function adminCookie(request,value,maxAge=ADMIN_SESSION_TTL){return `${ADMIN_SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${new URL(request.url).protocol==='https:'?'; Secure':''}`;}
async function signingKey(config){return crypto.subtle.importKey('raw',hexBytes(config.secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);}
async function verifyPassword(password,config){const key=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);const result=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:hexBytes(config.salt),iterations:100000},key,256);return equalBytes(new Uint8Array(result),hexBytes(config.digest));}
async function loginRate(db,request){const scope='admin-login:'+await sha(request.headers.get('cf-connecting-ip')||'unknown');const window=Math.floor(Date.now()/(15*60000));const row=await db.prepare('INSERT INTO rate_limits(scope,window_at,n) VALUES(?,?,1) ON CONFLICT(scope) DO UPDATE SET n=CASE WHEN window_at=excluded.window_at THEN n+1 ELSE 1 END,window_at=excluded.window_at RETURNING n').bind(scope,window).first();if(row.n>5)fail(429,'LOGIN_RATE_LIMIT','登录尝试较多，请在 15 分钟后重试');}
async function issueAdminSession(request,config){const at=Math.floor(Date.now()/1000);const payload=base64url(encoder.encode(JSON.stringify({v:1,iat:at,exp:at+ADMIN_SESSION_TTL,nonce:token(),pv:await sha(config.verifier),aud:new URL(request.url).origin})));const signature=base64url(await crypto.subtle.sign('HMAC',await signingKey(config),encoder.encode(payload)));return payload+'.'+signature;}
async function passwordAdmin(request,env){const config=passwordConfig(env),value=adminCookieValue(request);if(!value||value.length>1600)fail(401,'SIGN_IN','请先输入后台密码登录');let data;try{const parts=value.split('.');if(parts.length!==2||parts[1].length!==43)throw Error();if(!await crypto.subtle.verify('HMAC',await signingKey(config),unbase64url(parts[1]),encoder.encode(parts[0])))throw Error();data=JSON.parse(new TextDecoder().decode(unbase64url(parts[0])));const at=Math.floor(Date.now()/1000);if(data.v!==1||!Number.isSafeInteger(data.iat)||!Number.isSafeInteger(data.exp)||data.exp<=at||data.iat>at+60||data.exp-data.iat!==ADMIN_SESSION_TTL||data.pv!==await sha(config.verifier)||data.aud!==new URL(request.url).origin||!/^[a-f0-9]{64}$/.test(data.nonce))throw Error();}catch{fail(401,'SIGN_IN','登录已过期，请重新输入后台密码');}const revoked=await env.DB.prepare('SELECT n FROM rate_limits WHERE scope=?').bind('admin-revoked:'+await sha(value)).first();if(revoked)fail(401,'SIGN_IN','已退出登录，请重新输入后台密码');return {id:'password-admin',email:'管理员（密码登录）',authMode:'password',session:value,expiresAt:data.exp};}
async function admin(request,env){if(adminMode(env)==='password')return passwordAdmin(request,env);const userId=request.headers.get('oai-authenticated-user-id'),email=request.headers.get('oai-authenticated-user-email');if(!userId||!email)fail(401,'SIGN_IN','请先登录后台');const allowed=String(env.ADMIN_EMAILS||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);if(!allowed.includes(email.trim().toLowerCase()))fail(403,'FORBIDDEN','当前账号没有后台访问权限');if(env.ADMIN_AUTH_READY!=='true')fail(503,'ADMIN_LOCKED','后台正在完成访问验证，请稍后重试');return {id:userId,email:email.trim().toLowerCase(),authMode:'chatgpt'};}
async function audit(db,user,action,dataset=null,recordId=null,details={}){await db.prepare('INSERT INTO admin_audit(id,actor_id,actor_email,action,dataset,record_id,details_json,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),user.id,user.email,action,dataset,recordId,JSON.stringify(details),now()).run();}
const TABLES={
 traffic:{table:'page_views',fields:{id:'访问记录ID',visitor_hash:'匿名访问浏览器标识',path:'页面路径',created_at:'访问时间'},search:['id','visitor_hash','path']},
 participants:{table:'participants',fields:{id:'参与记录ID',locale:'语言',created_at:'首次访问时间',last_seen_at:'最近活动时间',engaged_at:'首次参与时间'},search:['id']},
 letters:{table:'letter_receipts',fields:{id:'感谢信ID',participant_id:'参与记录ID',product_id:'产品',nickname:'昵称',locale:'语言',copy_version:'文案版本',headline:'信件标题',body_json:'完整信件段落',team:'团队署名',created_at:'领取时间'},search:['id','participant_id','nickname','headline','body_json','team']},
 bottles:{table:'bottles',fields:{id:'漂流瓶ID',participant_id:'参与记录ID',text:'完整留言',sender:'发送昵称',recipient:'收件昵称或关键词',locale:'语言',consent_version:'授权说明版本',consented_at:'同意时间',status:'审核状态',created_at:'提交时间',updated_at:'更新时间',published_at:'发布时间'},search:['id','participant_id','text','sender','recipient']},
 events:{table:'events',fields:{id:'事件ID',participant_id:'参与记录ID',type:'互动类型',entity_id:'关联记录ID',product_id:'产品',locale:'语言',created_at:'发生时间'},search:['id','participant_id','type','entity_id']},
 audit:{table:'admin_audit',fields:{id:'操作ID',actor_id:'管理员ID',actor_email:'管理员账号',action:'操作',dataset:'数据表',record_id:'关联记录ID',details_json:'完整操作说明',created_at:'操作时间'},search:['id','actor_email','action','record_id','details_json']}
};
function criteria(params,config){const clauses=[],values=[];const q=params.get('q')?.trim()||'';if(q.length>160)fail(400,'FILTER','搜索词过长');if(q){clauses.push('('+config.search.map(k=>`${k} LIKE ? ESCAPE '\\'`).join(' OR ')+')');const term='%'+q.replace(/[\\%_]/g,'\\$&')+'%';config.search.forEach(()=>values.push(term));}for(const [param,field] of [['product','product_id'],['status','status'],['participant_id','participant_id']]){const col=param==='participant_id'&&config.table==='participants'?'id':field;const v=params.get(param);if(v&&Object.hasOwn(config.fields,col)){if(v.length>100)fail(400,'FILTER','筛选条件过长');clauses.push(col+'=?');values.push(v);}}for(const [key,operator] of [['from','>='],['to','<']]){const v=params.get(key);if(v){if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T00:00:00+08:00')))fail(400,'FILTER','日期格式不正确');let d=new Date(v+'T00:00:00+08:00');if(key==='to')d=new Date(d.getTime()+86400000);clauses.push('created_at'+operator+'?');values.push(d.toISOString());}}return {where:clauses.length?' WHERE '+clauses.join(' AND '):'',values};}
function pagination(params){const page=Number(params.get('page')||1),limit=Number(params.get('limit')||50);if(!Number.isInteger(page)||page<1||page>1000000||!Number.isInteger(limit)||limit<1||limit>100)fail(400,'PAGINATION','分页参数不正确');return {page,limit};}
function publicBottle(row){return row?{id:row.id,text:row.text,sender:row.sender,recipient:row.recipient,lang:row.locale,status:row.status,created_at:row.created_at,source:'server'}:null;}
function csvCell(value){let s=value==null?'':typeof value==='object'?JSON.stringify(value):String(value);if(/^[\s\u0000-\u001f]*[=+\-@]/u.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}

export function createApp({assets={},products=[]}={}){
 const productMap=new Map(products.map(p=>[p.id,p]));
 async function handle(request,env,ctx){
  const url=new URL(request.url),path=url.pathname,db=env.DB;
  if(path.startsWith('/api/')){
   if(!db)fail(503,'STORAGE_UNAVAILABLE','数据服务暂时不可用，请稍后重试');
   if(request.method==='POST'){sameOrigin(request);}
   if(path==='/api/auth/status'){return json({authenticated:!!request.headers.get('oai-authenticated-user-id')&&!!request.headers.get('oai-authenticated-user-email')});}
   if(path==='/api/health'){await Promise.all([db.prepare('SELECT id FROM participants LIMIT 1').first(),db.prepare('SELECT id FROM page_views LIMIT 1').first()]);return json({ok:true,storage:'ready',schemaVersion:2});}
   if(path==='/api/session'&&request.method==='POST'){
    const data=await body(request),existing=await participant(request,env,false);
    if(existing){await db.prepare('UPDATE participants SET last_seen_at=? WHERE id=?').bind(now(),existing.id).run();return json({participantId:existing.id});}
    const secret=token(),pid=crypto.randomUUID(),at=now(),lang=['en','zh'].includes(data.locale)?data.locale:'en';
    await db.prepare('INSERT INTO participants(id,session_hash,locale,created_at,last_seen_at,engaged_at) VALUES(?,?,?,?,?,NULL)').bind(pid,await sha(secret),lang,at,at).run();
    return json({participantId:pid},201,{'set-cookie':`mexc_campaign_session=${secret}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${url.protocol==='https:'?'; Secure':''}`});
   }
   if(path==='/api/stats'&&request.method==='GET'){
    const [p,b,e]=await Promise.all([db.prepare('SELECT COUNT(*) AS n FROM participants WHERE engaged_at IS NOT NULL').first(),db.prepare("SELECT COUNT(*) AS submitted,SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) AS published FROM bottles").first(),db.prepare("SELECT COUNT(*) AS n FROM events WHERE type='bottle_open'").first()]);return json({participants:p.n,submittedBottles:b.submitted,publishedBottles:b.published||0,opened:e.n});
   }
   if(path==='/api/letters'&&request.method==='POST'){
    const p=await participant(request,env),d=await body(request),rid=id(d.id),product=productMap.get(d.product),name=alias(d.nickname,true),lang=locale(d.locale);if(!product)fail(400,'PRODUCT','该产品暂不在本次活动范围内');
    const existing=await db.prepare('SELECT * FROM letter_receipts WHERE id=?').bind(rid).first();if(existing){if(existing.participant_id!==p.id)fail(403,'FORBIDDEN','无权访问此记录');if(existing.product_id!==product.id||existing.nickname!==name||existing.locale!==lang)fail(409,'IDEMPOTENCY','请为新的提交使用新编号');return json({id:rid,createdAt:existing.created_at});}
    await rate(db,p.id);const at=now(),letter=product.letter[lang];await db.prepare('INSERT INTO letter_receipts(id,participant_id,product_id,nickname,locale,copy_version,headline,body_json,team,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind(rid,p.id,product.id,name,lang,product.copyVersion||'unversioned',letter.headline,JSON.stringify(letter.paragraphs),product.team[lang],at).run();await engage(db,p,lang);return json({id:rid,createdAt:at},201);
   }
   if(path==='/api/bottles'&&request.method==='POST'){
    const p=await participant(request,env),d=await body(request),bid=id(d.id),msg=message(d.text),sender=alias(d.sender??''),recipient=alias(d.recipient??''),lang=locale(d.locale);if(d.consent!==true||d.consentVersion!==CONSENT)fail(400,'CONSENT','请阅读并确认最新留言保存与公开说明');
    const existing=await db.prepare('SELECT * FROM bottles WHERE id=?').bind(bid).first();if(existing){if(existing.participant_id!==p.id)fail(403,'FORBIDDEN','无权访问此记录');if(existing.text!==msg||existing.sender!==sender||existing.recipient!==recipient||existing.locale!==lang)fail(409,'IDEMPOTENCY','请为新的留言使用新编号');return json({bottle:publicBottle(existing)});}
    await rate(db,p.id);const at=now();await db.prepare('INSERT INTO bottles(id,participant_id,text,sender,recipient,locale,consent_version,consented_at,status,created_at,updated_at,published_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL)').bind(bid,p.id,msg,sender,recipient,lang,CONSENT,at,'pending',at,at).run();await engage(db,p,lang);return json({bottle:publicBottle({id:bid,text:msg,sender,recipient,locale:lang,status:'pending',created_at:at})},201);
   }
   if(path==='/api/bottles/random'&&request.method==='GET'){const exclude=url.searchParams.get('exclude')||'';const row=await db.prepare("SELECT * FROM bottles WHERE status='published' AND id<>? ORDER BY RANDOM() LIMIT 1").bind(exclude).first();return json({bottle:publicBottle(row)});}
   if(path==='/api/bottles'&&request.method==='GET'){
    const {page,limit}=pagination(url.searchParams),q=url.searchParams.get('q')?.trim()||'';if(q.length>160)fail(400,'FILTER','搜索词过长');const term='%'+q.replace(/[\\%_]/g,'\\$&')+'%';const args=q?[term,term,term]:[],filter=q?" AND (text LIKE ? ESCAPE '\\' OR sender LIKE ? ESCAPE '\\' OR recipient LIKE ? ESCAPE '\\')":'';
    const total=await db.prepare("SELECT COUNT(*) AS n FROM bottles WHERE status='published'"+filter).bind(...args).first();const rows=await db.prepare("SELECT * FROM bottles WHERE status='published'"+filter+' ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?').bind(...args,limit,(page-1)*limit).all();return json({bottles:rows.results.map(publicBottle),total:total.n,page,limit});
   }
   if(/^\/api\/bottles\/[^/]+$/.test(path)&&request.method==='GET'){
    const bid=id(path.split('/').pop()),row=await db.prepare('SELECT * FROM bottles WHERE id=?').bind(bid).first(),p=await participant(request,env,false);if(!row||(row.status!=='published'&&row.participant_id!==p?.id))fail(404,'NOT_PUBLISHED','这封漂流瓶暂未公开或不存在，请在审核通过后查看');return json({bottle:publicBottle(row)});
   }
   if(path==='/api/events'&&request.method==='POST'){
    const p=await participant(request,env),d=await body(request),eid=id(d.id),lang=locale(d.locale);let eventProduct=d.productId||null;if(!EVENT_TYPES.has(d.type))fail(400,'EVENT','互动类型不正确');if(d.entityId!=null)id(d.entityId);if(d.productId!=null&&!productMap.has(d.productId))fail(400,'PRODUCT','产品类型不正确');
    const prior=await db.prepare('SELECT participant_id,type,entity_id FROM events WHERE id=?').bind(eid).first();if(prior){if(prior.participant_id!==p.id||prior.type!==d.type||prior.entity_id!==(d.entityId||null))fail(409,'IDEMPOTENCY','记录编号已被使用');return json({ok:true});}
    if(['bottle_open','bottle_share_click','bottle_link_copy'].includes(d.type)){if(!d.entityId)fail(400,'EVENT','缺少漂流瓶编号');const b=await db.prepare('SELECT status,participant_id FROM bottles WHERE id=?').bind(d.entityId).first();if(!b||(b.status!=='published'&&b.participant_id!==p.id))fail(404,'NOT_PUBLISHED','漂流瓶尚未公开');}
    if(['letter_share_click','letter_download','letter_link_copy'].includes(d.type)){if(!d.entityId){if(!eventProduct)fail(400,'EVENT','缺少感谢信产品');}else{const l=await db.prepare('SELECT participant_id,product_id FROM letter_receipts WHERE id=?').bind(d.entityId).first();if(!l||l.participant_id!==p.id)fail(403,'FORBIDDEN','无权记录此感谢信互动');eventProduct=l.product_id;}}
    await rate(db,p.id);await db.prepare('INSERT INTO events(id,participant_id,type,entity_id,product_id,locale,created_at) VALUES(?,?,?,?,?,?,?)').bind(eid,p.id,d.type,d.entityId||null,eventProduct,lang,now()).run();if(d.type==='bottle_open')await engage(db,p,lang);else await db.prepare('UPDATE participants SET last_seen_at=?,locale=? WHERE id=?').bind(now(),lang,p.id).run();return json({ok:true},201);
   }
   if(path.startsWith('/api/admin/')){
    if(path==='/api/admin/login'&&request.method==='POST'){
     if(adminMode(env)!=='password')fail(400,'AUTH_MODE','请使用已配置的账号登录方式');const config=passwordConfig(env),d=await body(request);if(typeof d.password!=='string'||!d.password||d.password.length>256)fail(400,'PASSWORD','请输入后台密码');await loginRate(db,request);if(!await verifyPassword(d.password,config))fail(401,'INVALID_PASSWORD','密码不正确，请重试');const session=await issueAdminSession(request,config);await audit(db,{id:'password-admin',email:'管理员（密码登录）'},'login');return json({authorized:true,authMode:'password'},200,{'set-cookie':adminCookie(request,session)});
    }
    if(path==='/api/admin/logout'&&request.method==='POST'){
     await body(request);if(adminMode(env)==='chatgpt')return json({next:'/signout-with-chatgpt?return_to=%2Fadmin'});let user;try{user=await admin(request,env);}catch(error){if(error.status!==401)throw error;}if(user){await db.prepare('INSERT OR REPLACE INTO rate_limits(scope,window_at,n) VALUES(?,?,1)').bind('admin-revoked:'+await sha(user.session),user.expiresAt).run();await audit(db,user,'logout');}return json({next:'/admin'},200,{'set-cookie':adminCookie(request,'',0)});
    }
    const user=await admin(request,env);
    if(path==='/api/admin/me')return json({authorized:true,email:user.email,authMode:user.authMode});
    if(path==='/api/admin/summary'){
     const [p,l,b,e,products,states,traffic]=await Promise.all([db.prepare('SELECT COUNT(*) AS n FROM participants WHERE engaged_at IS NOT NULL').first(),db.prepare('SELECT COUNT(*) AS n FROM letter_receipts').first(),db.prepare("SELECT COUNT(*) AS n,SUM(status='pending') AS pending,SUM(status='published') AS published FROM bottles").first(),db.prepare("SELECT COUNT(*) AS n,SUM(type='bottle_open') AS opened,SUM(type IN ('letter_share_click','bottle_share_click','campaign_share_click')) AS shares FROM events").first(),db.prepare('SELECT product_id,COUNT(*) AS count FROM letter_receipts GROUP BY product_id ORDER BY count DESC').all(),db.prepare('SELECT status,COUNT(*) AS count FROM bottles GROUP BY status').all(),trafficSummary(db)]);return json({counts:{participants:p.n,letters:l.n,bottles:b.n,events:e.n,pending:b.pending||0,published:b.published||0,opened:e.opened||0,shareClicks:e.shares||0},products:products.results,statuses:states.results,traffic});
    }
    if((path==='/api/admin/rows'||path==='/api/admin/export')&&request.method==='GET'){
     const dataset=url.searchParams.get('dataset')||'bottles',config=Object.hasOwn(TABLES,dataset)?TABLES[dataset]:null;if(!config)fail(400,'DATASET','数据表不存在');const {where,values}=criteria(url.searchParams,config),fields=Object.keys(config.fields),columns=fields.map(key=>({key,label:config.fields[key]}));
     if(path.endsWith('/rows')){const {page,limit}=pagination(url.searchParams),total=await db.prepare(`SELECT COUNT(*) AS n FROM ${config.table}${where}`).bind(...values).first();const rows=await db.prepare(`SELECT ${fields.join(',')} FROM ${config.table}${where} ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`).bind(...values,limit,(page-1)*limit).all();return json({rows:rows.results,columns,total:total.n,page,limit});}
     const cutoff=now();await audit(db,user,'export',dataset,null,{q:url.searchParams.get('q')||'',from:url.searchParams.get('from'),to:url.searchParams.get('to'),product:url.searchParams.get('product'),status:url.searchParams.get('status')});let cursor=null,header=false,finished=false;const encoder=new TextEncoder();
     const stream=new ReadableStream({async pull(controller){try{if(!header){controller.enqueue(encoder.encode('\uFEFF'+columns.map(c=>csvCell(c.label+' ('+c.key+')')).join(',')+'\r\n'));header=true;}const extra=[...values,cutoff];let tail='';if(cursor){tail=' AND (created_at < ? OR (created_at = ? AND id < ?))';extra.push(cursor.created_at,cursor.created_at,cursor.id);}const rows=await db.prepare(`SELECT ${fields.join(',')} FROM ${config.table}${where}${where?' AND':' WHERE'} created_at<=?${tail} ORDER BY created_at DESC,id DESC LIMIT 500`).bind(...extra).all();if(rows.results.length){controller.enqueue(encoder.encode(rows.results.map(row=>fields.map(k=>csvCell(row[k])).join(',')).join('\r\n')+'\r\n'));cursor=rows.results.at(-1);}if(rows.results.length<500){finished=true;controller.close();}}catch{controller.error(new Error('Export interrupted; retry the download'));}},cancel(){finished=true;}});
     return new Response(stream,{headers:{...BASE_HEADERS,'content-type':'text/csv; charset=utf-8','cache-control':'private, no-store','content-disposition':`attachment; filename="mexc-${dataset}-${new Date().toISOString().slice(0,10)}.csv"`}});
    }
    if(/^\/api\/admin\/bottles\/[^/]+\/status$/.test(path)&&request.method==='POST'){
     const bid=id(path.split('/')[4]),d=await body(request);if(!['published','hidden','rejected'].includes(d.status)||typeof(d.note??'')!=='string'||(d.note||'').length>1000)fail(400,'STATUS','审核状态或备注格式不正确');const prior=await db.prepare('SELECT * FROM bottles WHERE id=?').bind(bid).first();if(!prior)fail(404,'NOT_FOUND','留言不存在');const at=now();await db.batch([db.prepare('UPDATE bottles SET status=?,updated_at=?,published_at=CASE WHEN ?=\'published\' THEN COALESCE(published_at,?) ELSE published_at END WHERE id=?').bind(d.status,at,d.status,at,bid),db.prepare('INSERT INTO admin_audit(id,actor_id,actor_email,action,dataset,record_id,details_json,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(crypto.randomUUID(),user.id,user.email,'moderate','bottles',bid,JSON.stringify({from:prior.status,to:d.status,note:d.note||''}),at)]);return json({bottle:publicBottle({...prior,status:d.status,updated_at:at})});
    }
    fail(404,'NOT_FOUND','后台接口不存在');
   }
   fail(404,'NOT_FOUND','接口不存在');
  }
  let loginPage=false;
  if(['/admin','/admin/','/admin/index.html'].includes(path)){
   try{await admin(request,env);}catch(error){if(error.status===401){if(adminMode(env)==='chatgpt')return new Response(null,{status:302,headers:{location:'/signin-with-chatgpt?return_to=%2Fadmin','cache-control':'no-store'}});loginPage=true;}else return text('<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>后台暂不可用</title><p>'+error.message+'</p><a href="/admin" target="_top">重新打开后台</a></html>',error.status||503);}
  }
  const key=loginPage?'/admin/login.html':path==='/'?'/index.html':['/admin','/admin/'].includes(path)?'/admin/index.html':path,asset=assets[key];if(!asset)return text('Not found',404);if(!['GET','HEAD'].includes(request.method))return text('Method not allowed',405);
  const bytes=Uint8Array.from(atob(asset.data),c=>c.charCodeAt(0)),headers={...BASE_HEADERS,'content-type':asset.type,'cache-control':key.endsWith('.html')?'private, no-store':'public, max-age=60'};
  if(asset.type.toLowerCase().startsWith('text/html')&&isPageView(request,path)){
   const visitor=analyticsVisitor(request),at=now();
   headers['set-cookie']=`${ANALYTICS_COOKIE}=${visitor}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${url.protocol==='https:'?'; Secure':''}`;
   const tracking=recordPageView(db,visitor,at).catch(()=>{console.error('Page view recording failed');});
   if(typeof ctx?.waitUntil==='function')ctx.waitUntil(tracking);else await tracking;
  }
  return new Response(request.method==='HEAD'?null:bytes,{headers});
 }
 return {async fetch(request,env,ctx){try{return await handle(request,env,ctx);}catch(error){if(!error.status)console.error('Request failed',error.message);return json({error:{code:error.code||'SERVER_ERROR',message:error.status?error.message:'数据服务暂时不可用，请稍后重试'}},error.status||500);}}};
}
