import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyAppearance } from "../../shared/appearance";
import type { LettersView, WikiPage, WikiPageSummary, WikiRun } from "@the-way-here/shared";
import { Letters, letterRequestContext, perspectiveLetterRequest, requestPrompt } from "./BookLetters";
import { BookLetterComposer } from "./BookLetterComposer";

const mocks = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock("../../shared/use-api", () => ({ useApi: mocks.useApi }));
vi.mock("../desktop/InspectorContext", () => ({ PageAgentContext: () => null }));

const page: WikiPageSummary = { id: "letter-new", title: "2026-02-20 给自己的信", relativePath: "wiki/letters/2026-02-20 给自己的信.md", excerpt: "回信列表摘要", tags: [], aliases: [], category: "letters", locations: [], sources: [], modifiedAt: "2026-02-20T00:00:00Z", isSource: false };
const markdown = "# 给自己的信\n\n## 这段时间\n\n原始回信正文。\n\n## 往后\n\n继续记录。";
const document: WikiPage = { ...page, type: "letter", markdown, renderedMarkdown: markdown, properties: {}, sections: [], outgoingLinks: [], incomingLinks: [] };
const themes = ["工作", "家庭", "创作", "关系"].map((title, index) => ({ ...page, id: `theme-${index}`, title, category: "personal-lines" as const }));
const data: LettersView = {
  letters: [
    { page: { ...page, id: "letter-old", title: "较早的回信", relativePath: "wiki/letters/2024-01-01 较早的回信.md" }, letterDate: "2024-01-01", themes: [] },
    { page, letterDate: "2026-02-20", themes, evidenceFrom: "2026-01-01", evidenceTo: "2026-02-18" },
  ],
  years: ["2024", "2026"],
  threads: themes.map((theme) => ({ id: theme.id, title: theme.title, letters: [page.id], latestDate: "2026-02-20", category: "personal-lines" })),
};
const version = { id: "version-1", status: "completed", createdAt: "2026-02-21T10:00:00Z", events: [], result: { finalAnswer: "这是新视角的回信正文。" }, outputTarget: { kind: "letter-version", pageId: page.id, lensId: "lens", lensName: "示例", label: "示例视角回信" } } as unknown as WikiRun;
let runs: WikiRun[];
let lettersError: string | undefined;
let runsError: string | undefined;
let lensesRefreshError: string | undefined;
let view: LettersView;

beforeEach(() => {
  runs = [];
  lettersError = undefined;
  runsError = undefined;
  lensesRefreshError = undefined;
  view = data;
  mocks.useApi.mockImplementation((url: string) => {
    if (url === "/api/views/letters") return { data: lettersError ? undefined : view, loading: false, error: lettersError };
    if (url === "/api/runs") return { data: runs, loading: false, error: runsError };
    if (url === "/api/lenses") return { data: [{ id: "lens", displayName: "示例", attention: "关注证据" }], loading: false, refreshError: lensesRefreshError };
    if (url === "/api/views/life-map") return { data: { stages: [] }, loading: false };
    return { data: document, loading: false };
  });
});

function render(search = "") {
  return renderToStaticMarkup(<MemoryRouter initialEntries={[`/letters${search}`]}><Letters revision={0} /></MemoryRouter>);
}

// 信是另一页：地址上带 letter= 才是那一封信的纸页。
const sheet = "?letter=letter-new";

function composer() {
  return renderToStaticMarkup(<MemoryRouter><BookLetterComposer stages={[]} lenses={[{ id: "lens", displayName: "示例", attention: "关注证据", signals: [], helperUse: "", relativePath: "" }]} onClose={() => {}} onSubmit={() => {}} /></MemoryRouter>);
}

