(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const DATASETS = {
    traffic:{title:'访问记录',description:'查看补丁启用后的匿名页面访问记录。每条记录对应一次 PV；匿名浏览器标识仅用于访问去重，完整记录与 CSV 不含 IP、来源链接或登录凭据。',placeholder:'搜索访问编号、匿名浏览器标识或路径',product:false},
    participants:{title:'参与记录',description:'查看活动参与浏览器、首次参与和最近活跃记录。包含仅访问尚未参与的记录；首次参与时间为空表示尚未参与。',placeholder:'搜索参与记录 ID',product:false},
    letters:{title:'团队感谢信',description:'查看昵称、所选产品、语言和实际生成的完整信件快照。',placeholder:'搜索昵称、记录 ID 或感谢信内容',product:true},
    bottles:{title:'漂流瓶留言',description:'查看完整留言、发送与收件昵称、提交时间及审核状态。',placeholder:'搜索发送昵称、收件昵称或留言正文',product:false},
    events:{title:'互动记录',description:'查看打开、分享点击、下载等行为记录；分享点击不代表发帖成功。',placeholder:'搜索事件类型、记录 ID 或关联记录',product:true},
    audit:{title:'后台操作日志',description:'查看管理者操作、目标记录、状态变化和审核备注。',placeholder:'搜索操作者、操作类型、目标记录或备注',product:false}
  };
  const PRODUCTS={futures:'合约',spot:'现货',earn:'理财',vvip:'VVIP',ai:'AI',referral:'人人代理'};
  const STATUSES={pending:'待审核',published:'已发布',hidden:'已隐藏',rejected:'已拒绝'};
  const FIELD_LABELS={id:'记录 ID',participant_id:'参与记录 ID',visitor_id:'访问记录 ID',visitor_hash:'匿名浏览器标识',path:'页面路径',created_at:'创建时间',updated_at:'更新时间',last_seen_at:'最近活跃时间',engaged_at:'首次参与时间',product_id:'产品',product:'产品',locale:'语言',lang:'语言',nickname:'昵称',sender:'发送昵称',recipient:'收件昵称／关键词',message:'完整留言',text:'完整留言',status:'审核状态',type:'事件类型',event_type:'事件类型',entity_id:'关联记录 ID',letter_id:'感谢信 ID',bottle_id:'漂流瓶 ID',copy_version:'文案版本',snapshot:'信件完整快照',snapshot_json:'信件完整快照',rendered_copy:'生成内容',consent_version:'授权说明版本',consented_at:'授权时间',consent_at:'授权时间',published_at:'发布时间',reviewed_at:'审核时间',reviewed_by:'审核者',review_note:'审核备注',note:'备注',actor:'操作者',actor_email:'操作者账号',actor_id:'操作者 ID',action:'操作类型',record_id:'目标记录 ID',target_id:'目标记录 ID',from_status:'原状态',to_status:'新状态',metadata:'附加信息',metadata_json:'附加信息'};
  const dateFormatter=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
  let dataset='participants',page=1,total=null,limit=50,rows=[],columns=[],currentRecord=null,moderatingRecord=null,rowsController=null,requestNumber=0,authorized=false,refreshing=false,toastTimer;
  const hiddenColumns=new Map();
  const formatNumber=value=>Number.isFinite(Number(value))?Number(value).toLocaleString('zh-CN'):'—';
  const statusName=value=>STATUSES[value]||String(value||'未填写');
  function toast(message){clearTimeout(toastTimer);$('toast').textContent=message;$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,5000);}
  function errorMessage(error){return error?.message||'暂时无法读取数据，请稍后重试。';}
  function setText(id,value){$(id).textContent=value;}
  function setLastRead(){setText('last-refreshed','最近读取 '+dateFormatter.format(new Date()));}
  function apiError(status,data){const error=new Error(data?.error?.message||data?.message||data?.error||'请求未完成（'+status+'）');error.status=status;return error;}
  async function api(path,options={}){
    const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options,headers:{accept:'application/json',...(options.body?{'content-type':'application/json'}:{}),...options.headers}});
    let data;try{data=await response.json();}catch{if(!response.ok)throw apiError(response.status,null);throw new Error('服务器未返回有效数据，请刷新后重试。');}
    if(!response.ok)throw apiError(response.status,data);return data;
  }
  function showAccess(kind,message){
    authorized=false;rowsController?.abort();requestNumber++;
    document.querySelectorAll('dialog[open]').forEach(d=>d.close());$('dashboard').hidden=true;$('access-state').hidden=false;$('current-user').hidden=true;$('sign-out').hidden=true;
    $('sign-in').hidden=kind!=='signin';$('retry-auth').hidden=kind==='loading';$('access-error').hidden=!message;$('access-error').textContent=message||'';
    const copy=kind==='signin'?['请先登录活动后台','返回后台入口，输入后台密码后查看完整数据表。']:kind==='forbidden'?['此账号没有后台访问权限','请使用已获授权的活动管理账号登录。完整活动记录不会向普通参与者开放。']:kind==='error'?['暂时无法检查访问权限','请重新检查。当前页面尚未读取任何活动记录。']:['正在确认后台访问权限','完整数据表仅供已获授权的活动管理者查看。'];
    setText('access-title',copy[0]);setText('access-description',copy[1]);
    if(kind==='forbidden')$('sign-in').hidden=false;$('sign-in').href='/admin';$('sign-in').textContent='返回后台登录';
  }
  function handleAuthError(error){if(error?.status===401){showAccess('signin');return true;}if(error?.status===403){showAccess('forbidden');return true;}return false;}
  async function authenticate(){
    showAccess('loading');
    try{const data=await api('/api/admin/me');if(data.authorized!==true){showAccess('forbidden');return;}authorized=true;$('access-state').hidden=true;$('dashboard').hidden=false;$('current-user').hidden=!data.email;$('current-user').textContent=data.email||'';$('sign-out').hidden=false;await refreshAll();}
    catch(error){if(!handleAuthError(error))showAccess('error',errorMessage(error));}
  }
  function badge(value){const span=document.createElement('span');span.className='status-badge';if(Object.hasOwn(STATUSES,String(value)))span.classList.add(String(value));span.textContent=statusName(value);return span;}
  function formatCell(value,key){
    if(value===null||value===undefined||value==='')return '—';
    if(['status','from_status','to_status'].includes(key))return statusName(value);
    if(['product','product_id'].includes(key))return PRODUCTS[value]||String(value);
    if(['locale','lang'].includes(key))return value==='zh'?'中文':value==='en'?'English':String(value);
    if(typeof value==='object')return JSON.stringify(value);
    if(typeof value==='boolean')return value?'是':'否';
    if(/(?:_at|_time|timestamp)$/.test(key)&&typeof value==='string'&&/^\d{4}-\d{2}-\d{2}/.test(value)&&Number.isFinite(Date.parse(value)))return dateFormatter.format(new Date(value));
    return String(value);
  }
  function fullValue(value){if(value===null)return 'null';if(value===undefined)return '未提供';return typeof value==='object'?JSON.stringify(value,null,2):String(value);}
  function normalizedColumns(serverColumns,dataRows){
    const result=[],seen=new Set();
    for(const item of Array.isArray(serverColumns)?serverColumns:[]){const key=typeof item==='string'?item:item?.key;if(typeof key!=='string'||seen.has(key))continue;seen.add(key);result.push({key,label:(typeof item==='object'&&item.label)||FIELD_LABELS[key]||key});}
    for(const row of dataRows)for(const key of Object.keys(row)){if(!seen.has(key)){seen.add(key);result.push({key,label:FIELD_LABELS[key]||key});}}
    return result;
  }
  function getFilters(){const data={q:$('filter-query').value.trim(),product:$('filter-product').disabled?'':$('filter-product').value,status:$('filter-status').disabled?'':$('filter-status').value,from:$('filter-from').value,to:$('filter-to').value,participant_id:$('filter-participant').disabled?'':$('filter-participant').value.trim()};return data;}
  function queryString(includePage=true){const params=new URLSearchParams({dataset});for(const [key,value]of Object.entries(getFilters()))if(value)params.set(key,value);if(includePage){params.set('page',String(page));params.set('limit',String(limit));}return params.toString();}
  function validateFilters(){const {from,to}=getFilters();if(from&&to&&from>to){setText('filter-error','开始日期不能晚于结束日期。');$('filter-error').hidden=false;$('filter-to').focus();return false;}$('filter-error').hidden=true;return true;}
  function updateExport(enabled){$('export-csv').href='/api/admin/export?'+queryString(false);$('export-csv').setAttribute('aria-disabled',String(!enabled));}
  function renderColumnOptions(){
    const holder=$('column-options');holder.replaceChildren();const hidden=hiddenColumns.get(dataset)||new Set();
    for(const column of columns){const label=document.createElement('label'),input=document.createElement('input'),name=document.createElement('span');input.type='checkbox';input.checked=!hidden.has(column.key);name.textContent=column.label;input.addEventListener('change',()=>{const current=hiddenColumns.get(dataset)||new Set();input.checked?current.delete(column.key):current.add(column.key);hiddenColumns.set(dataset,current);renderTable();});label.append(input,name);holder.append(label);}
    $('column-picker').hidden=!columns.length;
  }
  function renderTable(){
    const head=$('table-head'),body=$('table-body');head.replaceChildren();body.replaceChildren();
    const hidden=hiddenColumns.get(dataset)||new Set(),visible=columns.filter(c=>!hidden.has(c.key)),tr=document.createElement('tr');
    for(const column of visible){const th=document.createElement('th');th.scope='col';const label=document.createElement('span'),key=document.createElement('small');label.textContent=column.label;key.textContent=column.key;th.append(label,key);tr.append(th);}
    const actionHeading=document.createElement('th');actionHeading.scope='col';actionHeading.className='actions-heading';actionHeading.textContent='操作';tr.append(actionHeading);head.append(tr);
    for(const row of rows){const rowEl=document.createElement('tr');
      for(const column of visible){const td=document.createElement('td');const value=row[column.key];if(['status','from_status','to_status'].includes(column.key)&&value!==null&&value!==undefined)td.append(badge(value));else{const span=document.createElement('span');span.className='cell-preview';if(column.key==='id'||column.key.endsWith('_id'))span.classList.add('mono');span.textContent=formatCell(value,column.key);span.title=fullValue(value);td.append(span);}rowEl.append(td);}
      const actions=document.createElement('td');actions.className='row-actions';const group=document.createElement('div'),detail=document.createElement('button');detail.type='button';detail.textContent='完整详情';detail.addEventListener('click',()=>openDetail(row));group.append(detail);
      if(dataset==='bottles'&&row.id){const moderate=document.createElement('button');moderate.type='button';moderate.textContent='审核';moderate.addEventListener('click',()=>openModeration(row));group.append(moderate);}actions.append(group);rowEl.append(actions);body.append(rowEl);
    }
    const empty=rows.length===0;$('table-scroll').hidden=empty;$('empty-state').hidden=!empty;
    if(empty){const filtered=Object.values(getFilters()).some(Boolean);setText('empty-title',filtered?'没有符合筛选条件的记录':'暂无记录');setText('empty-description',filtered?'尝试清空搜索、日期或其他筛选条件。':dataset==='traffic'?'公开活动页产生新的访问后，记录会显示在这里。':'有新的活动提交后，记录会显示在这里。');}
  }
  function setTableLoading(){
    $('records-table').setAttribute('aria-busy','true');$('table-error').hidden=true;$('empty-state').hidden=true;$('table-scroll').hidden=false;$('column-picker').hidden=true;$('table-head').replaceChildren();const tr=document.createElement('tr');tr.className='loading-row';const td=document.createElement('td');td.textContent='正在读取完整数据表…';tr.append(td);$('table-body').replaceChildren(tr);setText('results-description','正在读取记录');$('previous-page').disabled=true;$('next-page').disabled=true;updateExport(false);
  }
  function updatePagination(){const pages=Math.max(1,Math.ceil((total||0)/limit));setText('page-description','第 '+page+' / '+pages+' 页');$('previous-page').disabled=page<=1;$('next-page').disabled=page>=pages;}
  async function loadRows(){
    if(!authorized||!validateFilters())return false;const request=++requestNumber;rowsController?.abort();rowsController=new AbortController();setTableLoading();
    try{const data=await api('/api/admin/rows?'+queryString(true),{signal:rowsController.signal});if(request!==requestNumber)return false;
      if(!Array.isArray(data.rows))throw new Error('记录格式不正确，请重新读取。');rows=data.rows.filter(row=>row&&typeof row==='object'&&!Array.isArray(row));columns=normalizedColumns(data.columns,rows);total=Number.isFinite(Number(data.total))?Math.max(0,Number(data.total)):rows.length;page=Number.isSafeInteger(data.page)&&data.page>0?data.page:page;limit=Number.isSafeInteger(data.limit)&&data.limit>0?data.limit:50;
      renderColumnOptions();renderTable();updatePagination();setText('results-description','共 '+formatNumber(total)+' 条记录 · 本页 '+formatNumber(rows.length)+' 条 · CSV 导出全部筛选结果');$('records-table').setAttribute('aria-busy','false');updateExport(true);setLastRead();return true;
    }catch(error){if(error.name==='AbortError'||request!==requestNumber)return false;if(handleAuthError(error))return false;rows=[];total=null;$('table-head').replaceChildren();$('table-body').replaceChildren();$('table-scroll').hidden=true;$('empty-state').hidden=true;$('table-error').hidden=false;setText('table-error',errorMessage(error));setText('results-description','读取未完成，请刷新重试。');setText('page-description','第 — 页');$('records-table').setAttribute('aria-busy','false');updateExport(false);return false;}
  }
  function unavailableTraffic(message){
    document.querySelectorAll('[data-traffic-metric]').forEach(el=>el.textContent='—');
    const cell=document.createElement('td'),row=document.createElement('tr');cell.colSpan=3;cell.className='traffic-placeholder';cell.textContent='访问统计暂不可用';row.append(cell);$('traffic-daily').replaceChildren(row);setText('traffic-state',message);$('traffic-state').classList.add('traffic-unavailable');
  }
  function renderTraffic(traffic){
    const validCount=value=>Number.isSafeInteger(value)&&value>=0;
    const periods=['totals','today','last7Days'];
    const valid=traffic&&periods.every(key=>validCount(traffic[key]?.pv)&&validCount(traffic[key]?.uv)&&traffic[key].uv<=traffic[key].pv)&&Array.isArray(traffic.daily)&&traffic.daily.length===7&&new Set(traffic.daily.map(row=>row?.date)).size===7&&traffic.daily.every(row=>/^\d{4}-\d{2}-\d{2}$/.test(row?.date)&&Number.isFinite(Date.parse(row.date+'T00:00:00+08:00'))&&validCount(row.pv)&&validCount(row.uv)&&row.uv<=row.pv);
    if(!valid){unavailableTraffic('服务器尚未返回完整的访问统计，请确认已安装 PV 补丁并刷新重试。');return;}
    document.querySelectorAll('[data-traffic-metric]').forEach(el=>{const [period,key]=el.dataset.trafficMetric.split('.');el.textContent=formatNumber(traffic[period][key]);});
    const rows=traffic.daily.slice().sort((a,b)=>a.date.localeCompare(b.date));$('traffic-daily').replaceChildren();
    for(const day of rows){const row=document.createElement('tr'),date=document.createElement('th');date.scope='row';date.textContent=day.date;row.append(date);for(const key of ['pv','uv']){const cell=document.createElement('td');cell.textContent=formatNumber(day[key]);row.append(cell);}$('traffic-daily').append(row);}
    $('traffic-state').classList.remove('traffic-unavailable');
    const first=traffic.firstRecordedAt?new Date(traffic.firstRecordedAt):null;setText('traffic-state',first&&Number.isFinite(first.getTime())?'首次记录时间：'+dateFormatter.format(first)+'（北京时间）':'尚无访问记录，等待首次公开页面访问。');
  }
  function renderSummary(data){
    renderTraffic(data.traffic);
    const counts=data.counts||{};document.querySelectorAll('[data-metric]').forEach(el=>el.textContent=counts[el.dataset.metric]===undefined?'—':formatNumber(counts[el.dataset.metric]));document.querySelectorAll('[data-count]').forEach(el=>el.textContent=counts[el.dataset.count]===undefined?'—':formatNumber(counts[el.dataset.count]));
    const productHolder=$('product-breakdown');productHolder.replaceChildren();
    if(Array.isArray(data.products)){const totals=new Map(data.products.map(row=>[String(row.product_id??row.product??''),Number(row.count)||0]));const max=Math.max(1,...totals.values());for(const [id,label]of Object.entries(PRODUCTS)){const item=document.createElement('div');item.className='product-stat';const heading=document.createElement('div');heading.className='product-stat-heading';const name=document.createElement('span'),value=document.createElement('strong');name.textContent=label;value.textContent=formatNumber(totals.get(id)||0);heading.append(name,value);const bar=document.createElement('div');bar.className='product-bar';const fill=document.createElement('span');fill.style.width=Math.max(0,Math.min(100,(totals.get(id)||0)/max*100))+'%';bar.append(fill);item.append(heading,bar);productHolder.append(item);}}
    else{const p=document.createElement('p');p.className='muted';p.textContent='暂未返回产品分布。';productHolder.append(p);}
    const statusHolder=$('status-breakdown');statusHolder.replaceChildren();
    if(Array.isArray(data.statuses)){const totals=new Map(data.statuses.map(row=>[String(row.status),Number(row.count)||0]));for(const [id,label]of Object.entries(STATUSES)){const item=document.createElement('div');item.className='status-stat '+id;const value=document.createElement('strong'),name=document.createElement('span');value.textContent=formatNumber(totals.get(id)||0);name.textContent=label;item.append(value,name);statusHolder.append(item);}}
    else{const p=document.createElement('p');p.className='muted';p.textContent='暂未返回审核状态分布。';statusHolder.append(p);}
  }
  async function loadSummary(){setText('traffic-state','正在更新访问统计…');try{const data=await api('/api/admin/summary');if(!authorized)return false;renderSummary(data);$('summary-error').hidden=true;return true;}catch(error){if(!handleAuthError(error)){unavailableTraffic('访问统计更新未完成，请刷新重试。');$('summary-error').hidden=false;setText('summary-error','统计更新未完成。'+errorMessage(error));}return false;}}
  async function refreshAll(){if(!authorized||refreshing)return;refreshing=true;$('refresh-all').disabled=true;setText('connection-label','正在读取服务器数据');try{const results=await Promise.all([loadSummary(),loadRows()]);if(authorized)setText('connection-label',results.every(Boolean)?'已连接活动数据库':'部分数据读取未完成');}finally{refreshing=false;$('refresh-all').disabled=false;}}
  function switchDataset(next){if(!Object.hasOwn(DATASETS,next)||!authorized)return;dataset=next;page=1;rows=[];columns=[];total=null;const info=DATASETS[dataset];document.querySelectorAll('.dataset-tab').forEach(el=>{el.classList.toggle('active',el.dataset.dataset===dataset);if(el.dataset.dataset===dataset)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');});setText('table-title',info.title);setText('table-description',info.description);setText('dataset-key',dataset);setText('table-caption',info.title+'完整数据表');$('filter-query').placeholder=info.placeholder;$('filter-query').value='';$('product-filter').hidden=!info.product;$('filter-product').disabled=!info.product;if(!info.product)$('filter-product').value='';$('status-filter').hidden=dataset!=='bottles';$('filter-status').disabled=dataset!=='bottles';if(dataset!=='bottles')$('filter-status').value='';const noParticipant=['audit','traffic'].includes(dataset);$('participant-filter').hidden=noParticipant;$('filter-participant').disabled=noParticipant;if(noParticipant)$('filter-participant').value='';$('filter-error').hidden=true;$('column-picker').open=false;void loadRows();}
  function openDetail(row){currentRecord=row;setText('detail-dataset',DATASETS[dataset].title+' · 完整记录');const fields=$('record-fields');fields.replaceChildren();const ordered=[...columns.map(c=>c.key),...Object.keys(row).filter(key=>!columns.some(c=>c.key===key))];for(const key of ordered){if(!Object.hasOwn(row,key))continue;const item=document.createElement('div');item.className='record-field';const value=fullValue(row[key]);if(value.length>80||value.includes('\n')||typeof row[key]==='object'||/(?:message|text|snapshot|content|copy|metadata|note)/.test(key))item.classList.add('full-width');const title=document.createElement('div'),label=document.createElement('strong'),fieldKey=document.createElement('code'),content=document.createElement('pre');label.textContent=columns.find(c=>c.key===key)?.label||FIELD_LABELS[key]||key;fieldKey.textContent=key;content.textContent=value;title.append(label,fieldKey);item.append(title,content);fields.append(item);}$('detail-moderate').hidden=dataset!=='bottles'||!row.id;$('detail-feedback').hidden=true;$('raw-record').hidden=true;$('raw-record-text').value=JSON.stringify(row,null,2);$('detail-dialog').showModal();}
  function openModeration(row){moderatingRecord=row;setText('review-id',String(row.id));setText('review-status',statusName(row.status));setText('review-content',String(row.message??row.text??row.body??'未提供留言正文'));$('review-note').value='';$('moderation-error').hidden=true;document.querySelectorAll('input[name=moderation-status]').forEach(input=>input.checked=false);setText('moderation-confirmation','请选择这条留言的新状态后确认。');setText('confirm-moderation','确认更新状态');$('confirm-moderation').disabled=false;$('moderation-dialog').showModal();}
  function moderationPreview(){const value=document.querySelector('input[name=moderation-status]:checked')?.value;if(!value)return;const wording=value==='published'?'这条留言将进入公开海洋，可被其他活动参与者搜索和打捞。':value==='hidden'?'这条留言将从公开海洋隐藏，后台会保留完整记录。':'这条留言将标记为拒绝，不会进入公开海洋。';setText('moderation-confirmation',wording+' 本次操作会记入后台操作日志。');setText('confirm-moderation','确认'+(value==='published'?'发布':value==='hidden'?'隐藏':'拒绝')+'这条留言');}
  $('moderation-form').addEventListener('submit',async event=>{event.preventDefault();if(!moderatingRecord?.id)return;const status=document.querySelector('input[name=moderation-status]:checked')?.value;if(!Object.hasOwn(STATUSES,status)||status==='pending'){$('moderation-error').hidden=false;setText('moderation-error','请选择发布、隐藏或拒绝。');return;}const note=$('review-note').value.trim();$('confirm-moderation').disabled=true;$('moderation-error').hidden=true;try{await api('/api/admin/bottles/'+encodeURIComponent(String(moderatingRecord.id))+'/status',{method:'POST',body:JSON.stringify({status,note})});$('moderation-dialog').close();if($('detail-dialog').open)$('detail-dialog').close();toast('留言已更新为“'+statusName(status)+'”。');await refreshAll();}catch(error){if(!handleAuthError(error)){$('moderation-error').hidden=false;setText('moderation-error',errorMessage(error));}}finally{$('confirm-moderation').disabled=false;}});
  $('copy-record').addEventListener('click',async()=>{if(!currentRecord)return;const text=JSON.stringify(currentRecord,null,2);try{await navigator.clipboard.writeText(text);setText('detail-feedback','完整记录 JSON 已复制。');$('detail-feedback').hidden=false;}catch{$('raw-record').hidden=false;setText('detail-feedback','当前无法自动复制，请选中下方完整记录手动复制。');$('detail-feedback').hidden=false;$('raw-record-text').value=text;$('raw-record-text').focus();$('raw-record-text').select();}});
  $('detail-moderate').addEventListener('click',()=>{if(!currentRecord)return;const row=currentRecord;$('detail-dialog').close();openModeration(row);});
  $('dataset-nav').addEventListener('click',event=>{const button=event.target.closest('[data-dataset]');if(button)switchDataset(button.dataset.dataset);});
  $('filter-form').addEventListener('submit',event=>{event.preventDefault();if(!validateFilters())return;page=1;void loadRows();});
  $('clear-filters').addEventListener('click',()=>{$('filter-form').reset();$('filter-error').hidden=true;page=1;void loadRows();});
  $('previous-page').addEventListener('click',()=>{if(page>1){page--;void loadRows();}});$('next-page').addEventListener('click',()=>{if(total!==null&&page*limit<total){page++;void loadRows();}});
  $('show-all-columns').addEventListener('click',()=>{hiddenColumns.delete(dataset);renderColumnOptions();renderTable();});
  $('open-pending').addEventListener('click',()=>{if(!authorized)return;switchDataset('bottles');$('filter-status').value='pending';page=1;void loadRows();$('records-table').scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});});
  $('export-csv').addEventListener('click',event=>{if($('export-csv').getAttribute('aria-disabled')==='true'||!validateFilters()){event.preventDefault();return;}$('export-csv').href='/api/admin/export?'+queryString(false);toast('已发起 CSV 下载，文件包含当前筛选条件下的全部记录。');});
  async function signOut(event){event.preventDefault();const link=event.currentTarget;if(link.getAttribute('aria-disabled')==='true')return;link.setAttribute('aria-disabled','true');try{const data=await api('/api/admin/logout',{method:'POST',body:'{}'});const next=data.next==='/signout-with-chatgpt?return_to=%2Fadmin'?data.next:'/admin';window.location.assign(next);}catch(error){toast(errorMessage(error));}finally{link.removeAttribute('aria-disabled');}}
  for(const id of ['sign-out','sign-out-mobile'])$(id).addEventListener('click',signOut);
  $('refresh-all').addEventListener('click',refreshAll);$('retry-auth').addEventListener('click',authenticate);
  document.querySelectorAll('input[name=moderation-status]').forEach(input=>input.addEventListener('change',moderationPreview));
  document.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',()=>{const dialog=$(button.dataset.close);if(dialog=== $('moderation-dialog')&&$('confirm-moderation').disabled)return;dialog.close();}));
  for(const dialog of document.querySelectorAll('dialog'))dialog.addEventListener('cancel',event=>{if(dialog===$('moderation-dialog')&&$('confirm-moderation').disabled)event.preventDefault();});
  $('product-filter').hidden=true;$('filter-product').disabled=true;
  void authenticate();
})();
