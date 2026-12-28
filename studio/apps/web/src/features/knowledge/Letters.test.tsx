import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LettersView, WikiPage, WikiPageSummary, WikiRun } from "@the-way-here/shared";
import { Letters, letterRequestContext, perspectiveLetterRequest, requestPrompt } from "./Letters";
import { LetterLensChoices } from "./LetterLensPicker";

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
    return { data: document, loading: false };
  });
});

function render(search = "") {
  return renderToStaticMarkup(<MemoryRouter initialEntries={[`/letters${search}`]}><Letters revision={0} /></MemoryRouter>);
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

  it("shares the reread lens cards with the active letter composer", () => {
    const cards = renderToStaticMarkup(<LetterLensChoices lenses={[{ id: "lens", displayName: "示例", attention: "关注证据", signals: [], helperUse: "", relativePath: "" }]} onSelect={() => {}} />);
    expect(cards).toContain('class="letter-lens-grid"');
    expect(cards).toContain('class="letter-lens-choice"');
    expect(cards).toContain("关注证据");
    const withAuto = renderToStaticMarkup(<LetterLensChoices lenses={[]} onSelect={() => {}} onAutoSelect={() => {}} autoSelected />);
    expect(withAuto).toContain("自动选择");
    expect(withAuto).toContain('aria-pressed="true"');
  });

  it("shows request progress and labels only letters changed by a completed request", () => {
    runs = [{ ...version, id: "pending", sourceModule: "近况回信", displayPrompt: "主动写一封 · 转折阶段", status: "running", changes: [] }];
    expect(render()).toContain("正在写信：转折阶段");
    runs = [{ ...runs[0]!, status: "completed", changes: [{ path: page.relativePath, kind: "added" }] }];
    const html = render();
    expect(html).toContain("由你请求");
    expect(html).not.toContain("正在写信：转折阶段");
  });
  it("uses the shared file list with complete filenames and excerpts in descending order", () => {
    const html = render();
    const index = html.slice(html.indexOf('<section class="source-file-pane"'), html.indexOf("</section>"));
    expect(html).toContain('class="timeline-filter"');
    expect(index.indexOf("给自己的信")).toBeLessThan(index.indexOf("较早的回信"));
    expect(index).toContain("2026-02-20 给自己的信.md");
    expect(index).toContain(page.excerpt);
    expect(index).not.toContain("<time");
    expect(index).not.toContain("家庭");
    expect(html).not.toContain("letter-origin-facts");
    expect(html).not.toContain("letter-version-switcher");
    expect(html).not.toContain('aria-label="历史版本"');
    expect(html).toContain("原始回信正文。");
  });

  it("offers talking about the letter and keeps an adopted correction as a new version", () => {
    expect(render()).toContain("聊聊这封信");
    const fix = { ...version, id: "fix-1", outputTarget: { kind: "page-revision" as const, pageId: page.id, label: page.title, baseVersionId: "original" }, result: { finalAnswer: '<page-revision>{"edits":[{"original":"原始回信正文。","revised":"按你的说法改过的正文。"}]}</page-revision>', revision: { decision: "adopted" as const, at: "2026-02-21T10:00:00Z" } } };
    runs = [fix];
    const html = render();
    expect(html).toContain("按你的说法改过的正文。");
    expect(html).toContain("已按你的说法修正");
    expect(html).toContain("撤销");
    expect(html).not.toContain("原始回信正文。");
    expect(render("?letter=letter-new&version=original")).toContain("原始回信正文。");
  });

  it("keeps overflow themes accessible and reread explanations closed initially", () => {
    const html = render();
    expect(html).toContain('aria-label="另外 2 个主题"');
    expect(html).toContain("创作");
    expect(html).toContain("关系");
    expect(html).toContain("默认视角");
    expect(html).toContain('aria-label="默认视角。点击选择一个视角重读"');
    expect(html).not.toContain("选择重读视角");
  });

  it("names the lens that wrote the letter on the reread control", () => {
    view = { ...data, letters: [data.letters[0]!, { ...data.letters[1]!, lens: { id: "lens", name: "旧称呼" } }] };
    expect(render()).toContain("示例视角");
    expect(render()).toContain('aria-label="示例视角。点击换一个视角重读"');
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
      return { data: document, loading: false };
    });
    const html = render();
    expect(html).toContain("导师视角");
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toContain("点击换一个视角重读");
  });

  it("follows the version on screen and marks the lens being read as current", () => {
    view = { ...data, letters: [data.letters[0]!, { ...data.letters[1]!, lens: { id: "other", name: "另一位" } }] };
    runs = [version];
    mocks.useApi.mockImplementation((url: string) => {
      if (url === "/api/lenses") return { data: [{ id: "lens", displayName: "示例", attention: "关注证据" }, { id: "other", displayName: "另一位", attention: "关注安排" }], loading: false };
      if (url === "/api/views/letters") return { data: view, loading: false, error: undefined };
      if (url === "/api/runs") return { data: runs, loading: false, error: undefined };
      return { data: document, loading: false };
    });
    expect(render()).toContain('aria-label="示例视角。点击换一个视角重读"');
    expect(render("?letter=letter-new&version=original")).toContain('aria-label="另一位视角。点击换一个视角重读"');
    const cards = renderToStaticMarkup(<LetterLensChoices lenses={[{ id: "other", displayName: "另一位", attention: "关注安排", signals: [], helperUse: "", relativePath: "" }]} currentId="other" onSelect={() => {}} />);
    expect(cards).toContain('aria-current="true"');
    expect(cards).toContain("当前");
  });

  it("defaults to the latest completed version and retains original/version deep links", () => {
    runs = [version, { ...version, id: "version-2", createdAt: "2026-02-22T10:00:00Z", result: { ...version.result!, finalAnswer: "最新正文。" } }];
    expect(render()).toContain("最新正文。");
    expect(render()).toContain('aria-label="历史版本"');
    expect(render()).toContain("查看生成对话");
    expect(render("?letter=letter-new&version=version-1")).toContain("这是新视角的回信正文。");
    expect(render("?letter=letter-new&version=original")).toContain("原始回信正文。");
  });

  it("keeps history as the only version selector and retains the historical version banner", () => {
    runs = [version, { ...version, id: "version-2", createdAt: "2026-02-22T10:00:00Z", result: { ...version.result!, finalAnswer: "最新正文。" } }];
    const html = render();
    expect(html).toContain('aria-label="历史版本"');
    expect(html).toContain('class="letter-provenance"');
    expect(html).not.toContain("letter-version-bar");
    expect(html).not.toContain('aria-label="切换回信视角"');
    expect(html).not.toContain('role="tab"');
    expect(html).not.toContain("你正在查看历史版本");
    const history = render("?letter=letter-new&version=version-1");
    expect(history).toContain("你正在查看历史版本");
    expect(history).toContain("回到最新版本");
    expect(history).not.toContain("letter-version-document-meta");
    expect(history).not.toContain("对比两个视角");
  });

  it("honors the selected letter instead of forcing the newest one", () => {
    expect(render("?letter=letter-old")).toContain('dateTime="2024-01-01"');
    expect(render("?letter=letter-old")).not.toContain('class="letter-more-themes"');
  });

  it("uses the standard document order instead of a letter-only compact layout", () => {
    const html = render();
    expect(html).not.toContain("editable-document-properties-disclosure");
    expect(html).toMatch(/class="editable-document [^"]*document-surface[^"]*has-outline/);
    expect(html.indexOf('class="editable-document-identity')).toBeLessThan(html.indexOf('class="editable-document-body'));
    expect(html).not.toContain('class="document-meta-row"');
    expect(html).not.toContain('class="editable-document-properties"');
    expect(html).not.toContain("正文，单击后编辑");
    expect(html).not.toContain("展开全部属性");
    expect(html).not.toContain('aria-label="文档模式"');
    expect(html).not.toContain('class="document-mode-switch"');
    expect(html).not.toContain('aria-label="阅读或编辑"');
    expect(html).not.toContain('class="document-mode-bar"');
  });

  it("uses the file list and read-only document layout shared with life records", () => {
    const html = render();
    expect(html).toContain('class="source-preview"');
    expect(html).toContain('class="source-file-row active file-browser-item"');
    expect(html).toContain('class="document-readonly-title"');
    expect(html).not.toContain('class="document-file-name"');
    expect(html).not.toContain("更多文件操作");
    expect(html).not.toContain('letter-index');
    expect(html).not.toContain('letter-reading');
    expect(html).not.toContain('embedded-page');
  });

  it("keeps every letter read-only in this view", () => {
    const html = render();
    expect(html).not.toContain("document-file-name");
    expect(html).not.toContain("正文，单击后编辑");
    expect(html).not.toContain("editable-document-activate");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("更多文件操作");
  });

  it("uses the shared document layout and outline for immutable generated versions", () => {
    runs = [{ ...version, result: { ...version.result!, finalAnswer: "# 新视角\n\n## 这段时间\n\n回信内容。\n\n## 往后\n\n后续想法。" } }];
    const html = render();
    expect(html).toMatch(/class="editable-document [^"]*document-surface[^"]*has-outline/);
    expect(html).toContain('class="document-outline');
    expect(html).not.toContain("editable-document-activate");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("单击正文开始修改");
    expect(html).toContain("查看生成对话");
  });

  it("shows empty/error feedback instead of loading forever", () => {
    view = { letters: [], threads: [], years: [] };
    expect(render()).toContain("当前范围暂无回信");
    lettersError = "暂时无法连接";
    expect(render()).toContain("暂时无法连接");
    expect(render()).not.toContain("正在整理回信");
  });

  it("keeps original reading available when version history fails", () => {
    runsError = "历史读取失败";
    expect(render()).toContain("历史版本暂时无法读取");
    expect(render()).toContain("原始回信正文。");
  });

  it("still warns when the reread lenses stop refreshing", () => {
    lensesRefreshError = "网络中断";
    const html = render();
    expect(html).toContain("重读视角暂时无法读取");
    expect(html).toContain("原始回信正文。");
    expect(html).not.toContain("网络中断");
  });

  it("keeps both letters when English would have stored the translated word for all", () => {
    const store = new Map([["desktop.locale", "en"]]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => store.clear(),
    });
    try {
      const html = render();
      expect(html).toContain("All years");
      expect(html).toContain("2026-02-20 给自己的信");
      expect(html).toContain("较早的回信");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
