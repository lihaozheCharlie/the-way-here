import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("reads frozen passages and reverse links progressively and rejects a different library/version", () => {
  const dir = mkdtempSync(path.join(tmpdir(),"retrieval-reader-"));
  try {
    const file = path.join(dir,"evidence.json");
    writeFileSync(file,JSON.stringify({knowledgeBaseId:"demo",inputHash:"bound",pages:[
      {pageId:"source",markdown:"---\ntags: [海外]\n---\n我想搬家。\n后来停止计划。"},
      {pageId:"followup",markdown:"最终选择留下。"},
    ],retrieval:{profiles:[{pageId:"source",title:"原始记录",role:"personal",links:[],backlinks:["followup","foreign"],time:{bodyDateClues:[]}}]}}));
    const script = fileURLToPath(new URL("../../../../knowledge-engine/skills/common/retrieval/scripts/evidence_reader.py",import.meta.url));
    const base = [script,"--file",file,"--knowledge-base","demo","--hash","bound","--purpose","核实旧计划是否撤回"];
    const run = (...args:string[])=>JSON.parse(execFileSync("python3",[...base,...args],{encoding:"utf8"}));
    expect(run("--action","search","--terms","海外").result.total).toBe(0);
    expect(run("--action","search","--terms","搬家").result.results[0].matches[0].line).toBe(4);
    expect(run("--action","read","--page","source","--start","4","--limit","1").result.lines).toEqual([{line:4,text:"我想搬家。"}]);
    expect(run("--action","neighbors","--page","source").result.neighbors.map((n:any)=>n.pageId)).toEqual(["followup"]);
    expect(run("--action","overview","--offset","1","--limit","1").result.catalogue).toHaveLength(1);
    expect(spawnSync("python3",[...base,"--hash","wrong","--action","overview"]).status).not.toBe(0);
    expect(spawnSync("python3",[...base,"--knowledge-base","other","--action","overview"]).status).not.toBe(0);
    expect(spawnSync("python3",[...base,"--action","read","--page","foreign"]).status).not.toBe(0);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

it("orders dream operators by record date and aggregates a person across records", () => {
  const dir = mkdtempSync(path.join(tmpdir(),"retrieval-reader-"));
  try {
    const file = path.join(dir,"evidence.json");
    writeFileSync(file,JSON.stringify({knowledgeBaseId:"demo",inputHash:"bound",pages:[
      {pageId:"late",markdown:"导师说名额定了。"},
      {pageId:"early",markdown:"和导师聊了课题。\n导师提醒进度。"},
      {pageId:"undated",markdown:"导师的名字出现过。"},
    ],retrieval:{profiles:[
      {pageId:"late",title:"后来",role:"personal",time:{recordedDate:"2021-06-02"}},
      {pageId:"early",title:"当时",role:"personal",aliases:["老师"],time:{recordedDate:"2021-03-01"}},
      {pageId:"undated",title:"无日期",role:"wiki",time:{}},
    ]}}));
    const script = fileURLToPath(new URL("../../../../knowledge-engine/skills/common/retrieval/scripts/evidence_reader.py",import.meta.url));
    const base = [script,"--file",file,"--knowledge-base","demo","--hash","bound","--purpose","锚定时间线"];
    const run = (...args:string[])=>JSON.parse(execFileSync("python3",[...base,...args],{encoding:"utf8"}));
    expect(run("--action","chronology").result.records.map((r:any)=>[r.pageId,r.date]))
      .toEqual([["early","2021-03-01"],["late","2021-06-02"]]);
    expect(run("--action","chronology","--terms","名额").result.records.map((r:any)=>r.pageId)).toEqual(["late"]);
    const person = run("--action","person","--terms","导师").result;
    expect(person.total).toBe(4);
    expect(person.mentions.map((m:any)=>[m.pageId,m.line,m.ownPage])).toEqual([
      ["early",1,false],["early",2,false],["late",1,false],["undated",1,false],
    ]);
    expect(spawnSync("python3",[...base,"--action","person"]).status).not.toBe(0);
  } finally {rmSync(dir,{recursive:true,force:true});}
});

it("keeps excluded pages out of every action, with or without the library path prefix", () => {
  const dir = mkdtempSync(path.join(tmpdir(),"retrieval-reader-"));
  try {
    const file = path.join(dir,"evidence.json");
    writeFileSync(file,JSON.stringify({knowledgeBaseId:"demo",inputHash:"bound",pages:[
      {pageId:"wiki/12 近况对话/旧信",markdown:"我想搬家。"},
      {pageId:"demo/wiki/12 近况对话/带前缀的旧信",markdown:"我想搬家。"},
      {pageId:"wiki/12 近况对话",markdown:"目录页也提到搬家。"},
      {pageId:"wiki/121 别处/名字相近",markdown:"我想搬家。"},
      {pageId:"wiki/11 状态追踪/状态",markdown:"我想搬家。"},
    ],catalogue:[{pageId:"wiki/12 近况对话/旧信",title:"旧信",isSource:false,role:"wiki"}],
    retrieval:{profiles:[
      {pageId:"wiki/12 近况对话/旧信",title:"旧信",role:"wiki",time:{recordedDate:"2026-01-01"}},
      {pageId:"wiki/11 状态追踪/状态",title:"状态",role:"wiki",links:[{pageId:"wiki/12 近况对话/旧信"},{pageId:"wiki/121 别处/名字相近"}],backlinks:[],time:{recordedDate:"2026-02-01"},bodyDateClues:[]},
    ]}}));
    const script = fileURLToPath(new URL("../../../../knowledge-engine/skills/common/retrieval/scripts/evidence_reader.py",import.meta.url));
    const bound = (...args:string[])=>[script,"--file",file,"--knowledge-base","demo","--hash","bound","--purpose","只看旧信以外的记录","--exclude","wiki/12 近况对话",...args];
    type Page = {pageId:string};
    const run = (...args:string[])=>JSON.parse(execFileSync("python3",bound(...args),{encoding:"utf8"})) as {
      request:{exclude:string[]}; result:{results:Page[]; records:Page[]; total:number; neighbors:Page[]} };
    const found = run("--action","search","--terms","搬家");
    expect(found.request.exclude).toEqual(["wiki/12 近况对话"]);
    expect(found.result.results.map((hit)=>hit.pageId)).toEqual(["wiki/11 状态追踪/状态","wiki/121 别处/名字相近"]);
    expect(run("--action","chronology").result.records.map((hit)=>hit.pageId)).toEqual(["wiki/11 状态追踪/状态"]);
    expect(run("--action","person","--terms","搬家").result.total).toBe(2);
    expect(run("--action","neighbors","--page","wiki/11 状态追踪/状态").result.neighbors.map((hit)=>hit.pageId)).toEqual(["wiki/121 别处/名字相近"]);
    expect(run("--action","overview").result.total).toBe(2);
    expect(spawnSync("python3",bound("--action","read","--page","wiki/12 近况对话/旧信")).status).not.toBe(0);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
