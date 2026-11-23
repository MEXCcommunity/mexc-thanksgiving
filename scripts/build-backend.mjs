import {readFileSync,writeFileSync,mkdirSync,readdirSync,existsSync} from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
const root=path.resolve(import.meta.dirname,'..');
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg'};
const assets={};
function add(dir,prefix){for(const ent of readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,ent.name);if(ent.isDirectory())add(p,prefix+'/'+ent.name);else if(ent.isFile()){const key=prefix+'/'+ent.name;assets[key]={type:types[path.extname(ent.name)]||'application/octet-stream',data:readFileSync(p).toString('base64')};}}}
add(path.join(root,'web'),'');add(path.join(root,'admin'),'/admin');
const context={window:{}};vm.runInNewContext(readFileSync(path.join(root,'web/content.js'),'utf8'),context);
const products=JSON.parse(JSON.stringify(context.window.CAMPAIGN.products));
const serialized=`export const assets=${JSON.stringify(assets)};\nexport const products=${JSON.stringify(products)};\n`;
mkdirSync(path.join(root,'worker'),{recursive:true});writeFileSync(path.join(root,'worker/assets.generated.mjs'),serialized);
const source=readFileSync(path.join(root,'worker/index.js'),'utf8');
mkdirSync(path.join(root,'dist/server'),{recursive:true});mkdirSync(path.join(root,'dist/.openai'),{recursive:true});
writeFileSync(path.join(root,'dist/server/index.js'),serialized+source+'\nexport default createApp({assets,products});\n');
const hostingPath=path.join(root,'.openai/hosting.json');
if(existsSync(hostingPath)){
 const manifest=JSON.parse(readFileSync(hostingPath,'utf8'));if(manifest.static||manifest.d1!=='DB')throw Error('Expected Worker manifest with DB binding');
 writeFileSync(path.join(root,'dist/.openai/hosting.json'),JSON.stringify(manifest,null,2)+'\n');
}
console.log(`Built Worker with ${Object.keys(assets).length} embedded assets and ${products.length} product definitions`);
