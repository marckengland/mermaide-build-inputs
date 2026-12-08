#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import fs from 'node:fs';
import {createHash}from'node:crypto';
import {setTimeout as delay}from'node:timers/promises';
import {REPOSITORY,validateManifest}from'./graph-inputs.mjs';

export async function deployPages({env=process.env,manifest,manifestBytes=Buffer.from(JSON.stringify(manifest,null,2)+"\n"),fetch=globalThis.fetch,sleep=delay,now=Date.now,record=()=>{}}) {
  validateManifest(manifest);
  if(env.GITHUB_ACTIONS!=='true'||env.GITHUB_EVENT_NAME!=='workflow_dispatch'||env.GITHUB_REPOSITORY!==REPOSITORY||env.GITHUB_REF!=='refs/heads/main'||!/^[a-f0-9]{40}$/.test(env.GITHUB_SHA??'')||![env.GITHUB_RUN_ID,env.GITHUB_RUN_ATTEMPT,env.PAGES_ARTIFACT_ID].every(x=>/^[1-9][0-9]*$/.test(x??'')&&Number.isSafeInteger(Number(x)))||!/^[a-f0-9]{64}$/.test(env.PAGES_ARTIFACT_DIGEST??'')||!env.GH_TOKEN||!env.ACTIONS_ID_TOKEN_REQUEST_TOKEN)throw Error('Refusing unreviewed publication context.');
  const oidcUrl=new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  if(oidcUrl.protocol!=='https:'||!oidcUrl.hostname.endsWith('.actions.githubusercontent.com')||oidcUrl.username||oidcUrl.password||oidcUrl.hash)throw Error('Invalid OIDC transport origin.');
  const deadline=now()+600000,api='https://api.github.com/repos/'+REPOSITORY;
  async function json(url,options={}) {
    if(now()>=deadline)throw Error('Pages deadline expired; reconcile before another deployment.');
    const response=await fetch(url,{...options,redirect:'error',credentials:'omit',signal:AbortSignal.timeout(Math.max(1,Math.min(30000,deadline-now())))});
    if(!response.ok)throw Error('Pages transport refused the request.');
    const chunks=[];let bytes=0;
    if(!response.body)throw Error('Pages response body unavailable.');
    for await(const chunk of response.body){if(now()>=deadline)throw Error('Public verification deadline expired.');bytes+=chunk.length;if(bytes>4*1024*1024)throw Error('Pages response exceeded its bound.');chunks.push(Buffer.from(chunk));}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  const headers={accept:'application/vnd.github+json',authorization:'Bearer '+env.GH_TOKEN,'x-github-api-version':'2026-03-10'};
  const artifact=await json(api+'/actions/artifacts/'+env.PAGES_ARTIFACT_ID,{headers});
  if(artifact.id!==Number(env.PAGES_ARTIFACT_ID)||(artifact.digest!==undefined&&artifact.digest!=='sha256:'+env.PAGES_ARTIFACT_DIGEST)||artifact.expired!==false||artifact.name!==`github-pages-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}`||artifact.workflow_run?.id!==Number(env.GITHUB_RUN_ID)||artifact.workflow_run.head_sha!==env.GITHUB_SHA)throw Error('Artifact does not belong to this run and source.');
  const token=await json(oidcUrl,{headers:{authorization:'Bearer '+env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}});
  if(typeof token.value!=='string'||token.value.split('.').length!==3)throw Error('OIDC token unavailable.');
  const identity={artifactId:artifact.id,artifactDigest:env.PAGES_ARTIFACT_DIGEST,sourceCommit:env.GITHUB_SHA,runId:env.GITHUB_RUN_ID,runAttempt:env.GITHUB_RUN_ATTEMPT};
  await record({event:'dispatching',...identity});
  // This POST is never retried. A lost response requires operator reconciliation.
  const deployment=await json(api+'/pages/deployments',{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify({artifact_id:Number(env.PAGES_ARTIFACT_ID),pages_build_version:env.GITHUB_SHA,environment:'github-pages',oidc_token:token.value})});
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(String(deployment.id??'')))throw Error('Deployment identity unavailable; reconcile before retrying.');
  await record({event:'deployed',...identity,deploymentId:String(deployment.id)});
  for(;;){
    const result=await json(api+'/pages/deployments/'+deployment.id,{headers});
    if(result.status==='succeed')break;
    if(['deployment_failed','deployment_content_failed','deployment_cancelled','deployment_lost'].includes(result.status))throw Error('Pages deployment did not succeed.');
    if(now()+5000>=deadline)throw Error('Pages deadline expired; reconcile before retrying.');
    await sleep(5000);
  }
  const base=`https://marckengland.github.io/mermaide-build-inputs/${manifest.directory}/`;
  const published=[...manifest.assets.map(a=>({...a,path:a.target+'/'+a.filename})),{path:'inputs-manifest.json',bytes:manifestBytes.length,sha256:createHash('sha256').update(manifestBytes).digest('hex')}];
  for(const a of published){
    if(now()>=deadline)throw Error('Public verification deadline expired.');
    const response=await fetch(base+a.path,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(Math.max(1,Math.min(120000,deadline-now())))});
    if(!response.ok||!response.body)throw Error('Published input is unavailable.');
    const digest=createHash('sha256');let bytes=0;
    for await(const chunk of response.body){if(now()>=deadline)throw Error('Public verification deadline expired.');bytes+=chunk.length;if(bytes>a.bytes)throw Error('Published input exceeded its bound.');digest.update(chunk);}
    if(bytes!==a.bytes||digest.digest('hex')!==a.sha256)throw Error('Published input does not match reviewed bytes.');
  }
  await record({event:'verified',...identity,deploymentId:String(deployment.id),baseUrl:base});
  return{status:'verified',deploymentId:String(deployment.id),artifactId:artifact.id,artifactDigest:env.PAGES_ARTIFACT_DIGEST,sourceCommit:env.GITHUB_SHA,runId:env.GITHUB_RUN_ID,runAttempt:env.GITHUB_RUN_ATTEMPT,baseUrl:base,files:published.length};
}
if(import.meta.main){try{const manifestBytes=fs.readFileSync(new URL('./inputs-manifest.json',import.meta.url)),manifest=JSON.parse(manifestBytes);let first=true;const record=event=>{const fd=fs.openSync('publication-receipt.jsonl',first?'wx':'a',0o600);first=false;try{fs.writeSync(fd,JSON.stringify(event)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}};console.log(JSON.stringify(await deployPages({manifest,manifestBytes,record})));}catch{console.error('Pages publication is unverified. Reconcile any created deployment before retrying.');process.exitCode=1;}}
