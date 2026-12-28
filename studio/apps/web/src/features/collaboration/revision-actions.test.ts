import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentQuote, WikiPage, WikiRun } from "@the-way-here/shared";
import { adoptRevision, keepRevision, undoRevision } from "./revision-actions";
import { REVISION_END, REVISION_START } from "./revision";

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("../../api", () => ({ api: mocks.api }));

const page = (id: string, markdown: string): WikiPage => ({
  id, type: "wiki", title: id, relativePath: `${id}.md`, excerpt: "", tags: [], aliases: [], category: "personal-lines", locations: [], sources: [], modifiedAt: "2026-12-01T00:00:00.000Z", isSource: false,
  markdown, renderedMarkdown: markdown, properties: {}, sections: [], outgoingLinks: [], incomingLinks: [],
});

const answer = (original: string, revised: string) => `${REVISION_START}${JSON.stringify({ edits: [{ original, revised }] })}${REVISION_END}`;

function run(overrides: Partial<WikiRun>): WikiRun {
  return { id: "run-1", knowledgeBaseId: "demo", configSnapshot: { paths: { wiki: "wiki", sources: "sources" } } as never, title: "处理", prompt: "p", mode: "read", status: "completed", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", events: [], approvals: [], changes: [], ...overrides };
}

const lineQuote: AgentQuote = {
  kind: "line", pageId: "wiki/line", crumb: "理解自己 › 主线", title: "主线", content: "内容", excerpt: "结论",
  segments: [
    { key: "take", kind: "take", label: "这一句判断", text: "先把事做完。" },
    { key: "rule", kind: "rule", label: "现在的做法", text: "先问清楚再动手。", pageId: "wiki/clue" },
  ],
};

beforeEach(() => { mocks.api.mockReset(); });

describe("applying revision decisions", () => {
  it("rewrites the bound page with the page's revision token and then records adoption", async () => {
    const target = { kind: "page-revision" as const, pageId: "wiki/line", label: "主线" };
    const original = "---\ntype: wiki\n---\n# 主线\n\n先把事做完。\n";
    mocks.api.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/pages/wiki/line" && !init?.method) return page("wiki/line", original);
      if (url === "/api/pages/wiki/line" && init?.method === "PUT") return { ok: true, modifiedAt: "2026-12-02T00:00:00.000Z" };
      if (url === "/api/runs/run-1/revision") return { ...run({}), result: { finalAnswer: answer("先把事做完。", "先把要紧的事做完。"), revision: { decision: "adopted", at: "2026-12-02T00:00:00.000Z" } } };
      throw new Error(`unexpected ${url}`);
    });
    const decision = await adoptRevision(run({ outputTarget: target, contextQuote: lineQuote, result: { finalAnswer: answer("先把事做完。", "先把要紧的事做完。") } }));
    expect(decision.failed).toEqual([]);
    const put = mocks.api.mock.calls.find(([, init]) => init?.method === "PUT")!;
    expect(JSON.parse(put[1].body)).toEqual({ markdown: "---\ntype: wiki\n---\n# 主线\n\n先把要紧的事做完。\n", expectedModifiedAt: "2026-12-01T00:00:00.000Z" });
    expect(mocks.api.mock.calls.at(-1)).toEqual(["/api/runs/run-1/revision", { method: "POST", body: JSON.stringify({ decision: "adopted" }) }]);
  });

  it("rewrites a clue's page when the line's displayed rule came from that clue", async () => {
    const target = { kind: "page-revision" as const, pageId: "wiki/line", label: "主线" };
    mocks.api.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/pages/wiki/clue" && !init?.method) return page("wiki/clue", "# 线索\n\n先问清楚再动手。\n");
      if (url === "/api/pages/wiki/clue" && init?.method === "PUT") return { ok: true };
      if (url === "/api/runs/run-1/revision") return run({});
      throw new Error(`unexpected ${url} ${init?.method || ""}`);
    });
    const result = await adoptRevision(run({ outputTarget: target, contextQuote: lineQuote, result: { finalAnswer: answer("先问清楚再动手。", "先问清楚接下来要做的任务。") } }));
    expect(result.failed).toEqual([]);
    expect(mocks.api.mock.calls.map(([url, init]) => `${init?.method || "GET"} ${url}`)).toEqual(["GET /api/pages/wiki/clue", "PUT /api/pages/wiki/clue", "POST /api/runs/run-1/revision"]);
    expect(JSON.parse(mocks.api.mock.calls[1]![1].body).markdown).toBe("# 线索\n\n先问清楚接下来要做的任务。\n");
  });

  it("does not change the page or record a decision when the original sentence cannot be found", async () => {
    const target = { kind: "page-revision" as const, pageId: "wiki/line", label: "主线" };
    mocks.api.mockImplementation(async (url: string) => { if (url === "/api/pages/wiki/line") return page("wiki/line", "# 主线\n\n页面已经不一样了。\n"); throw new Error(`unexpected ${url}`); });
    const result = await adoptRevision(run({ outputTarget: target, contextQuote: lineQuote, result: { finalAnswer: answer("先把事做完。", "先把要紧的事做完。") } }));
    expect(result.failed).toEqual([0]);
    expect(mocks.api.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    expect(mocks.api.mock.calls.some(([url]) => String(url).includes("/revision"))).toBe(false);
  });

  it("leaves the page untouched when one of several proposed edits cannot be placed", async () => {
    const target = { kind: "page-revision" as const, pageId: "wiki/line", label: "主线" };
    mocks.api.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/pages/wiki/line" && !init?.method) return page("wiki/line", "# 主线\n\n先把事做完。\n\n另一句还在。\n");
      throw new Error(`unexpected ${init?.method || "GET"} ${url}`);
    });
    const edits = [{ original: "先把事做完。", revised: "先把要紧的事做完。" }, { original: "页面上没有这一句。", revised: "改不了" }];
    const result = await adoptRevision(run({ outputTarget: target, contextQuote: lineQuote, result: { finalAnswer: `${REVISION_START}${JSON.stringify({ edits })}${REVISION_END}` } }));
    expect(result.failed).toEqual([1]);
    expect(mocks.api.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    expect(mocks.api.mock.calls.some(([url]) => String(url).includes("/revision"))).toBe(false);
  });

  it("records a letter correction without touching the original letter file", async () => {
    const target = { kind: "page-revision" as const, pageId: "wiki/letter", label: "一封信", baseVersionId: "original" };
    mocks.api.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/pages/wiki/letter" && !init?.method) return page("wiki/letter", "# 一封信\n\n你总觉得自己不够好。\n");
      if (url === "/api/runs/run-1/revision") return { id: "run-1", result: { revision: { decision: "adopted" } } };
      throw new Error(`unexpected ${init?.method || "GET"} ${url}`);
    });
    const result = await adoptRevision(run({ outputTarget: target, result: { finalAnswer: answer("你总觉得自己不够好。", "你常常担心自己做得不够。") } }));
    expect(result.failed).toEqual([]);
    expect(mocks.api.mock.calls.map(([url, init]) => `${init?.method || "GET"} ${url}`)).toEqual(["GET /api/pages/wiki/letter", "POST /api/runs/run-1/revision"]);
  });

  it("does not record a letter correction that no longer matches its base version", async () => {
    const target = { kind: "page-revision" as const, pageId: "wiki/letter", label: "一封信", baseVersionId: "original" };
    mocks.api.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/pages/wiki/letter" && !init?.method) return page("wiki/letter", "# 一封信\n\n信里已经换了说法。\n");
      throw new Error(`unexpected ${init?.method || "GET"} ${url}`);
    });
    const result = await adoptRevision(run({ outputTarget: target, result: { finalAnswer: answer("你总觉得自己不够好。", "你常常担心自己做得不够。") } }));
    expect(result.failed).toEqual([0]);
    expect(mocks.api.mock.calls.some(([url]) => String(url).includes("/revision"))).toBe(false);
  });

  it("reverses the page on undo only for an adopted page correction, and just clears kept decisions", async () => {
    const target = { kind: "page-revision" as const, pageId: "wiki/line", label: "主线" };
    const adopted = run({ outputTarget: target, contextQuote: lineQuote, result: { finalAnswer: answer("先把事做完。", "先把要紧的事做完。"), revision: { decision: "adopted", at: "x" } } });
    mocks.api.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/pages/wiki/line" && !init?.method) return page("wiki/line", "# 主线\n\n先把要紧的事做完。\n");
      if (url === "/api/pages/wiki/line" && init?.method === "PUT") return { ok: true };
      if (url === "/api/runs/run-1/revision") return run({});
      throw new Error(`unexpected ${url}`);
    });
    await undoRevision(adopted);
    expect(mocks.api.mock.calls.map(([url, init]) => `${init?.method || "GET"} ${url}`)).toEqual(["GET /api/pages/wiki/line", "PUT /api/pages/wiki/line", "POST /api/runs/run-1/revision"]);
    expect(JSON.parse(mocks.api.mock.calls[1]![1].body).markdown).toBe("# 主线\n\n先把事做完。\n");

    mocks.api.mockReset();
    mocks.api.mockResolvedValue({ id: "run-1" });
    await undoRevision(run({ outputTarget: target, contextQuote: lineQuote, result: { finalAnswer: answer("先把事做完。", "先把要紧的事做完。"), revision: { decision: "kept", at: "x" } } }));
    expect(mocks.api.mock.calls).toEqual([["/api/runs/run-1/revision", { method: "POST", body: JSON.stringify({ decision: "undone" }) }]]);

    mocks.api.mockReset();
    mocks.api.mockResolvedValue({ id: "run-1" });
    await keepRevision(run({ outputTarget: target, result: { finalAnswer: answer("先把事做完。", "先把要紧的事做完。") } }));
    expect(mocks.api.mock.calls).toEqual([["/api/runs/run-1/revision", { method: "POST", body: JSON.stringify({ decision: "kept" }) }]]);
  });
});
