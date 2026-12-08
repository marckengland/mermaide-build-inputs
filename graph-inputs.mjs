#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

export const REPOSITORY='marckengland/mermaide-build-inputs';
const TARGETS=['darwin-arm64','linux-arm64','linux-x64','win32-arm64','win32-x64'];
export function validateManifest(manifest) {
  if(manifest.schemaVersion!==1||manifest.repository!==REPOSITORY||!/^[a-f0-9]{64}$/.test(manifest.targetsSha256))throw Error('Invalid trusted input manifest.');
  const seal=manifest.targetsSha256.slice(0,16);
  if(manifest.directory!=='graph/'+seal||manifest.tag!=='graph-inputs-'+seal)throw Error('Invalid immutable input namespace.');
  const names=TARGETS.flatMap(target=>['mermaide-graph'+(target.startsWith('win32')?'.exe':''),'graph-receipt.json','graph-notices.txt'].map(filename=>target+'--'+filename)).sort();
  if(!Array.isArray(manifest.assets)||manifest.assets.length!==15||JSON.stringify(manifest.assets.map(a=>a.assetName).sort())!==JSON.stringify(names))throw Error('Expected five complete target records.');
  for(const a of manifest.assets)if(a.assetName!==a.target+'--'+a.filename||!TARGETS.includes(a.target)||!Number.isSafeInteger(a.bytes)||a.bytes<1||a.bytes>128*1024*1024||!/^[a-f0-9]{64}$/.test(a.sha256))throw Error('Invalid input file binding.');
}
export function validateRelease(release,manifest,manifestBytes) {
  validateManifest(manifest);
  const expected=new Map([...manifest.assets.map(a=>[a.assetName,a.bytes]),['inputs-manifest.json',manifestBytes.length]]);
  if(release.tag_name!==manifest.tag||!Array.isArray(release.assets)||release.assets.length!==expected.size)throw Error('Bootstrap release manifest differs.');
  for(const a of release.assets)if(a.state!=='uploaded'||a.size!==expected.get(a.name)||!expected.delete(a.name))throw Error('Bootstrap release file differs.');
  if(expected.size)throw Error('Bootstrap release is incomplete.');
}
function digestFile(file,expected) {
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW??0)|(fs.constants.O_NONBLOCK??0));
  try {
    const before=fs.fstatSync(fd,{bigint:true}),hash=createHash('sha256'),buffer=Buffer.alloc(65536);
    if(!before.isFile()||before.nlink!==1n||before.size!==BigInt(expected.bytes))throw Error('Input is not a private regular file of the reviewed size.');
    let read,total=0;
    while((read=fs.readSync(fd,buffer,0,buffer.length,null))>0){total+=read;if(total>expected.bytes)throw Error('Input grew during verification.');hash.update(buffer.subarray(0,read));}
    const after=fs.fstatSync(fd,{bigint:true}),named=fs.lstatSync(file,{bigint:true});
    for(const current of [after,named])for(const key of ['dev','ino','size','mtimeNs','ctimeNs','mode','nlink'])if(current[key]!==before[key])throw Error('Input changed during verification.');
    if(!named.isFile()||total!==expected.bytes||hash.digest('hex')!==expected.sha256)throw Error('Input bytes differ from reviewed manifest.');
  } finally {fs.closeSync(fd);}
}
export function stageInputs({downloaded,site,manifest,manifestBytes}) {
  validateManifest(manifest);
  if(!fs.lstatSync(downloaded).isDirectory()||fs.lstatSync(downloaded).isSymbolicLink())throw Error('Expected a regular input directory.');
  const expected=[...manifest.assets.map(a=>a.assetName),'inputs-manifest.json'].sort();
  if(JSON.stringify(fs.readdirSync(downloaded).sort())!==JSON.stringify(expected))throw Error('Input manifest has missing or extra files.');
  for(const a of manifest.assets)digestFile(path.join(downloaded,a.assetName),a);
  digestFile(path.join(downloaded,'inputs-manifest.json'),{bytes:manifestBytes.length,sha256:createHash('sha256').update(manifestBytes).digest('hex')});
  fs.mkdirSync(site);
  try {
    for(const a of manifest.assets){const dest=path.join(site,manifest.directory,a.target,a.filename);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(downloaded,a.assetName),dest,fs.constants.COPYFILE_EXCL);fs.chmodSync(dest,0o644);digestFile(dest,a);}
    fs.writeFileSync(path.join(site,manifest.directory,'inputs-manifest.json'),manifestBytes,{flag:'wx'});
  } catch(error){fs.rmSync(site,{recursive:true,force:true});throw error;}
}
function gh(args) {
  const result=spawnSync('gh',args,{encoding:'utf8',maxBuffer:4*1024*1024,timeout:300000});
  if(result.error||result.status!==0)throw Error('Bootstrap GitHub transfer failed.');
  return result.stdout;
}
if(import.meta.main) {
  try {
    const manifestBytes=fs.readFileSync(new URL('./inputs-manifest.json',import.meta.url)),manifest=JSON.parse(manifestBytes);
    validateManifest(manifest);
    const [command,downloaded,site]=process.argv.slice(2);
    if(command==='download'&&downloaded&&!site){
      const release=JSON.parse(gh(['api',`repos/${REPOSITORY}/releases/tags/${manifest.tag}`]));
      validateRelease(release,manifest,manifestBytes);
      fs.mkdirSync(downloaded);
      gh(['release','download',manifest.tag,'--repo',REPOSITORY,'--dir',downloaded,...[...manifest.assets.map(a=>a.assetName),'inputs-manifest.json'].flatMap(name=>['--pattern',name])]);
    }else if(command==='stage'&&downloaded&&site)stageInputs({downloaded,site,manifest,manifestBytes});
    else throw Error('Expected download <new-directory> or stage <download-directory> <new-site>.');
  }catch{console.error('Graph input preparation failed; inspect the reviewed manifest and local inputs.');process.exitCode=1;}
}
