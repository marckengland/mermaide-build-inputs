#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import {createHash}from'node:crypto';
import {REPOSITORY,validateManifest}from'./graph-inputs.mjs';
const api='/repos/'+REPOSITORY;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const config=site=>({build_type:site.build_type,cname:site.cname??null,html_url:site.html_url,https_enforced:site.https_enforced});
const assetState=release=>release.assets.map(a=>({id:a.id,name:a.name,size:a.size,digest:a.digest??null,updated_at:a.updated_at??null})).sort((a,b)=>a.name.localeCompare(b.name));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
async function get(request,path,{absent=false}={}){const r=await request('GET',path);if(absent&&r.status===404)return undefined;if(r.status!==200)throw Error('Rollback state is unavailable; no ownership inferred.');return r.data;}
export async function captureBefore(request){const r=await request('GET',api);if(r.status!==404)throw Error('Dedicated repository already exists or its absence cannot be established.');return{schemaVersion:1,repository:REPOSITORY,repositoryAbsent:true};}
export async function captureOwned({request,before,created,manifest,manifestBytes}){
  validateManifest(manifest);
  if(before.repository!==REPOSITORY||before.repositoryAbsent!==true||!/^[a-f0-9]{40}$/.test(created.sourceSha??''))throw Error('Initial creation evidence missing.');
  const repo=await get(request,api),ref=await get(request,api+'/git/ref/heads/main'),workflow=await get(request,api+'/actions/workflows/publish.yml'),file=await get(request,api+'/contents/.github/workflows/publish.yml?ref=main'),release=await get(request,api+'/releases/'+created.releaseId),site=await get(request,api+'/pages'),run=await get(request,api+'/actions/runs/'+created.runId);
  if(repo.id!==created.repositoryId||repo.full_name!==REPOSITORY||repo.visibility!=='public'||ref.object.sha!==created.sourceSha||workflow.id!==created.workflowId||workflow.path!=='.github/workflows/publish.yml'||release.id!==created.releaseId||release.tag_name!==manifest.tag||release.target_commitish!==created.sourceSha||run.id!==created.runId||run.run_attempt!==created.runAttempt||run.head_sha!==created.sourceSha)throw Error('Created resource identity differs from recorded operation.');
  const expected=new Map([...manifest.assets.map(a=>[a.assetName,{bytes:a.bytes,sha256:a.sha256}]),['inputs-manifest.json',{bytes:manifestBytes.length,sha256:digest(manifestBytes)}]]);
  if(release.assets.length!==expected.size)throw Error('Created release inventory differs.');
  for(const a of release.assets){const e=expected.get(a.name);if(!e||a.size!==e.bytes||(a.digest!==undefined&&a.digest!=='sha256:'+e.sha256)||!Number.isSafeInteger(a.id))throw Error('Created release asset differs.');expected.delete(a.name);}
  if(expected.size||file.encoding!=='base64')throw Error('Incomplete created resource evidence.');
  if(site.build_type!=='workflow'||site.cname||site.html_url!=='https://marckengland.github.io/mermaide-build-inputs/'||site.https_enforced!==true)throw Error('Created Pages configuration differs.');
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(String(created.pagesDeploymentId??'')))throw Error('Missing Pages deployment identity.');
  return{schemaVersion:1,before,repositoryId:repo.id,repositoryCreatedAt:repo.created_at,sourceSha:created.sourceSha,workflowId:workflow.id,workflowSha256:digest(Buffer.from(file.content,'base64')),releaseId:release.id,releaseTag:manifest.tag,releaseAssets:assetState(release),pagesDeploymentId:String(created.pagesDeploymentId),pagesConfig:config(site),runId:run.id,runAttempt:run.run_attempt,manifestSha256:digest(manifestBytes),manifestBytes:manifestBytes.length,directory:manifest.directory};
}
export async function rollback({request,fetch=globalThis.fetch,receipt,confirmDisableDedicatedSite=false}){
  const r=receipt;
  if(r.schemaVersion!==1||r.before?.repository!==REPOSITORY||r.before.repositoryAbsent!==true||!/^[a-f0-9]{40}$/.test(r.sourceSha??'')||!['repositoryId','workflowId','releaseId','runId','runAttempt'].every(k=>Number.isSafeInteger(r[k])&&r[k]>0)||!/^[a-f0-9]{64}$/.test(r.workflowSha256??'')||!/^[a-f0-9]{64}$/.test(r.manifestSha256??'')||!Number.isSafeInteger(r.manifestBytes)||r.manifestBytes<1||r.manifestBytes>8*1024*1024||!/^graph\/[a-f0-9]{16}$/.test(r.directory??'')||!/^[a-zA-Z0-9_-]{1,100}$/.test(r.pagesDeploymentId??''))throw Error('Invalid rollback ownership record.');
  // Read every guard before the first inverse write. Administrative races are not atomic.
  const repo=await get(request,api),ref=await get(request,api+'/git/ref/heads/main'),workflow=await get(request,api+'/actions/workflows/'+r.workflowId),file=await get(request,api+'/contents/.github/workflows/publish.yml?ref=main'),runs=await get(request,api+'/actions/runs?per_page=100'),release=await get(request,api+'/releases/'+r.releaseId,{absent:true}),site=await get(request,api+'/pages',{absent:true});
  if(repo.id!==r.repositoryId||repo.created_at!==r.repositoryCreatedAt||repo.full_name!==REPOSITORY||repo.visibility!=='public'||repo.default_branch!=='main'||ref.object.sha!==r.sourceSha||workflow.id!==r.workflowId||workflow.path!=='.github/workflows/publish.yml'||!['active','disabled_manually'].includes(workflow.state)||file.encoding!=='base64'||digest(Buffer.from(file.content,'base64'))!==r.workflowSha256)throw Error('Repository or workflow drift; rollback refused.');
  if(runs.total_count!==1||runs.workflow_runs.length!==1||runs.workflow_runs[0].id!==r.runId||runs.workflow_runs[0].run_attempt!==r.runAttempt||runs.workflow_runs[0].head_sha!==r.sourceSha||runs.workflow_runs[0].status!=='completed')throw Error('Later, different or unfinished Actions activity; freeze publishing and reconcile.');
  if(release&&(release.id!==r.releaseId||release.tag_name!==r.releaseTag||release.target_commitish!==r.sourceSha||!same(assetState(release),r.releaseAssets)))throw Error('Release or asset drift; rollback refused.');
  let deployment;
  if(site){
    if(!same(config(site),r.pagesConfig))throw Error('Pages configuration drift; rollback refused.');
    deployment=await get(request,api+'/pages/deployments/'+r.pagesDeploymentId);
    if(deployment.status==='succeed'){
      const response=await fetch(`https://marckengland.github.io/mermaide-build-inputs/${r.directory}/inputs-manifest.json`,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(30000)});
      if(!response.ok||!response.body)throw Error('Published ownership manifest unavailable.');
      const h=createHash('sha256');let bytes=0;for await(const chunk of response.body){bytes+=chunk.length;if(bytes>r.manifestBytes)throw Error('Published manifest drift.');h.update(chunk);}
      if(bytes!==r.manifestBytes||h.digest('hex')!==r.manifestSha256)throw Error('Published manifest drift.');
    }else if(!['queued','in_progress','deployment_pending','deployment_in_progress','deployment_attempt_error','deployment_failed','deployment_content_failed','deployment_cancelled','deployment_lost'].includes(deployment.status))throw Error('Unknown deployment state; rollback refused.');
  }
  const events=[];
  async function inverse(method,path,expected){const answer=await request(method,path);if(!expected.includes(answer.status))throw Error('Inverse outcome uncertain; reconcile before retrying.');events.push(method+' '+path);}
  if(workflow.state==='active')await inverse('PUT',api+'/actions/workflows/'+r.workflowId+'/disable',[204]);
  if(site&&deployment.status!=='succeed'&&!['deployment_failed','deployment_content_failed','deployment_cancelled','deployment_lost'].includes(deployment.status))await inverse('POST',api+'/pages/deployments/'+r.pagesDeploymentId+'/cancel',[204,404]);
  if(site&&confirmDisableDedicatedSite)await inverse('DELETE',api+'/pages',[204,404]);
  if(release)await inverse('DELETE',api+'/releases/'+r.releaseId,[204,404]);
  return{events,operatorSiteDisableRequired:Boolean(site&&!confirmDisableDedicatedSite),repositoryRetained:true,auditRetained:true};
}
/** Read-only lookup after a lost POST. This does not infer a deployment's ownership. */
export async function reconcileDispatch({request,event}){
  if(event?.event!=='dispatching'||!/^[a-f0-9]{40}$/.test(event.sourceCommit??'')||!Number.isSafeInteger(event.artifactId)||event.artifactId<1||!['runId','runAttempt'].every(k=>/^[1-9][0-9]*$/.test(String(event[k]??''))))throw Error('Invalid dispatch reconciliation record.');
  const current=await get(request,api+'/pages/deployments/'+event.sourceCommit,{absent:true});
  return{sourceCommit:event.sourceCommit,artifactId:event.artifactId,runId:event.runId,runAttempt:event.runAttempt,observedStatus:current?.status??'not-found',ownershipResolved:false,canRetryPost:false};
}
// This administrative transport is never invoked by the publication workflow.
async function request(method,path){
  if(!path.startsWith(api+'/')&&path!==api)throw Error('Out-of-scope inverse endpoint.');
  if(!process.env.GH_TOKEN)throw Error('Operator credential unavailable.');
  const response=await fetch('https://api.github.com'+path,{method,headers:{authorization:'Bearer '+process.env.GH_TOKEN,accept:'application/vnd.github+json','x-github-api-version':'2026-03-10'},redirect:'error',credentials:'omit',signal:AbortSignal.timeout(30000)});
  if(response.status===204||response.status===404)return{status:response.status};
  const chunks=[];let bytes=0;for await(const chunk of response.body??[]){bytes+=chunk.length;if(bytes>4*1024*1024)throw Error('Operator response exceeded its bound.');chunks.push(Buffer.from(chunk));}
  return{status:response.status,data:JSON.parse(Buffer.concat(chunks).toString('utf8'))};
}
if(import.meta.main){try{const[command,...args]=process.argv.slice(2);if(command==='capture-before'&&args.length===1){fs.writeFileSync(args[0],JSON.stringify(await captureBefore(request),null,2)+'\n',{flag:'wx',mode:0o600});}else if(command==='capture-owned'&&args.length===3){const before=JSON.parse(fs.readFileSync(args[0])),created=JSON.parse(fs.readFileSync(args[1])),manifestBytes=fs.readFileSync(new URL('./inputs-manifest.json',import.meta.url)),manifest=JSON.parse(manifestBytes);fs.writeFileSync(args[2],JSON.stringify(await captureOwned({request,before,created,manifest,manifestBytes}),null,2)+'\n',{flag:'wx',mode:0o600});}else if(command==='reconcile'&&args.length===1){const events=fs.readFileSync(args[0],'utf8').trim().split('\n').map(line=>JSON.parse(line));const event=events.findLast(row=>row.event==='dispatching');console.log(JSON.stringify(await reconcileDispatch({request,event})));}else if(command==='rollback'&&args[0]&&args.slice(1).every(x=>x==='--confirm-disable-dedicated-site')){console.log(JSON.stringify(await rollback({request,receipt:JSON.parse(fs.readFileSync(args[0])),confirmDisableDedicatedSite:args.includes('--confirm-disable-dedicated-site')})));}else throw Error('Expected capture-before, capture-owned, or rollback with explicit receipt paths.');}catch{console.error('Operator action is unverified or refused. Preserve receipts and reconcile current state.');process.exitCode=1;}}
