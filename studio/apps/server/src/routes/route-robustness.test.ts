import { access, chmod, cp, mkdtemp, mkdir, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { StudioServer } from "../studio-server.js";
import { stateRootForVault } from "@the-way-here/run-manager";

const here = path.dirname(fileURLToPath(import.meta.url));
const demoVault = path.resolve(here, "../../../../../vault/demo");

type Route = { method: string; url: string; body?: Map<string, string>; query?: Map<string, string> };

// printRoutes 打印的是前缀树：一行的路径是它上面各级的标签拼起来的，方法写在行尾。
function listedRoutes(tree: string): Array<Pick<Route, "method" | "url">> {
  const prefixes: string[] = [];
  const routes: Array<Pick<Route, "method" | "url">> = [];
  for (const line of tree.split("\n")) {
    const found = /^((?:(?:│| ) {3})*)[├└]── (.*)$/.exec(line);
    if (!found) continue;
    const depth = found[1]!.length / 4;
    const label = found[2]!;
    const split = label.lastIndexOf(" (");
    prefixes[depth] = split < 0 ? label : label.slice(0, split);
    prefixes.length = depth + 1;
    const methods = split < 0 ? [] : label.slice(split + 2, -1).split(", ");
    for (const method of methods) if (method !== "HEAD") routes.push({ method, url: prefixes.join("") });
  }
  return routes;
}

// 每个接口的泛型里写着它打算读哪些字段、是什么类型（`Body: { prompt?: string }`、`Querystring: { q?: string }`），
// 写成别名的（`app.get<RunRoute>(…`）去同一个文件里找 `type RunRoute = {…}`。地址紧跟着泛型：
// app.get<{…}>("/api/x"… 或 app.route<{…}>({ url: method === "POST" ? "/api/x" : "/api/x/:id" …。
// 这里按声明读出来，声明了什么就挨个送错的类型。没写字段的接口改用下面那一份通用字段。
async function declaredRequests(): Promise<Map<string, Pick<Route, "body" | "query">>> {
  const declared = new Map<string, Pick<Route, "body" | "query">>();
  for (const file of (await readdir(here)).filter(name => name.endsWith(".ts") && !name.endsWith(".test.ts"))) {
    const text = await readFile(path.join(here, file), "utf8");
    for (const found of text.matchAll(/\bapp\.(?:get|post|put|patch|delete|route)\s*(?:<([\s\S]*?)>)?\s*\(/g)) {
      const name = found[1];
      const generic = name && /^\w+$/.test(name) ? new RegExp(`\\b(?:type|interface)\\s+${name}\\s*=?\\s*\\{([\\s\\S]*?)\\n\\}`).exec(text)?.[1] : name;
      if (!generic || !/\b(Body|Querystring)\b/.test(generic)) continue;
      const fields = (section: string) => {
        const literal = new RegExp(`${section}\\s*:\\s*\\{([^}]*)\\}`).exec(generic)?.[1];
        return new Map([...(literal ?? "").matchAll(/(\w+)\??\s*:\s*([^;]+);?/g)].map(field => [field[1]!, field[2]!.trim()]));
      };
      const after = text.slice(found.index! + found[0].length, found.index! + found[0].length + 400);
      for (const url of new Set([...after.matchAll(/["'`](\/api\/[^"'`]*)["'`]/g)].map(match => match[1]!))) declared.set(url, { body: fields("Body"), query: fields("Querystring") });
    }
  }
  return declared;
}

function declarationFor(declared: Map<string, Pick<Route, "body" | "query">>, url: string): Pick<Route, "body" | "query"> {
  const exact = declared.get(url);
  if (exact) return exact;
  // 同一个地址的几种方法共用一份声明时，带参数的那条按前缀找。
  const wider = [...declared.keys()].filter(key => url.startsWith(key)).sort((a, b) => b.length - a.length)[0];
  return (wider && declared.get(wider)) || {};
}

const activeField = (route: Route, active: string) => route.body?.has("knowledgeBaseId") ? { knowledgeBaseId: active } : {};

// 确认类的接口（打开别的知识空间、迁移内容）只有 confirmed === true 才真执行，探查永远不送 true。
function wrongValues(field: string, type: string): unknown[] {
  if (field === "confirmed") return [123, "yes", {}, null];
  if (/\bstring\b/.test(type)) return [123, { x: 1 }, [], true];
  if (/\bboolean\b/.test(type)) return [123, "yes", {}];
  if (/\bnumber\b/.test(type)) return ["1", {}, true];
  return [123, { x: 1 }, [], true, null];
}

// 没写出字段类型的接口挨这一份：服务端各处读过的字段名，每个都是错的类型。
const genericBody = {
  id: 1, requestId: "x", name: {}, title: true, folder: 123, path: 123, parent: 123, targetFolder: 123, pageId: 123, fileName: 123,
  text: 123, markdown: 123, transcript: 123, thinking: 123, prompt: 123, thoughts: 123, thoughtKind: 123,
  mode: 123, model: 123, effort: 123, reasoning: 123, reasoning_effort: 123, output_config: 123, runtimeId: 123,
  decision: 123, action: 123, revision: "x", expectedModifiedAt: 123, expectedFileCount: "x", diaryDate: 123, diaryTimeZone: 123,
  destination: 123, channel: 123, autoBuild: "x", split: 123, slice: 123, length: "x", byteLength: "x", aiWritable: "x", on: 123,
  label: 123, key: 123, headers: "x", recordingPath: 123, files: "x", ids: "x", sources: "x", payload: 123, q: 123,
  dataSharingConsent: "yes", codex: { model: 123, effort: {} }, thirdParty: { providerId: 123, model: {}, effort: true, apiKey: 123, clearApiKey: "x" },
};

type Shot = { label: string; method: string; url: string; status: number; body: string };

async function shoot(server: StudioServer, routes: Route[]): Promise<Shot[]> {
  const active = (await server.app.inject("/api/vault")).json().knowledgeBaseId as string;
  const shots: Shot[] = [];
  const send = async (label: string, route: Pick<Route, "method" | "url">, query: string, payload?: unknown, headers?: Record<string, string>) => {
    const response = await server.app.inject({ method: route.method as "GET", url: route.url + query, headers, payload: payload as never });
    shots.push({ label, method: route.method, url: route.url + query, status: response.statusCode, body: response.body.slice(0, 200) });
  };
  const parameterValues = ["missing-id", "..%2F..%2Fsecret", "%00", "x".repeat(400)];
  for (const route of routes) {
    const queryFields = [...(route.query ?? [])];
    const queries = route.method === "GET"
      ? ["", "?knowledgeBaseId=" + encodeURIComponent(active), "?knowledgeBaseId=..%2F..%2Fetc&page=abc&limit=-1&parent=..&id=..&month=x&sort=nope&category=..&channel=nope&variant=..&signalId=..&clueId=..&photoId=..",
        // 同一个参数出现两次会被解析成数组；类型声明拦不住它。
        ...queryFields.flatMap(([field]) => [`?${field}=1&${field}=2`, `?${field}=..%2F..`]),
        ...(queryFields.length ? ["?" + queryFields.map(([field]) => `${field}=x`).join("&") + (queryFields.some(([field]) => field === "knowledgeBaseId") ? "" : `&knowledgeBaseId=${active}`)] : [])]
      : [""];
    const bodies: Array<{ label: string; payload: unknown; headers?: Record<string, string> }> = route.method === "GET" ? [{ label: "", payload: undefined }] : [
      { label: "空对象", payload: {} },
      { label: "null", payload: null },
      { label: "数组", payload: [] },
      { label: "全错", payload: { ...activeField(route, active), ...genericBody } },
      { label: "只带当前库", payload: { knowledgeBaseId: active } },
      { label: "过期页签", payload: { ...activeField(route, active), mode: "nope", prompt: 123 }, headers: { "x-twh-knowledge-base": "stale-tab" } },
      { label: "坏 JSON", payload: "{not json", headers: { "content-type": "application/json" } },
      { label: "纯文本", payload: "plain text", headers: { "content-type": "text/plain" } },
      // 一次只错一个字段：校验常常在第一个坏字段处就返回，全错的请求走不到后面的字段。
      ...(route.body?.size ? [...route.body].flatMap(([field, type]) => wrongValues(field, type).map(value => ({ label: `${field}=${JSON.stringify(value)}`, payload: { ...activeField(route, active), [field]: value } }))) : []),
    ];
    for (const base of route.url.includes(":") ? parameterValues.map(value => ({ ...route, url: route.url.replace(/:[A-Za-z]+/g, value) })) : [route]) {
      for (const query of queries) for (const body of bodies) await send(body.label, base, query, body.payload, body.headers);
    }
  }
  return shots;
}

async function withServer<T>(prepare: (root: string) => Promise<void>, run: (server: StudioServer, root: string) => Promise<T>): Promise<T> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "twh-routes-")));
  // 这台机器上可能装着能用的 Codex 或 pi：放一个立刻失败的替身，起任务的接口只能在启动前被拒，不会真跑模型。
  const bin = path.join(root, "bin");
  await mkdir(bin);
  for (const command of ["codex", "pi"]) {
    const file = path.join(bin, command);
    await writeFile(file, "#!/bin/sh\nexit 1\n");
    await chmod(file, 0o755);
  }
  const originalPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${originalPath}`;
  let server: StudioServer | undefined;
  try {
    await prepare(root);
    server = await (await import("../studio-server.js")).StudioServer.create({ vaultRoot: root, development: true, log: false });
    await server.app.ready();
    return await run(server, root);
  } finally {
    process.env.PATH = originalPath;
    await server?.close();
    await rm(root, { recursive: true, force: true });
    await rm(stateRootForVault(root), { recursive: true, force: true });
  }
}

const unhandled: string[] = [];
beforeAll(() => {
  process.on("unhandledRejection", record);
  process.on("uncaughtException", record);
  function record(reason: unknown) { unhandled.push(reason instanceof Error ? `${reason.message}` : String(reason)); }
});
afterAll(() => { expect(unhandled).toEqual([]); });

it("reads every registered route and its declared fields out of the route table and source", async () => {
  await withServer(async root => { await mkdir(path.join(root, "wiki")); await mkdir(path.join(root, "sources")); }, async server => {
    const routes = listedRoutes(server.app.printRoutes());
    expect(routes.length).toBeGreaterThan(80);
    expect(routes.map(route => `${route.method} ${route.url}`)).toEqual(expect.arrayContaining(["GET /api/health", "POST /api/sources/folders", "POST /api/sources/folder-action", "DELETE /api/sources/file", "GET /api/pages/*", "PATCH /api/source-connections/:id", "POST /api/runs/:id/approval"]));
    expect(new Set(routes.map(route => `${route.method} ${route.url}`)).size).toBe(routes.length);
    const declared = await declaredRequests();
    expect(declared.size).toBeGreaterThan(60);
    expect(declared.get("/api/pages/rename")?.body).toEqual(new Map([["pageId", "string"], ["fileName", "string"], ["expectedModifiedAt", "string"]]));
    expect(declared.get("/api/search")?.query).toEqual(new Map([["q", "string"], ["sources", "string"]]));
    expect(declared.get("/api/source-connections/:id")?.body?.has("path")).toBe(true);
  });
});

async function expectNoServerErrors(name: string, prepare: (root: string) => Promise<void>) {
  await withServer(prepare, async server => {
    const declared = await declaredRequests();
    // 事件流一直开着不结束，单独测。
    const routes = listedRoutes(server.app.printRoutes()).filter(route => route.url !== "/api/events")
      .map(route => ({ ...route, ...declarationFor(declared, route.url) }));
    const shots = await shoot(server, routes);
    if (process.env.TWH_ROUTE_PROBE_OUT) await writeFile(path.join(process.env.TWH_ROUTE_PROBE_OUT, `shots-${name}.json`), JSON.stringify(shots, null, 1));
    // 500 只可能来自没接住的异常；服务端故意回的 503、507 是环境不满足（不是桌面宿主、iCloud 配额），要带着原因。
    const crashes = shots.filter(shot => shot.status === 500);
    expect(crashes, `${name}：${routes.length} 个接口、${shots.length} 次请求里出现 500`).toEqual([]);
    // 界面只读 error；没有原因的失败等于让用户对着一个数字猜。坏 JSON 和纯文本是 Fastify 自己拒的，保持它默认的响应。
    const reasonless = shots.filter(shot => shot.status >= 400 && !["坏 JSON", "纯文本"].includes(shot.label) && !/^\{"error":\s*"/.test(shot.body));
    expect(reasonless, `${name}：失败响应里没有 error 原因`).toEqual([]);
  });
}

it("answers bad input on every route without a server error, in an empty workspace", { timeout: 120_000 }, async () => {
  await expectNoServerErrors("空工作区", async root => {
    await mkdir(path.join(root, "wiki")); await mkdir(path.join(root, "sources"));
    await writeFile(path.join(root, "sources", "anonymous.md"), "# 匿名记录\n\n虚构测试材料。");
  });
});

it("keeps the reason of a request error a handler did not catch, and lets the library delete answer bad ids itself", async () => {
  await withServer(async root => { await mkdir(path.join(root, "wiki")); await mkdir(path.join(root, "sources")); }, async server => {
    const active = (await server.app.inject("/api/vault")).json().knowledgeBaseId as string;
    const missing = await server.app.inject(`/api/predictions?knowledgeBaseId=${encodeURIComponent(active)}`);
    expect({ status: missing.statusCode, body: missing.json() }).toEqual({ status: 409, body: { error: expect.stringContaining("找不到知识引擎的文件") } });
    // 工作区还没有配置文件时，删除回答的是它自己的 409；有配置时是 404。两种都带原因，都不是 500。
    for (const [id, statuses] of [["missing-id", [404, 409]], ["%00", [400]], ["..%2F..%2Fsecret", [400]]] as const) {
      const deleted = await server.app.inject({ method: "DELETE", url: `/api/vault/${id}` });
      expect(statuses, `${id}: ${deleted.body}`).toContain(deleted.statusCode);
      expect(typeof deleted.json().error, id).toBe("string");
    }
    const repeated = await server.app.inject("/api/search?q=1&q=2");
    expect({ status: repeated.statusCode, body: repeated.json() }).toEqual({ status: 400, body: { error: "查询参数 q 只能出现一次" } });
    const settings = await server.app.inject({ method: "PUT", url: "/api/agent-settings", payload: "null", headers: { "content-type": "application/json" } });
    expect({ status: settings.statusCode, body: settings.json() }).toEqual({ status: 400, body: { error: "Agent 设置必须是对象" } });
  });
});

it.skipIf(!(await access(demoVault).then(() => true, () => false)))("answers bad input on every route without a server error, on the demo library", { timeout: 120_000 }, async () => {
  await expectNoServerErrors("演示库", async root => {
    const knowledge = path.resolve(demoVault, "..", "..", "knowledge-engine");
    await mkdir(path.join(root, "vault"));
    await cp(demoVault, path.join(root, "vault", "demo"), { recursive: true });
    await cp(knowledge, path.join(root, "knowledge-engine"), { recursive: true, filter: source => ![".runtime", "__pycache__", ".DS_Store"].includes(path.basename(source)) });
    await writeFile(path.join(root, "the-way-here.config.yaml"), `version: 3
defaultKnowledgeBase: demo
paths:
  skills: knowledge-engine/skills
  tools: knowledge-engine/tools
knowledgeBases:
  demo:
    name: 匿名演示
    paths:
      wiki: vault/demo/wiki
      sources: vault/demo/sources
agents:
  runtimes:
    codex:
      enabled: false
    pi:
      enabled: false
validation:
  commands: []
`);
  });
});
