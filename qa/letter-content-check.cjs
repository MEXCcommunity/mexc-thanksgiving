const path = require('node:path');
let playwright;
if(process.env.PLAYWRIGHT_MODULE)playwright=require(process.env.PLAYWRIGHT_MODULE);
else{
 try{playwright=require('playwright');}
 catch{
  try{playwright=require(path.resolve(path.dirname(process.execPath),'../node_modules/playwright'));}
  catch{throw Error('Install Playwright with npm install --no-save playwright, or set PLAYWRIGHT_MODULE to its module path.');}
 }
}
const {chromium}=playwright;
const fs = require('node:fs');
const assert = require('node:assert/strict');
const base = process.env.CAMPAIGN_TEST_ORIGIN || 'http://127.0.0.1:5173';
const source = JSON.parse(fs.readFileSync(process.env.MEXC_LETTER_SOURCE || path.join(__dirname,'fixtures/letter-source.json'), 'utf8'));
const rowFor = Object.fromEntries(source.slice(1).map(row => [row[0][0], row]));
const mappings = [['futures','合约'],['spot','现货'],['earn','理财'],['vvip','VVIP'],['ai','AI'],['referral','人人代理']];
const normalize = text => text.replace(/\s/gu, '');
(async () => {
 const browser = await chromium.launch({channel:process.env.MEXC_BROWSER_CHANNEL||'chrome',headless:true});
 const report = {result:'PENDING', origin:base, letters:[], mobile:[], browserErrors:[]};
 try {
  const context = await browser.newContext({viewport:{width:1440,height:1100}, reducedMotion:'reduce', acceptDownloads:true});
  await context.addInitScript(() => {
   window.__cardDrawCalls=[];
   const original=CanvasRenderingContext2D.prototype.fillText;
   CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...rest){
    const metrics=this.measureText(text);
    window.__cardDrawCalls.push({text:String(text),x,y,font:this.font,color:this.fillStyle,canvasWidth:this.canvas.width,canvasHeight:this.canvas.height,left:x-metrics.actualBoundingBoxLeft,right:x+metrics.actualBoundingBoxRight,top:y-metrics.actualBoundingBoxAscent,bottom:y+metrics.actualBoundingBoxDescent});
    return original.call(this,text,x,y,...rest);
   };
  });
  const page=await context.newPage(); page.setDefaultTimeout(15000);
  page.on('pageerror',error=>report.browserErrors.push(error.message));
  for(const [id,team] of mappings) for(const lang of ['en','zh']) {
   if(process.env.MEXC_TEST_CASES&&!process.env.MEXC_TEST_CASES.split(',').includes(id+':'+lang))continue;
   const sourceParts=rowFor[team][lang==='zh'?1:2],expectedParagraphs=sourceParts.slice(0,-1),signature=sourceParts.at(-1);
   await page.goto(base,{waitUntil:'networkidle'});
   if(lang==='zh') await page.locator('#bl-zh').click();
   await page.locator('#bl-name').fill(id==='vvip'&&lang==='en'?'ABCDEFGHIJKLMNOPQRSTUVWX':'Molly');
   await page.locator('label.product').filter({has:page.locator(`input[value="${id}"]`)}).click();
   const receiptResponse=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/api/letters');
   await page.locator('#bl-next').click();
   const response=await receiptResponse;assert.ok([200,201].includes(response.status()), `Receipt failed for ${id}/${lang}`);
   const receipt=await response.json();
   await page.locator('#bl-letter').waitFor({state:'visible'});
   const content=await page.evaluate(({id,lang})=>window.CAMPAIGN.products.find(p=>p.id===id).letter[lang],{id,lang});
   const movedFirst=normalize(expectedParagraphs[0]).startsWith(normalize(content.headline));
   const displayedParagraphs=movedFirst?expectedParagraphs.slice(1):expectedParagraphs;
   const displayedHeadline=movedFirst?expectedParagraphs[0]:content.headline;
   assert.equal(await page.locator('#letter-headline').textContent(),displayedHeadline,`Headline lost source text ${id}/${lang}`);
   assert.deepEqual(await page.locator('#bl-body p').allTextContents(),displayedParagraphs,`Source paragraphs changed ${id}/${lang}`);
   assert.equal(await page.locator('#bl-sign').textContent(),signature,`Source signature changed ${id}/${lang}`);
   assert.equal(await page.locator('#sample-badge').isVisible(),false,`Sample badge remained ${id}/${lang}`);
   let verifiedCopyVersion=null;
   if(process.env.MEXC_SKIP_SNAPSHOT!=='1'){
    let saved;
    if(process.env.MEXC_ADMIN_COOKIE){
     const raw=await context.request.get(base+'/api/admin/rows?dataset=letters&q='+encodeURIComponent(receipt.id),{headers:{cookie:process.env.MEXC_ADMIN_COOKIE}});
     assert.equal(raw.status(),200);const rows=await raw.json();assert.equal(rows.total,1);saved=rows.rows[0];
    }else{
     assert.ok(['127.0.0.1','localhost'].includes(new URL(base).hostname),'Use MEXC_ADMIN_COOKIE for authenticated remote snapshot checks, or MEXC_SKIP_SNAPSHOT=1');
     const {DatabaseSync}=require('node:sqlite');
     const db=new DatabaseSync(process.env.MEXC_TEST_DB||path.resolve('.local/backend.sqlite'),{readOnly:true});
     try{saved=db.prepare('SELECT body_json,team,copy_version FROM letter_receipts WHERE id=?').get(receipt.id);}finally{db.close();}
     assert.ok(saved,'Receipt was not stored in the local preview database');
    }
    assert.deepEqual(JSON.parse(saved.body_json),expectedParagraphs);assert.equal(saved.team,signature);assert.equal(saved.copy_version,'2026-11-23-team-v1');
    verifiedCopyVersion=saved.copy_version;
   }
   await page.locator('#bl-share-letter').click();
   const intent=new URL(await page.locator('#x-intent').getAttribute('href'));
   const post=intent.searchParams.get('text');assert.ok(post.startsWith(lang==='en'?'Just received':'收到了一封'));
   assert.equal(new URLSearchParams(new URL(intent.searchParams.get('url')).hash.slice(1)).get('product'),id);
   await page.keyboard.press('Escape');
   const downloadPromise=page.waitForEvent('download');await page.locator('#download').click();const download=await downloadPromise;
   const file=path.resolve(`qa/team-letter-${id}-${lang}.png`);await download.saveAs(file);assert.equal(await download.failure(),null);
   const bytes=fs.readFileSync(file);assert.equal(bytes.subarray(1,4).toString(),'PNG');const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);assert.equal(width,1200);assert.ok(height>=1500);
   const trace=await page.evaluate(()=>window.__cardDrawCalls.filter(item=>item.canvasWidth===1200));
   const body=trace.filter(item=>item.color==='#526581');
   assert.equal(normalize(body.map(item=>item.text).join('')),normalize(displayedParagraphs.join('')),`Export omitted or altered source text ${id}/${lang}`);
   for(const line of body){assert.ok(/(?:29|30)px/.test(line.font),'Body font was shrunk');assert.ok(line.left>=145&&line.right<=1056,'Body width clipped');assert.ok(line.top>340&&line.bottom<height-350,'Body height clipped');}
   assert.ok(trace.some(item=>item.text===signature),'Export signature missing');assert.ok(trace.some(item=>item.text===displayedHeadline),'Export headline missing');
   assert.ok(trace.every(item=>item.left>=0&&item.right<=width&&item.top>=0&&item.bottom<=height),'Canvas text exceeds image boundaries');
   const signatureCall=trace.find(item=>item.text===signature);assert.ok(Math.max(...body.map(line=>line.bottom))<signatureCall.top-35,'Body overlaps signature');
   if(id==='vvip'&&lang==='en'||id==='ai'&&lang==='zh')await page.screenshot({path:`qa/team-page-${id}-${lang}.png`,fullPage:true,animations:'disabled'});
   report.letters.push({product:id,language:lang,paragraphs:expectedParagraphs.length,exportLines:body.length,receipt:receipt.id,copyVersion:verifiedCopyVersion,snapshotVerified:verifiedCopyVersion!==null,export:{width,height,path:file}});
  }
  await context.close();
  const mobile=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce'});
  const mp=await mobile.newPage();mp.on('pageerror',error=>report.browserErrors.push(error.message));
  for(const [id,lang] of [['vvip','en'],['referral','zh']]){
   await mp.goto(base+`/#note=1&name=Molly&product=${id}&lang=${lang}`,{waitUntil:'networkidle'});await mp.locator('#bl-letter').waitFor({state:'visible'});
   assert.ok(await mp.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Mobile page has horizontal overflow');
   assert.ok(await mp.locator('#bl-letter .letter').evaluate(element=>element.scrollWidth<=element.clientWidth),'Mobile letter has horizontal overflow');
   await mp.screenshot({path:`qa/team-mobile-${id}-${lang}.png`,fullPage:true,animations:'disabled'});report.mobile.push({product:id,language:lang,width:390,overflow:false});
  }
  await mobile.close();assert.equal(report.browserErrors.length,0);report.result='PASS';fs.writeFileSync(process.env.MEXC_TEST_CASES?'qa/letter-content-dedup-results.json':'qa/letter-content-results.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
