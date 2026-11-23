(() => {
  'use strict';
  const $ = id => document.getElementById(id), root=$('bib-gratitude');
  const config=window.CAMPAIGN, ocean=window.OCEAN_CONTENT, api=window.CampaignAPI;
  const KEY='mexc-gratitude-ocean-v1';
  let generation=0, oceanVisited=false, incoming=[], lastSent=null, sharedBottle=null;
  let sharedStats=null, networkNotice='serverLoading', statsRequest=0, discoveryRequest=0, searchRequest=0, searchPage=1, searchRemote=[], searchRemoteTotal=0, searchKey='', sending=false;
  let letterAttempt=null, bottleAttempt=null;const serverBottles=new Map();
  let lang='en', current=null, stage='start', selected='futures', found=null, shareMode='letter', busy=false, lastFound='', storageOK=true, toastTimer;
  const strings=()=>({...config.ui[lang],...ocean.ui[lang]});
  const parts=value=>typeof Intl.Segmenter==='function'?[...new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(value)]:Array.from(value);
  const graphemes=parts;
  const length=value=>parts(value).length;
  const cleanName=value=>value.normalize('NFC').trim().replace(/\s+/g,' ');
  const unsafe=/[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f<>@]|https?:|www\./i;
  const unsafeMessage=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f<>@]|https?:|www\./i;
  const validName=value=>value.length>0&&length(value)<=24&&!unsafe.test(value);
  const validAlias=value=>typeof value==='string'&&(!value||validName(value));
  function normalizeBottle(value){
    if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(value.id)||typeof value.text!=='string')return null;
    const text=value.text.normalize('NFC').trim();
    const sender=value.sender===undefined?'':value.sender,recipient=value.recipient===undefined?'':value.recipient;
    if(!validAlias(sender)||!validAlias(recipient)||length(text)<10||length(text)>280||unsafeMessage.test(text))return null;
    if(value.lang!==undefined&&!['en','zh'].includes(value.lang))return null;
    return {id:value.id,text,sender:cleanName(sender),recipient:cleanName(recipient),lang:value.lang||'en'};
  }
  let state={joined:false,messages:[],opened:0};
  try{
    const raw=localStorage.getItem(KEY);
    if(raw){const data=JSON.parse(raw);state={joined:data.joined===true,opened:Number.isSafeInteger(data.opened)&&data.opened>=0?data.opened:0,messages:Array.isArray(data.messages)?data.messages.map(normalizeBottle).filter(Boolean).map(m=>({...m,persistent:true})):[]};}
  }catch{storageOK=false;}
  function commit(){
    try{localStorage.setItem(KEY,JSON.stringify({joined:state.joined,opened:state.opened,messages:state.messages.map(({id,text,lang,sender='',recipient=''})=>({id,text,lang,sender,recipient}))}));state.messages.forEach(m=>m.persistent=true);storageOK=true;}
    catch{storageOK=false;}
    storageNotice();return storageOK;
  }
  function storageNotice(message){const text=networkNotice?strings()[networkNotice]:!storageOK?(message||strings().storageUnavailable):'';$('storage-notice').hidden=!text;$('storage-notice').textContent=text||'';}
  const uuid=()=>api.uuid();
  function apiError(error){return error?.status===429||error?.code==='RATE_LIMITED'?strings().rateLimited:strings().serverUnavailable;}
  async function refreshStats(){const request=++statsRequest;try{const data=await api.stats();if(request!==statsRequest)return;for(const key of ['participants','submittedBottles','publishedBottles','opened'])if(!Number.isSafeInteger(data[key])||data[key]<0)throw Error('Invalid totals');sharedStats=data;networkNotice=null;updateStats();storageNotice();}catch{if(request!==statsRequest)return;networkNotice=sharedStats?'statsStale':'statsUnavailable';updateStats();storageNotice();}}
  function track(type,{entityId,productId,locale=lang}={}){return api.event({type,...(entityId?{entityId}:{}),...(productId?{productId}:{}),locale}).then(()=>refreshStats()).catch(()=>{});}
  function normalServerBottle(value){const bottle=normalizeBottle(value);return bottle?{...bottle,key:'server-'+bottle.id,server:true,status:value.status||'published',created_at:value.created_at,source:'server'}:null;}
  function showToast(text){clearTimeout(toastTimer);$('toast').textContent=text;$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,5500);}
  const animationIds=new WeakMap();
  function animateCount(node,value){
    const old=Number(node.dataset.value||0);node.dataset.value=String(value);
    if(animationIds.has(node))cancelAnimationFrame(animationIds.get(node));
    if(old===value||matchMedia('(prefers-reduced-motion: reduce)').matches){node.textContent=value.toLocaleString();return;}
    node.classList.remove('counter-pop');void node.offsetWidth;node.classList.add('counter-pop');
    const start=performance.now();function tick(now){const p=Math.min(1,(now-start)/650);node.textContent=Math.round(old+(value-old)*(1-(1-p)**3)).toLocaleString();if(p<1)animationIds.set(node,requestAnimationFrame(tick));}animationIds.set(node,requestAnimationFrame(tick));
  }
  function updateStats(){if(!sharedStats){for(const id of ['bl-people','bl-sent-count','bl-open-count','bl-done-count'])$(id).textContent='—';return;}animateCount($('bl-people'),sharedStats.participants);animateCount($('bl-sent-count'),sharedStats.submittedBottles);animateCount($('bl-open-count'),sharedStats.opened);animateCount($('bl-done-count'),sharedStats.participants);}
  const bindings={
    '#collection-notice':'collectionNotice','#search-more':'searchMore','#sent-desc':'sentDesc','#opened-desc':'openedDesc','#skip-letter':'skipLetter','#skip-letter-hint':'skipLetterHint','#sender-label':'senderLabel','#sender-help':'senderHelp','#recipient-label':'recipientLabel','#recipient-help':'recipientHelp','#search-label':'searchLabel','#search-scope':'searchScope','#search-submit':'searchButton','#search-clear':'searchClear','#copy-found-bottle':'copyBottleLink','#copy-sent-bottle':'copyBottleLink','#share-found-bottle':'shareBottle','#share-sent-bottle':'shareBottle','#found-link-privacy':'bottleLinkPrivacy','#sent-link-privacy':'bottleLinkPrivacy',
    '#bl-start .eyebrow':'heroEyebrow','#bl-start>.sub':'heroIntro','.counter>div:first-child':'counterEyebrow','.counttitle':'counterTitle','.countsub':'counterDesc','.minis>div:first-child span':'sentLabel','.minis>div:last-child span':'openedLabel','.counter>.hint':'counterDisclosure','label[for="bl-name"]':'nameLabel','#name-help':'nameHelp','#product-label':'productLabel','#bl-next':'receiveLetter',
    '#bl-letter .eyebrow':'letterEyebrow','#bl-letter h1':'letterTitle','#bl-letter>.sub':'letterIntro','#bl-letter .letter>small':'letterBrand','#sample-badge':'sampleLetter','#bl-close':'signoff','#bl-ocean-next':'exploreOcean','#edit-letter':'editLetter','#download':'saveCard','#copy-link':'copyLink','#link-disclosure':'linkPrivacy',
    '#bl-ocean .eyebrow':'oceanEyebrow','#bl-ocean h1':'oceanTitle','#bl-ocean>.sub':'oceanIntro','#bl-write-choice b':'sendBottle','#bl-write-choice small':'sendBottleDesc','#bl-read-choice b':'findBottle','#bl-read-choice small':'findBottleDesc','#bl-ocean>.hint':'oceanDisclosure',
    '#bl-write .eyebrow':'writeEyebrow','#bl-write h1':'writeTitle','#bl-write>.sub':'writeIntro','label[for="bl-message"]':'messageLabel','#message-help':'messageHelp','#bottle-form label:has(#bl-consent) span':'consent','#bl-send':'setSail',
    '#bl-read .eyebrow':'readEyebrow','#bl-read h1':'readTitle','#bl-read>.sub':'readIntro','#bl-read .letter>small':'foundBrand','#bl-author':'anonymousAuthor','#bl-another':'findAnother','#bl-pass':'passItOn',
    '#bl-done .eyebrow':'doneEyebrow','#bl-done h1':'doneTitle','#bl-done .sub':'doneIntro','#bl-explore':'exploreMore','.footer>p':'footer','#about-button':'about','#reset-button':'resetDemo','#reset-title':'resetTitle','#reset-description':'resetDescription','#cancel-reset':'cancel','#confirm-reset':'confirmReset'
  };
  const htmlKeys=new Set(['letterTitle','oceanTitle','writeTitle','readTitle','doneTitle']);
  function localize(){
    clearTimeout(toastTimer);$('toast').hidden=true;
    document.documentElement.lang=lang;document.title=strings().pageTitle;
    for(const [selector,key] of Object.entries(bindings)){const el=document.querySelector(selector);if(!el)continue;if(htmlKeys.has(key))el.innerHTML=strings()[key];else el.textContent=strings()[key];}
    const hero=document.querySelector('#bl-start h1');hero.replaceChildren();hero.append(document.createTextNode(strings().heroLine1),document.createElement('br'));const em=document.createElement('em');em.textContent=strings().heroLine2;hero.append(em,document.createElement('br'),document.createTextNode(strings().heroLine3));
    document.querySelectorAll('[data-t]').forEach(el=>{if(strings()[el.dataset.t])el.textContent=strings()[el.dataset.t];});
    $('bl-en').classList.toggle('active',lang==='en');$('bl-zh').classList.toggle('active',lang==='zh');$('bl-en').setAttribute('aria-pressed',String(lang==='en'));$('bl-zh').setAttribute('aria-pressed',String(lang==='zh'));
    $('bottle-sender').placeholder=strings().senderPlaceholder;$('bottle-recipient').placeholder=strings().recipientPlaceholder;$('bottle-query').placeholder=strings().searchPlaceholder;
    $('bl-name').placeholder=strings().namePlaceholder;$('bl-message').placeholder=strings().messagePlaceholder;
    $('bl-back-write').textContent='← '+strings().backOcean;$('bl-back-read').textContent='← '+strings().backOcean;
    $('bl-share-letter').textContent='𝕏 '+strings().shareX;$('bl-share-done').textContent='𝕏 '+strings().shareX;
    $('about-content').innerHTML=strings().aboutBody;
    $('bl-done').querySelector('.hint').textContent=lastSent?.server&&lastSent.status==='pending'?strings().pendingSaved:strings().savedLocal;
    if(lastSent?.server&&lastSent.status==='pending')document.querySelector('#bl-done .sub').textContent=strings().pendingIntro;
    document.querySelectorAll('.close-button').forEach(el=>el.setAttribute('aria-label',strings().close));
    const steps=['stepStart','stepLetter','stepOcean'];['start','letter','ocean'].forEach((id,i)=>$('step-'+id).setAttribute('aria-label',`${i+1}. ${strings()[steps[i]]}`));
    renderProducts();if(current)renderLetter();if(found)renderFound();if($('bottle-query').value.trim())searchBottles(false);storageNotice();
    if($('share-dialog').open)prepareShare();if(busy)$('bl-next').textContent=strings().generating;if(sending)$('bl-send').textContent=strings().sending;
    $('bl-error').hidden=true;$('bl-write-error').hidden=true;$('bl-name').removeAttribute('aria-invalid');
  }
  function renderProducts(){
    const grid=$('bl-products');grid.replaceChildren();
    const emojis={futures:'📈',spot:'💠',earn:'🌱',vvip:'👑',ai:'✦',referral:'🤝'};
    const ids=[...ocean.productOrder];
    for(const id of ids){const p=config.products.find(p=>p.id===id);const label=document.createElement('label');label.className='product';const input=document.createElement('input');input.type='radio';input.name='product';input.value=id;input.checked=selected===id;const tile=document.createElement('span');tile.className='tile';const icon=document.createElement('span');icon.className='emoji';icon.textContent=emojis[id];icon.setAttribute('aria-hidden','true');const name=document.createElement('span');name.className='name';name.textContent=p.name[lang];tile.append(icon,name);label.append(input,tile);grid.append(label);input.addEventListener('change',()=>{selected=id;$('bl-error').hidden=true;});}
  }
  function displayLetter(letter){
    const compact=value=>value.replace(/\s/gu,'');
    const first=letter.paragraphs[0];
    if(first&&letter.headline&&compact(first).startsWith(compact(letter.headline)))return {headline:first,paragraphs:letter.paragraphs.slice(1)};
    return letter;
  }
  function renderLetter(){if(!current)return;const letter=displayLetter(current.product.letter[lang]);$('bl-dear').textContent=strings().greeting.replace('{name}',current.name);$('letter-headline').textContent=letter.headline;$('bl-body').replaceChildren(...letter.paragraphs.map(text=>{const p=document.createElement('p');p.textContent=text;return p;}));$('bl-sign').textContent=current.product.team[lang];$('sample-badge').hidden=!!current.product.approved;}
  function show(next,focus=true){
    ++discoveryRequest;if(busy)cancelGeneration();stage=next;if(['ocean','write','read','done'].includes(next))oceanVisited=true;document.querySelectorAll('.main>section').forEach(section=>{const active=section.id==='bl-'+next;section.hidden=!active;section.classList.toggle('hidden',!active);});
    const step=next==='start'?0:next==='letter'?1:2;
    ['start','letter','ocean'].forEach((id,i)=>{const b=$('step-'+id);b.classList.toggle('on',i<=step&&(i!==1||!!current));b.disabled=i===1?!current:i===2?!oceanVisited:false;b.removeAttribute('aria-current');if(i===step)b.setAttribute('aria-current','step');});
    if(next==='letter')renderLetter();updateStats();
    if(focus){const h=$('bl-'+next).querySelector('h1');h.tabIndex=-1;h.focus({preventScroll:true});const top=document.querySelector('#bib-gratitude .main').getBoundingClientRect().top+window.scrollY-20;window.scrollTo({top:Math.max(0,top),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}
  }
  function formError(message,field){$('bl-error').textContent=message;$('bl-error').hidden=false;$('bl-name').setAttribute('aria-invalid','true');field.focus();}
  $('letter-form').addEventListener('submit',async event=>{
    event.preventDefault();if(busy)return;const name=cleanName($('bl-name').value);
    if(!name)return formError(strings().emptyName,$('bl-name'));
    if(length(name)>24)return formError(strings().longName,$('bl-name'));
    if(!validName(name))return formError(strings().invalidName,$('bl-name'));
    const product=config.products.find(p=>p.id===selected);if(!product)return formError(strings().emptyProduct,document.querySelector('input[name=product]'));
    const request=++generation;busy=true;$('bl-next').disabled=true;$('bl-next').textContent=strings().generating;$('letter-form').setAttribute('aria-busy','true');
    const locale=lang,fingerprint=JSON.stringify({name,product:product.id,locale});
    if(letterAttempt?.fingerprint!==fingerprint)letterAttempt={fingerprint,id:uuid()};
    const attempt=letterAttempt;
    try{
      const receipt=await api.letter({id:attempt.id,product:product.id,nickname:name,locale});
      if(request!==generation)return;
      current={name,product,receiptId:receipt.id||attempt.id};letterAttempt=null;busy=false;$('bl-next').disabled=false;$('letter-form').setAttribute('aria-busy','false');networkNotice=null;localize();show('letter');$('status').textContent=strings().letterReady;refreshStats();
      try{history.replaceState(null,'',location.pathname+location.search);}catch{}
    }catch(error){if(request!==generation)return;busy=false;$('bl-next').disabled=false;$('bl-next').textContent=strings().receiveLetter;$('letter-form').setAttribute('aria-busy','false');$('bl-error').textContent=apiError(error);$('bl-error').hidden=false;}

  });
  $('bl-name').addEventListener('input',()=>{$('bl-error').hidden=true;$('bl-name').removeAttribute('aria-invalid');});
  $('bl-en').addEventListener('click',()=>{lang='en';localize();});$('bl-zh').addEventListener('click',()=>{lang='zh';localize();});
  $('step-start').onclick=()=>show('start');$('step-letter').onclick=()=>current&&show('letter');$('step-ocean').onclick=()=>oceanVisited&&show('ocean');$('edit-letter').onclick=()=>{show('start');$('bl-name').focus();};
  $('skip-letter').onclick=()=>{cancelGeneration();show('ocean');track('ocean_enter');};
  $('bl-ocean-next').onclick=()=>{show('ocean');track('ocean_enter');};$('bl-write-choice').onclick=()=>{if(!$('bottle-sender').value&&current)$('bottle-sender').value=current.name;show('write');};$('bl-back-write').onclick=()=>show('ocean');$('bl-back-read').onclick=()=>show('ocean');$('bl-explore').onclick=()=>show('ocean');$('bl-pass').onclick=()=>show('write');
  function cancelGeneration(){++generation;busy=false;$('bl-next').disabled=false;$('bl-next').textContent=strings().receiveLetter;$('letter-form').setAttribute('aria-busy','false');}
  const bottleText=bottle=>bottle.sample?bottle.sample[lang]:bottle.text;
  function localPool(){return [...ocean.samples.map(sample=>({id:'sample-'+sample.id,key:'sample-'+sample.id,sample,sender:'',recipient:''})),...state.messages.map(b=>({...b,key:'local-'+b.id})),...incoming.map(b=>({...b,key:'shared-'+b.id,shared:true}))];}
  function pool(){return [...localPool(),...serverBottles.values()];}
  function address(bottle){return [bottle.sender?strings().bottleFrom.replace('{sender}',bottle.sender):'',bottle.recipient?strings().bottleTo.replace('{recipient}',bottle.recipient):''].filter(Boolean).join(' · ');}
  function bottleSource(bottle){return bottle.server?(bottle.status==='published'?strings().serverSource:bottle.status==='pending'?strings().pendingSource:strings().hiddenSource):bottle.sample?strings().sampleSource:bottle.shared?strings().sharedSource:(bottle.persistent?strings().localSource:strings().sessionSource);}
  function renderFound(){
    if(!found)return;$('bl-found-message').textContent=bottleText(found);
    $('bl-author').textContent=found.sender?'— '+found.sender:strings().anonymousAuthor;
    $('found-address').textContent=address(found);$('found-address').hidden=!address(found);
    $('found-source').textContent=bottleSource(found);
  }
  function openBottle(bottle,preserve=false){
    found=bottle;lastFound=bottle.key;renderFound();$('status').textContent=strings().bottleFound;
    if(bottle.server){serverBottles.set(bottle.id,bottle);if(bottle.status==='published')track('bottle_open',{entityId:bottle.id});}
    if(!preserve){const p=new URLSearchParams(location.hash.slice(1));if(p.has('bottle')||p.has('bottleId'))try{history.replaceState(null,'',location.pathname+location.search);}catch{}}
  }
  function clearSearch(){++searchRequest;searchKey='';searchPage=1;searchRemote=[];searchRemoteTotal=0;$('bottle-query').value='';$('search-status').textContent='';$('search-results').replaceChildren();$('search-results').hidden=true;$('search-clear').hidden=true;$('search-more').hidden=true;$('search-submit').disabled=false;$('search-more').disabled=false;}
  async function pick(){
    clearSearch();const request=++discoveryRequest,expectedStage=stage;const button=stage==='read'?$('bl-another'):$('bl-read-choice');button.disabled=true;
    try{
      const response=await api.random(found?.server?found.id:'');if(request!==discoveryRequest||stage!==expectedStage)return false;
      const bottle=response.bottle?normalServerBottle(response.bottle):null;
      if(bottle){networkNotice=null;openBottle(bottle);storageNotice();return true;}
      const all=localPool(),options=all.filter(b=>b.key!==lastFound),available=options.length?options:all;
      if(available.length){openBottle(available[Math.floor(Math.random()*available.length)]);return true;}
      showToast(strings().searchEmpty);return false;
    }catch(error){if(request!==discoveryRequest||stage!==expectedStage)return false;networkNotice='serverUnavailable';storageNotice();showToast(apiError(error));return false;}
    finally{button.disabled=false;}
  }
  const normalizeSearch=value=>value.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase();
  function renderSearchResults(query,failed=false){
    const matches=localPool().filter(b=>normalizeSearch([bottleText(b),b.sender||'',b.recipient||''].join(' ')).includes(query));
    const map=new Map();for(const bottle of [...matches,...searchRemote])map.set(bottle.key,bottle);
    for(const bottle of serverBottles.values())if(bottle.status==='pending'&&normalizeSearch([bottle.text,bottle.sender,bottle.recipient].join(' ')).includes(query))map.set(bottle.key,bottle);
    const rows=[...map.values()],results=$('search-results');results.replaceChildren();
    const total=searchRemoteTotal+rows.filter(b=>!b.server||b.status==='pending').length;
    $('search-status').textContent=failed?strings().searchFailed:total?((searchRemoteTotal>searchRemote.length)?strings().searchPartial.replace('{shown}',rows.length).replace('{total}',searchRemoteTotal):strings().searchResults.replace('{count}',total)):strings().searchEmpty;
    for(const bottle of rows){const li=document.createElement('li'),button=document.createElement('button');button.type='button';button.className='search-result';const title=document.createElement('strong');title.textContent=address(bottle)||strings().anonymousSender;const preview=document.createElement('span');const text=bottleText(bottle);preview.textContent=Array.from(text).slice(0,100).join('')+(Array.from(text).length>100?'…':'');const source=document.createElement('span');source.className='provenance';source.textContent=bottleSource(bottle);button.append(title,preview,source);button.onclick=()=>{openBottle(bottle);$('bl-found-message').tabIndex=-1;$('bl-found-message').focus({preventScroll:true});};li.append(button);results.append(li);}
    results.hidden=!rows.length;$('search-more').hidden=failed||searchRemote.length>=searchRemoteTotal;
  }
  async function searchBottles(trackSearch=true,more=false){
    const query=normalizeSearch($('bottle-query').value);if(!query){clearSearch();return;}
    $('search-clear').hidden=false;
    if(length(query)>80||/[\u0000-\u001f\u007f-\u009f]/.test(query)){$('search-status').textContent=strings().searchInvalid;$('search-results').hidden=true;$('search-more').hidden=true;return;}
    const request=++searchRequest;if(!more||query!==searchKey){searchRemote=[];searchPage=1;searchRemoteTotal=0;searchKey=query;}
    $('search-status').textContent=strings().searchLoading;$('search-submit').disabled=true;$('search-more').disabled=true;
    try{
      const page=more?searchPage+1:1,response=await api.search(query,page);if(request!==searchRequest)return;
      const rows=Array.isArray(response.bottles)?response.bottles.map(normalServerBottle).filter(Boolean):[];
      searchRemote=more?[...searchRemote,...rows]:rows;searchRemoteTotal=Number.isSafeInteger(response.total)?response.total:searchRemote.length;searchPage=page;
      for(const bottle of rows)serverBottles.set(bottle.id,bottle);renderSearchResults(query);if(trackSearch&&!more)track('bottle_search');
    }catch{if(request===searchRequest){searchRemote=[];searchRemoteTotal=0;renderSearchResults(query,true);}}
    finally{if(request===searchRequest){$('search-submit').disabled=false;$('search-more').disabled=false;}}
  }
  $('search-form').addEventListener('submit',event=>{event.preventDefault();searchBottles();});$('search-more').onclick=()=>searchBottles(false,true);
  $('search-clear').onclick=()=>{clearSearch();$('search-submit').disabled=false;$('bottle-query').focus();};
  $('bottle-query').addEventListener('input',()=>{++searchRequest;$('search-submit').disabled=false;if(!$('bottle-query').value)clearSearch();});
  $('bl-read-choice').onclick=async()=>{if(await pick())show('read');};$('bl-another').onclick=()=>pick();
  $('bl-message').addEventListener('input',()=>{$('bl-char').textContent=length($('bl-message').value);$('bl-char').style.color=length($('bl-message').value)>280?'#ad3838':'';$('bl-write-error').hidden=true;$('bl-message').removeAttribute('aria-invalid');});
  $('bl-consent').onchange=()=>{$('bl-write-error').hidden=true;};
  $('bottle-form').addEventListener('submit',async event=>{
    event.preventDefault();if(sending)return;const text=$('bl-message').value.normalize('NFC').trim();const sender=cleanName($('bottle-sender').value),recipient=cleanName($('bottle-recipient').value);
    for(const id of ['bottle-sender','bottle-recipient'])$(id).removeAttribute('aria-invalid');
    for(const [value,id] of [[sender,'bottle-sender'],[recipient,'bottle-recipient']])if(!validAlias(value)){$('bl-write-error').textContent=strings().invalidAlias;$('bl-write-error').hidden=false;$(id).setAttribute('aria-invalid','true');$(id).focus();return;}
    let error='';if(length(text)<10)error=strings().shortMessage;else if(length(text)>280)error=strings().longMessage;else if(unsafeMessage.test(text))error=strings().invalidMessage;
    if(error){$('bl-write-error').textContent=error;$('bl-write-error').hidden=false;$('bl-message').setAttribute('aria-invalid','true');$('bl-message').focus();return;}
    if(!$('bl-consent').checked){$('bl-write-error').textContent=strings().missingConsent;$('bl-write-error').hidden=false;$('bl-consent').focus();return;}
    const locale=lang,fingerprint=JSON.stringify({text,sender,recipient,locale});if(bottleAttempt?.fingerprint!==fingerprint)bottleAttempt={fingerprint,id:uuid()};const attempt=bottleAttempt;
    const submissionFields=['bottle-sender','bottle-recipient','bl-message','bl-consent'].map($);submissionFields.forEach(field=>field.disabled=true);
    sending=true;$('bl-send').disabled=true;$('bl-send').textContent=strings().sending;$('bottle-form').setAttribute('aria-busy','true');$('bl-write-error').hidden=true;
    try{
      const response=await api.sendBottle({id:attempt.id,text,sender,recipient,locale,consent:true,consentVersion:'2026-11-23-v1'});const sent=normalServerBottle(response.bottle);if(!sent)throw Error('Invalid bottle response');
      lastSent=sent;serverBottles.set(sent.id,sent);bottleAttempt=null;networkNotice=null;
      $('bl-message').value='';$('bottle-sender').value='';$('bottle-recipient').value='';$('bl-char').textContent='0';$('bl-consent').checked=false;$('bl-write-error').hidden=true;
      localize();if(stage==='write')show('done');else showToast(strings().messageSaved);$('status').textContent=strings().messageSaved;refreshStats();
    }catch(error){$('bl-write-error').textContent=apiError(error);$('bl-write-error').hidden=false;if(stage!=='write')showToast(apiError(error));}
    finally{sending=false;submissionFields.forEach(field=>field.disabled=false);$('bl-send').disabled=false;$('bl-send').textContent=strings().setSail;$('bottle-form').setAttribute('aria-busy','false');}
  });
  function sharedURL(){const url=new URL(location.href);url.search='';url.hash=new URLSearchParams({note:'1',name:current.name,product:current.product.id,lang}).toString();return url.href;}
  function campaignURL(){return location.origin+location.pathname;}
  function bottleURL(bottle){
    if(bottle.server)return campaignURL()+'#'+new URLSearchParams({bottleId:bottle.id}).toString();
    const data={v:1,id:bottle.id,text:bottleText(bottle),sender:bottle.sender||'',recipient:bottle.recipient||'',lang};
    const url=new URL(campaignURL());url.hash=new URLSearchParams({bottle:'1',data:JSON.stringify(data)}).toString();
    if(url.hash.length>20000)throw Error(strings().bottleLinkTooLong);return url.href;
  }
  function postText(){
    if(shareMode==='bottle'&&sharedBottle?.server&&sharedBottle.status!=='published')return strings().pendingShareText;
    if(shareMode==='bottle')return sharedBottle===lastSent?strings().shareOwnBottleText:strings().shareFoundBottleText;
    return shareMode==='done'?strings().shareDoneText:strings().shareLetterText.replace('{name}',current.name).replace('{product}',current.product.name[lang].replace(/^MEXC\s+/i,''));
  }
  function prepareShare(){
    if(shareMode==='letter'&&!current)return;
    $('post-name').textContent=shareMode==='letter'?current.name:strings().postAccount;document.querySelector('[data-t=shareNote]').hidden=shareMode!=='letter';$('post-text').textContent=postText();
    document.querySelector('[data-t=shareDisclosure]').textContent=shareMode==='letter'?strings().shareDisclosure:shareMode==='bottle'?(sharedBottle?.server&&sharedBottle.status!=='published'?(sharedBottle.status==='pending'?strings().pendingShareDisclosure:strings().hiddenSource):strings().shareBottleDisclosure):strings().shareDoneDisclosure;
    const url=new URL('https://twitter.com/intent/tweet');url.search=new URLSearchParams({text:postText(),url:shareMode==='letter'?sharedURL():shareMode==='bottle'?bottleURL(sharedBottle):campaignURL()}).toString();$('x-intent').href=url.href;$('share-result').hidden=true;
  }
  function openShare(mode,bottle){shareMode=mode;sharedBottle=bottle||null;try{prepareShare();$('share-dialog').showModal();track(mode==='letter'?'letter_share_click':mode==='bottle'?'bottle_share_click':'campaign_share_click',{entityId:mode==='letter'?current?.receiptId:bottle?.server?bottle.id:undefined,productId:mode==='letter'?current?.product.id:undefined});}catch(error){showToast(error.message);}}
  $('bl-share-letter').onclick=()=>openShare('letter');$('bl-share-done').onclick=()=>openShare('done');
  $('share-found-bottle').onclick=()=>found&&openShare('bottle',found);$('share-sent-bottle').onclick=()=>lastSent&&openShare('bottle',lastSent);
  $('x-intent').onclick=()=>{$('share-result').textContent=strings().xOpened;$('share-result').hidden=false;};
  async function copyURL(url,kind){
    try{await navigator.clipboard.writeText(url);showToast(kind==='bottle'?strings().bottleLinkCopied:strings().copied);track(kind==='bottle'?'bottle_link_copy':'letter_link_copy',{entityId:kind==='bottle'&&sharedBottle?.server?sharedBottle.id:kind==='letter'?current?.receiptId:undefined,productId:kind==='letter'?current?.product.id:undefined});}
    catch{
      openShare(kind==='bottle'?'bottle':'letter',sharedBottle);const status=$('share-result');status.replaceChildren();status.hidden=false;const p=document.createElement('p');p.textContent=kind==='bottle'?strings().bottleLinkFailed:strings().copyFailed;const input=document.createElement('input');input.readOnly=true;input.value=url;input.setAttribute('aria-label',kind==='bottle'?strings().copyBottleLink:strings().copiedLink);status.append(p,input);input.focus();input.select();
    }
  }
  $('copy-link').onclick=()=>current&&copyURL(sharedURL(),'letter');
  async function copyBottle(bottle){if(!bottle)return;sharedBottle=bottle;try{await copyURL(bottleURL(bottle),'bottle');}catch(error){showToast(error.message);}}
  $('copy-found-bottle').onclick=()=>copyBottle(found);$('copy-sent-bottle').onclick=()=>copyBottle(lastSent);
  // Lay out the complete letter before allocating the export canvas, so long
  // team copy keeps its font size and the card grows without clipping text.
  function cardLines(ctx,text,maxWidth,textLang){
    const chars=value=>graphemes(value).map(part=>typeof part==='string'?part:part.segment),lines=[];
    for(const paragraph of String(text).split(/\r?\n/)){
      const units=textLang==='zh'?chars(paragraph):paragraph.split(/(\s+)/).flatMap(word=>ctx.measureText(word).width>maxWidth?chars(word):[word]);
      let line='';
      for(const unit of units){
        if(ctx.measureText(line+unit).width>maxWidth&&line){lines.push(line.trim());line=unit.trimStart();}
        else line+=unit;
      }
      lines.push(line.trim());
    }
    return lines;
  }
  $('download').addEventListener('click',async()=>{
    if(!current)return;
    const cardLang=lang,cardProduct=current.product,cardName=current.name,receiptId=current.receiptId,cardStrings=strings(),cardLetter=displayLetter(current.product.letter[lang]);
    const button=$('download');button.disabled=true;button.textContent=cardStrings.saving;
    try{
      await document.fonts.ready;
      const measureCanvas=document.createElement('canvas'),measure=measureCanvas.getContext('2d');
      if(!measure)throw Error('Canvas unavailable');
      const blocks=[];let cursor=360;
      function addBlock(value,font,color,size,lineHeight,gap){
        measure.font=font;const lines=cardLines(measure,value,900,cardLang);
        const firstBaseline=cursor+size;
        blocks.push({lines,font,color,firstBaseline,lineHeight});
        cursor=firstBaseline+(lines.length-1)*lineHeight+Math.ceil(size*.25)+gap;
      }
      addBlock(cardStrings.greeting.replace('{name}',cardName),'400 64px Georgia,serif','#213d64',64,76,25);
      addBlock(cardLetter.headline,'400 52px Georgia,serif','#0057ff',52,62,24);
      const bodySize=cardLang==='zh'?30:29;
      for(const paragraph of cardLetter.paragraphs)addBlock(paragraph,`400 ${bodySize}px Inter,sans-serif`,'#526581',bodySize,47,22);
      const signoffY=Math.max(1110,cursor+58),signatureY=signoffY+50,footerLineY=signatureY+40,paperBottom=footerLineY+85;
      const canvas=document.createElement('canvas');canvas.width=1200;canvas.height=Math.ceil(paperBottom+215);
      const c=canvas.getContext('2d');if(!c)throw Error('Canvas unavailable');
      c.fillStyle='#0757e9';c.fillRect(0,0,canvas.width,canvas.height);
      c.strokeStyle='#ffffff16';c.lineWidth=2;
      for(const r of [350,480,610,740]){c.beginPath();c.arc(600,660,r,0,Math.PI*2);c.stroke();}
      c.font='500 22px Inter,sans-serif';c.fillStyle='#c5d9ff';c.fillText('GRATEFUL TOGETHER',90,83);
      c.textAlign='right';c.fillText('MEXC / 2026',1110,83);c.textAlign='left';
      c.fillStyle='#fffdf6';c.fillRect(90,135,1020,paperBottom-135);
      const logo=$('brand-logo');
      if(logo?.complete&&logo.naturalWidth)c.drawImage(logo,140,127,809,150,150,180,200,37);
      c.textAlign='right';c.fillStyle='#a38a69';c.font='500 18px Inter,sans-serif';
      if(!cardProduct.approved)c.fillText(cardStrings.previewCopy,1050,213);c.textAlign='left';
      c.strokeStyle='#e3dfd5';c.beginPath();c.moveTo(150,260);c.lineTo(1050,260);c.stroke();
      c.fillStyle='#a38a69';c.font='500 18px Inter,sans-serif';c.fillText(cardStrings.letterOccasion,150,320);
      for(const block of blocks){
        c.fillStyle=block.color;c.font=block.font;
        block.lines.forEach((line,index)=>c.fillText(line,150,block.firstBaseline+index*block.lineHeight));
      }
      c.font='400 26px Inter,sans-serif';c.fillStyle='#85909a';c.fillText(cardStrings.signoff,150,signoffY);
      c.font='600 31px Inter,sans-serif';c.fillStyle='#305b95';c.fillText(cardProduct.team[cardLang],150,signatureY);
      c.fillStyle='#b58f5d';c.font='400 84px Georgia,serif';c.fillText('♡',958,signatureY);
      c.strokeStyle='#e3dfd5';c.beginPath();c.moveTo(150,footerLineY);c.lineTo(1050,footerLineY);c.stroke();
      c.font='400 18px Inter,sans-serif';c.fillStyle='#9a9fa4';c.fillText(cardStrings.letterFooter,150,footerLineY+42);
      c.fillStyle='#e0ecff';c.textAlign='center';c.font='400 48px Georgia,serif';c.fillText(cardLang==='en'?'BETTER IS BUILT. TOGETHER.':'更好的未来，你我共建。',600,paperBottom+95);
      c.font='400 21px Inter,sans-serif';c.fillStyle='#b9d2ff';c.fillText('#MEXCThanksgiving  #BetterIsBuilt',600,paperBottom+150);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));if(!blob)throw Error('Image export failed');
      const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`MEXC-Thanks-${cardProduct.id}-${cardLang}.png`;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
      showToast(cardStrings.saved);track('letter_download',{entityId:receiptId,productId:cardProduct.id,locale:cardLang});
    }catch(error){console.error('Card export:',error);showToast(cardStrings.saveFailed);}
    finally{button.disabled=false;button.textContent=strings().saveCard;}
  });


  $('about-button').onclick=()=>$('about-dialog').showModal();$('close-about').onclick=()=>$('about-dialog').close();
  $('reset-button').onclick=()=>{$('reset-error').hidden=true;$('reset-dialog').showModal();};$('cancel-reset').onclick=()=>$('reset-dialog').close();
  $('confirm-reset').onclick=()=>{
    if(sending){showToast(strings().sending);return;}
    let removed=true;try{localStorage.removeItem(KEY);}catch{removed=false;}
    cancelGeneration();letterAttempt=null;bottleAttempt=null;++discoveryRequest;serverBottles.clear();oceanVisited=false;incoming=[];lastSent=null;sharedBottle=null;clearSearch();$('bottle-sender').value='';$('bottle-recipient').value='';
    state={joined:false,messages:[],opened:0};current=null;found=null;lastFound='';selected='futures';$('bl-name').value='';$('bl-message').value='';$('bl-char').textContent='0';$('bl-consent').checked=false;
    try{history.replaceState(null,'',location.pathname);}catch{}localize();$('reset-dialog').close();show('start');if(removed)showToast(strings().resetComplete);else{storageOK=false;storageNotice(strings().resetFailed);showToast(strings().resetFailed);}
  };
  for(const dialog of document.querySelectorAll('dialog'))dialog.addEventListener('click',event=>{const box=dialog.getBoundingClientRect();if(event.target===dialog&&(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom))dialog.close();});
  async function readSharedNote(){
    ++discoveryRequest;
    const params=new URLSearchParams(location.hash.slice(1));
    if(params.has('bottleId')){
      cancelGeneration();
      const id=params.get('bottleId');if(params.getAll('bottleId').length!==1||!id||!/^[a-zA-Z0-9_-]{1,80}$/.test(id)){show('ocean',false);showToast(strings().invalidBottleLink);return;}
      show('ocean',false);const request=discoveryRequest;$('status').textContent=strings().serverLoading;
      try{const response=await api.bottle(id);if(request!==discoveryRequest)return;const bottle=normalServerBottle(response.bottle);if(!bottle)throw Error('Invalid bottle');openBottle(bottle,true);show('read',false);$('status').textContent=strings().incomingBottle;}
      catch(error){if(request!==discoveryRequest)return;show('ocean',false);showToast(error?.status===404?strings().pendingUnavailable:apiError(error));}return;
    }
    if(params.has('bottle')){
      cancelGeneration();
      try{
        if(location.hash.length>20000||params.getAll('bottle').length!==1||params.get('bottle')!=='1'||params.getAll('data').length!==1)throw Error();
        const data=JSON.parse(params.get('data'));if(data?.v!==1)throw Error();const bottle=normalizeBottle(data);if(!bottle)throw Error();
        const prior=incoming.find(b=>b.id===bottle.id&&b.text===bottle.text&&b.sender===bottle.sender&&b.recipient===bottle.recipient);const imported=prior||{...bottle,shared:true};if(!prior)incoming.push(imported);
        lang=bottle.lang;localize();openBottle({...imported,key:'shared-'+bottle.id,shared:true},true);show('read',false);$('status').textContent=strings().incomingBottle;
      }catch{show('ocean',false);showToast(strings().invalidBottleLink);}return;
    }
    if(!params.has('note'))return;
    try{if(params.get('note')!=='1')throw Error();const name=cleanName(params.get('name')||''),product=config.products.find(v=>v.id===params.get('product'));if(!validName(name)||!product)throw Error();lang=params.get('lang')==='zh'?'zh':'en';current={name,product};selected=product.id;$('bl-name').value=name;localize();show('letter',false);}catch{current=null;selected='futures';localize();show('start',false);showToast(strings().invalidLink);}
  }
  // Name every stage and keep inactive views out of the accessibility tree.
  ocean.stages.forEach(id=>{const section=$('bl-'+id),heading=section.querySelector('h1');heading.id='title-'+id;section.setAttribute('aria-labelledby',heading.id);});
  $('bl-consent').setAttribute('aria-describedby','bl-write-error');
  localize();show('start',false);refreshStats();readSharedNote();window.addEventListener('hashchange',readSharedNote);
  setInterval(()=>{if(!document.hidden)refreshStats();},30000);
})();
