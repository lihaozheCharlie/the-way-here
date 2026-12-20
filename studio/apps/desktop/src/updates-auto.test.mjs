import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UpdateChecker, validateUpdateFeed, SITE_MANIFEST_BASE, RELEASE_MANIFEST_BASE } from './updates.mjs';
import { createMacInstaller } from './update-installer.mjs';
import { UpdateReadiness } from './update-readiness.mjs';
import { siteUpdateManifest, writeUpdateFeed } from '../../../scripts/prepare-update-feed.mjs';

const artifact = {filename:'The-Way-Here-0.2.0-arm64.zip',size:100,sha512:Buffer.alloc(64,1).toString('base64')};
const feed = () => ({schemaVersion:1,version:'0.2.0',notes:{zh:'匿名更新'},downloads:{arm64:{url:'https://github.com/lihaozheCharlie/the-way-here/releases/download/mac-v0.2.0/The-Way-Here-0.2.0-arm64.dmg',size:120,sha256:'a'.repeat(64),minimumSystemVersion:'13.0',installer:{...artifact}}}});
function checker(installer, options = {}) { return new UpdateChecker({version:'0.1.0',arch:'arm64',systemVersion:'26.0',fetch:async()=>Response.json(feed()),installer,...options}); }

test('check never downloads; one explicit transfer reports progress and waits for safe restart',async()=>{
 let downloads=0,installs=0,ready=false,finish;
 const c=checker({download:async(_version,_file,progress)=>{downloads++;progress(42);await new Promise(resolve=>finish=resolve);},install:()=>{installs++;},dispose(){}},{canInstall:async()=>ready});
 await c.check(); assert.equal(downloads,0);
 const first=c.download(),second=c.download();assert.equal(first,second);assert.equal(downloads,1);assert.equal(c.state.progress,42);
 await c.check();assert.equal(c.state.status,'downloading');
 finish();await first;assert.equal(c.state.status,'ready');
 assert.equal(await c.installWhenReady(),false);assert.equal(installs,0);
 ready=true;await Promise.all([c.installWhenReady(),c.installWhenReady()]);assert.equal(installs,1);assert.equal(c.state.status,'installing');
});
test('failed transfer retries; failed install is recoverable without redownloading',async()=>{
 let failDownload=true,failInstall=true,downloads=0;
 const c=checker({download:async()=>{downloads++;if(failDownload)throw Error('checksum');},install:()=>{if(failInstall)throw Error('signature');},dispose(){}});
 await c.check();await assert.rejects(c.download());assert.equal(c.state.status,'download-error');
 failDownload=false;await c.download();await c.installWhenReady();assert.equal(c.state.status,'install-error');
 failInstall=false;await c.installWhenReady();assert.equal(c.state.status,'installing');assert.equal(downloads,2);
});
test('disposing during download cancels the adapter and cannot install later',async()=>{
 let finish,disposed=false,installs=0;
 const c=checker({download:async()=>new Promise(resolve=>finish=resolve),install:()=>installs++,dispose:()=>{disposed=true;}});
 await c.check();const pending=c.download();c.dispose();finish();await pending;await c.installWhenReady();assert.equal(disposed,true);assert.equal(installs,0);
});
test('automatic metadata must match version, architecture and SHA-512 encoding',()=>{
 for(const invalid of [{filename:'../evil.zip'},{filename:'The-Way-Here-0.2.0-x64.zip'},{sha512:'bad'},{size:-1}]){
  const value=feed();Object.assign(value.downloads.arm64.installer,invalid);assert.throws(()=>validateUpdateFeed(value,'arm64'));
 }
});
// The site's manifest keeps the bare ZIP name and names the asset through GitHub's API;
// the release copy keeps the full repository address and carries no API address.
const api='https://api.github.com/repos/lihaozheCharlie/the-way-here/releases/assets/42';
const file={url:artifact.filename,sha512:artifact.sha512,size:artifact.size};
const siteManifest={files:[file],assetApiUrl:api};
const releaseManifest={files:[{...file,url:RELEASE_MANIFEST_BASE('0.2.0')+artifact.filename}]};
// The two sources answer independently with a manifest, an Error, or null for HTTP 404.
// The fake transfer goes through httpExecutor.download like the real one, so the address it is pointed at is visible.
function fakeUpdater(site=siteManifest,release=releaseManifest){
 const u=new EventEmitter();const counts={downloads:0,installs:0,cancelled:0};const transfers=[];const feeds=[];let base,failTransfer=false;
 u.httpExecutor={download:async(url,_destination,settings)=>{transfers.push({url:url.href,accept:settings.headers?.accept});}};
 u.setFeedURL=options=>{feeds.push(options);base=options.url;};
 u.checkForUpdates=async()=>{const manifest=base===SITE_MANIFEST_BASE('0.2.0')?site:release;if(manifest instanceof Error)throw manifest;if(!manifest)throw Error('HTTP 404');u.resolved=new URL(manifest.files[0].url,base).href;return {updateInfo:{version:'0.2.0',...manifest},cancellationToken:{cancel:()=>counts.cancelled++}};};
 u.downloadUpdate=async()=>{await u.httpExecutor.download(new URL(u.resolved),'pending',{headers:{accept:'application/octet-stream'}});counts.downloads++;if(failTransfer)throw Error('checksum mismatch');u.emit('download-progress',{percent:50});};
 u.quitAndInstall=()=>counts.installs++;u.closeServerIfExists=()=>{};
 return {u,counts,transfers,feeds,failTransfer:()=>failTransfer=true,createUpdater:async options=>{u.setFeedURL(options);return u;}};
}
test('native adapter disables implicit download/quit installation and rejects tampered metadata before download',async()=>{
 for(const changes of [{url:'https://evil.example/evil.zip'},{sha512:Buffer.alloc(64,2).toString('base64')},{size:101}]){
  const {u,counts,createUpdater}=fakeUpdater({files:[{...file,...changes}],assetApiUrl:api},{files:[{...file,...changes,url:RELEASE_MANIFEST_BASE('0.2.0')+(changes.url ?? artifact.filename)}]});const adapter=createMacInstaller({createUpdater});
  await assert.rejects(adapter.download('0.2.0',artifact,()=>{}));assert.equal(counts.downloads,0);assert.equal(u.autoDownload,false);assert.equal(u.autoInstallOnAppQuit,false);adapter.dispose();
 }
 const {counts,feeds,transfers,createUpdater}=fakeUpdater();let progress=0;
 const adapter=createMacInstaller({createUpdater});await adapter.download('0.2.0',artifact,value=>progress=value);assert.equal(progress,50);assert.equal(counts.installs,0);
 assert.deepEqual(feeds,[{provider:'generic',url:SITE_MANIFEST_BASE('0.2.0'),useMultipleRangeRequest:false,requestHeaders:{accept:'application/octet-stream'}}]);
 // Only the transfer is redirected: the API address is used as-is.
 assert.deepEqual(transfers,[{url:api,accept:'application/octet-stream'}]);
 adapter.install();assert.equal(counts.installs,1);adapter.dispose();assert.equal(counts.cancelled,1);
});
test('github.com is contacted only when the site has no usable manifest',async()=>{
 const missing=fakeUpdater(null,releaseManifest);
 const adapter=createMacInstaller({createUpdater:missing.createUpdater});await adapter.download('0.2.0',artifact,()=>{});
 assert.deepEqual(missing.feeds.map(options=>options.url),[SITE_MANIFEST_BASE('0.2.0'),RELEASE_MANIFEST_BASE('0.2.0')]);
 assert.deepEqual(missing.transfers,[{url:RELEASE_MANIFEST_BASE('0.2.0')+artifact.filename,accept:'application/octet-stream'}]);adapter.dispose();
 for(const site of [new Error('HTTP 404'),{files:[file],assetApiUrl:'https://api.github.com/repos/other/other/releases/assets/42'},{files:[{...file,url:RELEASE_MANIFEST_BASE('0.2.0')+artifact.filename}],assetApiUrl:api}]){
  const fake=fakeUpdater(site,null);
  await assert.rejects(createMacInstaller({createUpdater:fake.createUpdater}).download('0.2.0',artifact,()=>{}),/HTTP 404/);assert.equal(fake.counts.downloads,0);assert.equal(fake.feeds.length,2);
 }
});
test('a transfer that already started is not restarted through github.com',async()=>{
 const fake=fakeUpdater();fake.failTransfer();const adapter=createMacInstaller({createUpdater:fake.createUpdater});
 await assert.rejects(adapter.download('0.2.0',artifact,()=>{}),/checksum/);assert.equal(fake.feeds.length,1);assert.throws(()=>adapter.install());adapter.dispose();
});
test('the manifest published on the official site is the one the client accepts',async t=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'twh-site-manifest-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const release={ready:true,version:'0.2.0',arch:'arm64',filename:'The-Way-Here-0.2.0-arm64.dmg',size:120,sha256:'a'.repeat(64),minimumSystemVersion:'13.0',installer:artifact};
 const feed=await writeUpdateFeed(release,path.join(directory,'update.json'),{zh:'匿名更新'});
 const native={version:'0.2.0',files:[{url:RELEASE_MANIFEST_BASE('0.2.0')+artifact.filename,sha512:artifact.sha512,size:artifact.size}],path:artifact.filename,sha512:artifact.sha512,releaseDate:'2026-12-20T00:00:00.000Z'};
 assert.deepEqual(siteUpdateManifest(native,release,api),{...native,assetApiUrl:api,files:[file]});
 for(const args of [[native,release,'https://github.com/lihaozheCharlie/the-way-here/releases/assets/42'],[native,release,'http://api.github.com/repos/lihaozheCharlie/the-way-here/releases/assets/42'],[native,release,api+'?token=private'],[{...native,version:'0.2.1'},release,api],[{...native,files:[file]},release,api],[native,{...release,installer:{...artifact,size:99}},api]]) assert.throws(()=>siteUpdateManifest(...args));
 const {createUpdater,transfers}=fakeUpdater(siteUpdateManifest(native,release,api));
 const c=new UpdateChecker({version:'0.1.0',arch:'arm64',systemVersion:'26.0',fetch:async()=>Response.json(feed),installer:createMacInstaller({createUpdater})});
 await c.check();await c.download();assert.equal(c.state.status,'ready');assert.equal(c.state.progress,100);
 assert.deepEqual(transfers,[{url:api,accept:'application/octet-stream'}]);
});
test('all windows must acknowledge; spoofed replies and timeout cannot authorize installation',async()=>{
 const gate=new UpdateReadiness({timeoutMs:20});
 const makeWindow=(id,ack)=>({isDestroyed:()=>false,webContents:{id,isLoadingMainFrame:()=>false,send:(event,token)=>{if(event==='desktop:update-prepare')ack(token);}}});
 const first=makeWindow(1,token=>gate.reply(1,token,true));
 const second=makeWindow(2,token=>gate.reply(1,token,true));
 assert.equal(await gate.prepare(new Set([first,second])),false);
 const ready=makeWindow(2,token=>gate.reply(2,token,true));assert.equal(await gate.prepare(new Set([first,ready])),true);gate.dispose();
});
