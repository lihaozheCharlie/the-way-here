import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { DesktopRuntime } from './runtime-process.mjs';

function fixture(options) {
  const worker=new EventEmitter(); worker.messages=[];
  worker.postMessage=value=>worker.messages.push(value); worker.kill=()=>{worker.killed=true;};
  const runtime=new DesktopRuntime(worker,options);
  worker.emit('message',{type:'runtime-ready',protocol:1});
  return {worker,runtime};
}
test('private transport preserves binary bodies, query, mutation context and status without a listener',async()=>{
  const {worker,runtime}=fixture();
  try {
    const pending=runtime.request(new Request('https://workspace-test.localhost/api/example?q=1',{method:'POST',headers:{'x-twh-knowledge-base':'demo','content-type':'application/json'},body:'{"value":1}'}));
    await new Promise(resolve=>setImmediate(resolve));
    const sent=worker.messages[0];
    assert.equal(sent.url,'/api/example?q=1'); assert.equal(sent.headers['x-twh-knowledge-base'],'demo');
    assert.equal(Buffer.from(sent.body).toString(),'{"value":1}');
    worker.emit('message',{type:'runtime-response',id:'another-id',status:200,headers:{},body:new Uint8Array()});
    worker.emit('message',{type:'runtime-response',id:sent.id,status:409,headers:{'content-type':'application/octet-stream'},body:new Uint8Array([0,255,10])});
    const result=await pending;
    assert.equal(result.status,409); assert.deepEqual(new Uint8Array(await result.arrayBuffer()),new Uint8Array([0,255,10]));
    assert.equal(runtime.pending.size,0);
  } finally {runtime.close();}
});
test('events stay live until cancellation, then release their stream',async()=>{
  const {worker,runtime}=fixture();const controller=new AbortController();
  const response=runtime.events(controller.signal);const reader=response.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value),/retry: 2000/);
  worker.emit('message',{type:'runtime-event',event:'run',data:{id:'anonymous',status:'completed'}});
  assert.match(new TextDecoder().decode((await reader.read()).value),/event: run\ndata:.*completed/);
  controller.abort();assert.equal((await reader.read()).done,true);assert.equal(runtime.streams.size,0);runtime.close();
});
test('worker exit rejects pending calls and closes streams; startup timeout kills worker',async()=>{
  const {worker,runtime}=fixture();const reader=runtime.events(new AbortController().signal).body.getReader();await reader.read();
  const pending=runtime.request(new Request('https://workspace-test.localhost/api/vault'));
  await new Promise(resolve=>setImmediate(resolve));worker.emit('exit',1);
  await assert.rejects(pending,/已停止/);assert.equal((await reader.read()).done,true);
  assert.equal(worker.listenerCount('message'),0);assert.equal(runtime.pending.size,0);
  const startup=new EventEmitter();startup.kill=()=>{startup.killed=true;};
  const waiting=new DesktopRuntime(startup,{startupTimeoutMs:5});await assert.rejects(waiting.ready,/超时/);assert.equal(startup.killed,true);
});
test('oversized bodies never enter the runtime and aborted calls release correlation state',async()=>{
  const {worker,runtime}=fixture();
  try {
    await assert.rejects(runtime.request(new Request('https://workspace-test.localhost/api/example',{method:'POST',body:'x'.repeat(2*1024*1024+1)})),/过大/);
    assert.equal(worker.messages.length,0);
    const abort=new AbortController();const pending=runtime.request(new Request('https://workspace-test.localhost/api/example',{signal:abort.signal}));
    await new Promise(resolve=>setImmediate(resolve));abort.abort();await assert.rejects(pending);assert.equal(runtime.pending.size,0);
  } finally {runtime.close();}
});

test('import bodies above the default ceiling reach the runtime whole, while other routes keep that ceiling',async()=>{
  const {worker,runtime}=fixture();
  try {
    const body='x'.repeat(2*1024*1024)+'end';
    const pending=runtime.request(new Request('https://workspace-test.localhost/api/imports/files',{method:'POST',body}));
    await new Promise(resolve=>setImmediate(resolve));
    const sent=worker.messages[0];
    assert.equal(Buffer.from(sent.body).toString(),body);
    worker.emit('message',{type:'runtime-response',id:sent.id,status:201,headers:{},body:new Uint8Array()});
    assert.equal((await pending).status,201);
    await assert.rejects(runtime.request(new Request('https://workspace-test.localhost/api/example',{method:'POST',body})),/过大/);
    assert.equal(worker.messages.length,1);
  } finally {runtime.close();}
});
test('import bodies above their own ceiling never reach the runtime',async()=>{
  const {worker,runtime}=fixture();
  try {
    let remaining=145*1024*1024+1;
    const body=new ReadableStream({pull:controller=>{const chunk=new Uint8Array(Math.min(remaining,1024*1024));controller.enqueue(chunk);remaining-=chunk.byteLength;if(!remaining)controller.close();}});
    await assert.rejects(runtime.request(new Request('https://workspace-test.localhost/api/imports/files',{method:'POST',body,duplex:'half'})),/过大/);
    assert.equal(worker.messages.length,0);
  } finally {runtime.close();}
});
test('the server gate and the import routes keep the body ceilings this bridge enforces',()=>{
  const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
  const gate=source=>{const pair=source.match(/\/api\/imports\/["']\)\s*\?\s*(\d+)\s*:\s*(\d+)\s*\)\s*\*\s*1024\s*\*\s*1024/);assert.ok(pair,'body ceiling is not written as (imports ? N : M) * 1024 * 1024');return pair.slice(1).map(Number);};
  const ceilings=source=>[...source.matchAll(/bodyLimit:\s*(\d+)\s*\*\s*1024\s*\*\s*1024/g)].map(match=>Number(match[1]));
  const [imports,others]=gate(read('./runtime-process.mjs'));
  assert.deepEqual(gate(read('../../server/src/desktop.ts')),[imports,others],'desktop.ts disagrees with runtime-process.mjs');
  assert.deepEqual(ceilings(read('../../server/src/studio-application.ts')),[others],'the server default disagrees with the bridge');
  const routes='../../server/src/routes/';
  const routeCeilings=readdirSync(new URL(routes,import.meta.url)).filter(file=>file.endsWith('.ts')&&!file.endsWith('.test.ts')).flatMap(file=>ceilings(read(routes+file)));
  assert.deepEqual(routeCeilings,[imports,imports],'an import route disagrees with the bridge');
});

test('startup diagnostics reach the caller before a generic worker-exit error',async()=>{
  const worker=new EventEmitter(); worker.kill=()=>{};
  const runtime=new DesktopRuntime(worker);
  worker.emit('message',{type:'runtime-startup-error',protocol:1,message:'AI 设置暂时无法读取，请检查系统钥匙串。'});
  worker.emit('exit',1);
  await assert.rejects(runtime.ready,/AI 设置暂时无法读取/);
  assert.equal(runtime.closed,true);
});
