import {readFile,writeFile,mkdir,copyFile,lstat,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';

// The release packager places this tool beside PATCH_MANIFEST.json and files/.
const args=process.argv.slice(2),checkOnly=args[0]==='--check';
const targetArg=args[checkOnly?1:0];
if(!targetArg||args.length!==(checkOnly?2:1)){
 console.error('使用：node APPLY_PATCH.mjs [--check] /现有项目目录');process.exit(1);
}
const bundle=import.meta.dirname,target=await realpath(path.resolve(targetArg));
const manifest=JSON.parse(await readFile(path.join(bundle,'PATCH_MANIFEST.json'),'utf8'));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const entries=Object.entries(manifest.files);
if(manifest.patch!=='mexc-pv-20261201'||!entries.length)throw Error('补丁清单无效');
const project=JSON.parse(await readFile(path.join(target,'package.json'),'utf8'));
if(project.name!=='mexc-gratitude-backend')throw Error('目标目录不是对应的 MEXC 项目');
async function safeFile(root,name){
 if(!name||path.isAbsolute(name)||name.includes('\\')||name.split('/').some(x=>!x||x==='.'||x==='..'))throw Error('补丁路径无效');
 let current=root;
 for(const part of name.split('/')){current=path.join(current,part);try{if((await lstat(current)).isSymbolicLink())throw Error('请先处理符号链接：'+name);}catch(e){if(e.code!=='ENOENT')throw e;}}
 return current;
}
const changes=[];
for(const [name,info]of entries){
 const payload=await readFile(await safeFile(path.join(bundle,'files'),name));
 if(sha(payload)!==info.sha256)throw Error('补丁文件校验失败：'+name);
 const destination=await safeFile(target,name);let current=null;
 try{current=await readFile(destination);}catch(e){if(e.code!=='ENOENT')throw e;}
 const digest=current===null?null:sha(current);
 if(digest===info.sha256)continue;
 if(digest!==info.base_sha256)throw Error('目标文件已有其他修改，请先合并：'+name);
 changes.push({name,destination,payload,existed:current!==null});
}
console.log('检查通过，需要更新 '+changes.length+' 个文件。');
if(checkOnly||!changes.length)process.exit(0);
const backupName='.local/pv-patch-backups/'+new Date().toISOString().replace(/[:.]/g,'-');
const backup=await safeFile(target,backupName);
await mkdir(backup,{recursive:true,mode:0o700});
// Back up every old file before performing the first replacement.
for(const item of changes){if(!item.existed)continue;const p=path.join(backup,item.name);await mkdir(path.dirname(p),{recursive:true});await copyFile(item.destination,p);}
await writeFile(path.join(backup,'PATCH_BACKUP.json'),JSON.stringify({patch:manifest.patch,files:changes.map(({name,existed})=>({name,existed}))},null,2)+'\n');
for(const item of changes){await mkdir(path.dirname(item.destination),{recursive:true});await writeFile(item.destination,item.payload);}
console.log('补丁文件已更新，原文件已备份至 '+backupName+'。');
console.log('请在项目目录按 PV_PATCH.md 应用追加数据库迁移，并重新部署。后台密码沿用原配置。');