describe("letter reader", () => {
  it("offers one active request entry and builds a scoped, evidence-bound writing request", () => {
    expect(render()).toContain("主动写一封");
    const guided = requestPrompt({ stage: { title: "转折阶段", range: "2025-01 至 2025-03", pageId: "wiki/stage" }, lens: { name: "导师", attention: "未说出口的顾虑" }, focus: "一次决定" });
    expect(guided.prompt).toContain("经历：转折阶段（2025-01 至 2025-03，页面 wiki/stage）");
    expect(requestPrompt({ stage: { title: "刚辞职那段经历" }, lens: { name: "朋友" } }).prompt).toContain("经历：刚辞职那段经历\n视角：朋友");
    expect(guided.prompt).toContain("关注点：一次决定");
    expect(guided.prompt).toContain("读取并执行 build-companion-reflection");
    expect(guided.prompt).toContain("保存到当前知识库");
    const automatic = requestPrompt({ stage: { title: "刚辞职那段经历" } });
    expect(automatic.prompt).not.toContain("视角：");
    expect(automatic.prompt).not.toContain("关注点：");
    expect(requestPrompt({ description: "写一封关于最近变化的信" }).prompt).toContain("经历或时间不明确时先澄清");
  });

  it("uses stage relations as retrieval starting points and binds the run to that stage", () => {
    const stage = {
      title: "匿名阶段", range: "2024 至 2025", pageId: "wiki/stage", summary: "阶段摘要",
      related: {
        events: [{ ...page, id: "wiki/event", title: "一次转折" }],
        people: [{ ...page, id: "wiki/person", title: "一位朋友" }],
        places: [{ ...page, id: "wiki/place", title: "一座城市" }],
        systems: [{ ...page, id: "wiki/system", title: "一个项目" }],
        letters: [{ ...page, id: "wiki/letter", title: "旧回信" }],
      },
    };
    const prompt = requestPrompt({ stage }).prompt;
    for (const id of ["wiki/event", "wiki/person", "wiki/place", "wiki/system"]) expect(prompt).toContain(`[${id}]`);
    expect(prompt).toContain("需追溯原始来源");
    expect(prompt).not.toContain("wiki/letter");
    expect(letterRequestContext({ stage })).toMatchObject({ scope: "近况回信 · 主动写信", title: "匿名阶段", pageId: "wiki/stage", summary: "阶段摘要" });
    expect(letterRequestContext({ description: "匿名经历" }).pageId).toBeUndefined();
  });

  it("starts a perspective letter from source clues without passing the previous letter as context", () => {
    const lens = { id: "yanni", displayName: "雅尼", attention: "感受", signals: [], helperUse: "", relativePath: "knowledge-engine/skills/common/reasoning-lenses/references/figures/yanni.md" };
    const selected = { ...data.letters[1]!, evidenceSources: ["sources/2026-02-20.md"], page: { ...page, sources: ["原始知识库/日记/2026.02.20", "wiki synthesis"] } };
    const request = perspectiveLetterRequest(selected, lens);
    expect(request.context.pageId).toBeUndefined();
    expect(request.context.summary).toContain("原始知识库/日记/2026.02.20");
    expect(request.prompt).toContain(lens.relativePath);
    expect(request.prompt).toContain("原始知识库/日记/2026.02.20");
    expect(request.prompt).toContain("sources/2026-02-20.md");
    expect(request.prompt).not.toContain(page.id);
    expect(request.prompt).not.toContain(page.title);
    expect(request.prompt).not.toContain("wiki synthesis");
    expect(request.prompt).not.toContain("重新写");
    expect(request.prompt).toContain("build-companion-reflection 的「独立人物视角版本」");
    expect(request.prompt).toContain("只返回回信正文和依据，由系统保存");
  });

  it("offers guided blanks with the lens cards and a free-description mode", () => {
    const sheet = composer();
    expect(sheet).toContain("填空引导");
    expect(sheet).toContain("自由描述");
    expect(sheet).toContain("选择一个阶段");
    expect(sheet).toContain("自动选择视角");
    expect(sheet).toContain("生成回信");
    expect(sheet).not.toContain("<textarea");
  });

  it("shows request progress and labels only letters changed by a completed request", () => {
    runs = [{ ...version, id: "pending", sourceModule: "近况回信", displayPrompt: "主动写一封 · 转折阶段", status: "running", changes: [] }];
    expect(render()).toContain("正在写信：转折阶段");
    runs = [{ ...runs[0]!, status: "completed", changes: [{ path: page.relativePath, kind: "added" }] }];
    const html = render();
    expect(html).toContain("由你请求");
    expect(html).not.toContain("正在写信：转折阶段");
  });

  it("opens on an index of letters from newest to oldest, and a letter is its own page", () => {
    const index = render();
    expect(index).toContain('data-book-layout="catalog"');
    expect(index).toContain('data-catalog');
    expect(index.indexOf("给自己的信")).toBeLessThan(index.indexOf("较早的回信"));
    expect(index).toContain("2026-02-20");
    expect(index).not.toContain("原始回信正文。");
    const letter = render(sheet);
    expect(letter).toContain('data-book-layout="sheet"');
    expect(letter).not.toContain('data-catalog');
    expect(letter).toContain("原始回信正文。");
    expect(letter).toContain("—— 一位朋友");
  });

  it("keeps overflow themes behind a toggle and the reread menu closed initially", () => {
    const html = render(sheet);
    expect(html).toContain("工作");
    expect(html).toContain("家庭");
    expect(html).toContain("+2");
    expect(html).not.toContain("创作");
    expect(html).not.toContain("选择重读视角");
    expect(html).toContain("默认视角");
  });

  it("names the lens that wrote the letter on the reread control", () => {
    view = { ...data, letters: [data.letters[0]!, { ...data.letters[1]!, lens: { id: "lens", name: "旧称呼" } }] };
    expect(render()).toContain("示例视角");
    view = { ...data, letters: [data.letters[0]!, { ...data.letters[1]!, lens: { name: "导师" } }] };
    expect(render()).toContain("导师视角");
    view = { ...data, letters: [data.letters[0]!, { ...data.letters[1]!, lens: { id: "missing", name: "旧人物" } }] };
    expect(render()).toContain("旧人物视角");
    expect(render("?letter=letter-old")).toContain("默认视角");
  });

  it("keeps naming the lens when the lens catalog cannot be read", () => {
    view = { ...data, letters: [data.letters[0]!, { ...data.letters[1]!, lens: { name: "导师" } }] };
    mocks.useApi.mockImplementation((url: string) => {
      if (url === "/api/lenses") return { data: [], loading: false, error: "unavailable" };
      if (url === "/api/views/letters") return { data: view, loading: false, error: undefined };
      if (url === "/api/runs") return { data: [], loading: false, error: undefined };
      if (url === "/api/views/life-map") return { data: { stages: [] }, loading: false };
      return { data: document, loading: false };
    });
    const html = render();
    expect(html).toContain("导师视角");
    expect(html).toContain('aria-disabled="true"');
  });

  it("follows the version on screen and marks the lens being read as current", () => {
    view = { ...data, letters: [data.letters[0]!, { ...data.letters[1]!, lens: { id: "other", name: "另一位" } }] };
    runs = [version];
    mocks.useApi.mockImplementation((url: string) => {
      if (url === "/api/lenses") return { data: [{ id: "lens", displayName: "示例", attention: "关注证据" }, { id: "other", displayName: "另一位", attention: "关注安排" }], loading: false };
      if (url === "/api/views/letters") return { data: view, loading: false, error: undefined };
      if (url === "/api/runs") return { data: runs, loading: false, error: undefined };
      if (url === "/api/views/life-map") return { data: { stages: [] }, loading: false };
      return { data: document, loading: false };
    });
    expect(render(sheet)).toContain("示例视角");
    expect(render("?letter=letter-new&version=original")).toContain("另一位视角");
  });

  it("defaults to the latest completed version and retains original/version deep links", () => {
    runs = [version, { ...version, id: "version-2", createdAt: "2026-02-22T10:00:00Z", result: { ...version.result!, finalAnswer: "最新正文。" } }];
    expect(render(sheet)).toContain("最新正文。");
    expect(render(sheet)).toContain("历史版本 · 2");
    expect(render(sheet)).toContain("查看生成对话");
    expect(render("?letter=letter-new&version=version-1")).toContain("这是新视角的回信正文。");
    expect(render("?letter=letter-new&version=original")).toContain("原始回信正文。");
  });

  it("keeps history as the only version selector and retains the historical version banner", () => {
    runs = [version, { ...version, id: "version-2", createdAt: "2026-02-22T10:00:00Z", result: { ...version.result!, finalAnswer: "最新正文。" } }];
    const html = render(sheet);
    expect(html).toContain("历史版本 ·");
    expect(html).toContain('class="pv"');
    expect(html).not.toContain("你正在查看历史版本");
    const history = render("?letter=letter-new&version=version-1");
    expect(history).toContain("你正在查看历史版本");
    expect(history).toContain("回到最新版本");
  });

  it("honors the selected letter instead of forcing the newest one", () => {
    expect(render("?letter=letter-old")).toContain('dateTime="2024-01-01"');
    expect(render("?letter=letter-old")).not.toContain("+2");
  });

  it("reads like a letter, not an editor", () => {
    const html = render(sheet);
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("editable-document");
    expect(html).not.toContain("document-mode-switch");
    expect(html).toContain("写于 ");
    expect(html).toContain("依据 2026-01-01 至 2026-02-18 的材料");
  });

  it("shows empty/error feedback instead of loading forever", () => {
    view = { letters: [], threads: [], years: [] };
    expect(render()).toContain("还没有回信");
    view = { letters: data.letters, threads: [], years: data.years };
    expect(render("?view=theme")).toContain("这种读法下还没有回信");
    lettersError = "暂时无法连接";
    // 读不出来是一句手记口气的话，不把服务端的原文摆出来。
    expect(render()).toContain("回信暂时无法读取，请刷新重试。");
    expect(render()).not.toContain("暂时无法连接");
  });

  it("keeps original reading available when version history fails", () => {
    runsError = "历史读取失败";
    expect(render(sheet)).toContain("历史版本或视角暂时无法读取");
    expect(render(sheet)).toContain("原始回信正文。");
  });

  it("still warns when the reread lenses stop refreshing", () => {
    lensesRefreshError = "网络中断";
    const html = render(sheet);
    expect(html).toContain("历史版本或视角暂时无法读取");
    expect(html).toContain("原始回信正文。");
    expect(html).not.toContain("网络中断");
  });

  it("keeps both letters when English would have stored the translated word for all", () => {
    // 手记外观下跑：存下来的偏好给 useAppearance() 看，<html> 上的投影给翻译看。
    const store = new Map([["desktop.locale", "en"], ["desktop.appearance", "book"]]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => store.clear(),
    });
    vi.stubGlobal("document", { documentElement: { dataset: {} }, querySelector: () => null });
    applyAppearance("book");
    try {
      const html = render();
      expect(html).toContain("By time");
      expect(html).toContain("2026-02-20 给自己的信");
      expect(html).toContain("较早的回信");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
