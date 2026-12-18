import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyAppearance } from "../appearance";
import type { LettersView, PersonInsight, ReasoningLens, RelationshipsView, StructuredCard, VaultInfo, WikiPage, WikiPageSummary } from "@the-way-here/shared";
import { ActiveLibraryProvider } from "./locale";
import { BookNow } from "../../features/overview/BookNow";
import { Letters, LensMenu } from "../../features/knowledge/BookLetters";
import { FileBrowserItem } from "../FileBrowser";
import { FileMenu } from "../FileMenu";
import { demoSeedExcerpts } from "./demo-excerpt-data";
import { SearchResults } from "../../features/knowledge/BookSearchResults";
import { BookInsight } from "../../features/knowledge/BookInsight";
import { BookPeople } from "../../features/knowledge/BookPeople";
import { BookTalks } from "../../features/overview/BookTalks";
import { BookKnow } from "../../features/knowledge/BookKnow";
import { TagSummary } from "../../features/knowledge/TagSummary";
import { SourceProperties } from "../DocumentProperties";
import { SourceKnowledgeConnections } from "../../features/sources/Sources";
import { AiConfiguration } from "../../features/collaboration/BookAgentSettings";

const mocks = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock("../../shared/use-api", () => ({ useApi: mocks.useApi }));
vi.mock("../../features/desktop/InspectorContext", () => ({ PageAgentContext: () => null }));

const storage = new Map<string, string>();
const localStorageStub: Storage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => { storage.set(key, value); },
  removeItem: (key) => { storage.delete(key); },
  clear: () => { storage.clear(); },
  key: (index) => [...storage.keys()][index] ?? null,
  get length() { return storage.size; },
};

const CJK = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/;

function chromeText(html: string): string {
  const decoded = html
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
  const attrs = [...decoded.matchAll(/\b(?:aria-label|title|placeholder|aria-description)="([^"]*)"/g)].map((match) => match[1] ?? "");
  const text = decoded.replace(/<[^>]+>/g, " ");
  return `${text}\n${attrs.join("\n")}`.replace(/【[^】]*】/g, "");
}

const page: WikiPageSummary = {
  id: "letter-new",
  title: "A letter to myself",
  relativePath: "wiki/letters/a-letter-to-myself.md",
  excerpt: "A short summary",
  tags: [],
  aliases: [],
  category: "letters",
  locations: [],
  sources: [],
  modifiedAt: "2026-02-20T00:00:00Z",
  isSource: false,
};
const markdown = "# A letter\n\nThe body stays in English.\n\nA seeded aside 【中文片段】 stays inside brackets.\n\n## Later\n\nKeep going.";
const documentPage: WikiPage = { ...page, type: "letter", markdown, renderedMarkdown: markdown, properties: {}, sections: [], outgoingLinks: [], incomingLinks: [] };
const themes = ["Work", "Home"].map((title, index) => ({ ...page, id: `theme-${index}`, title, category: "personal-lines" as const }));
const letters: LettersView = {
  letters: [{ page, letterDate: "2026-02-20", themes, evidenceFrom: "2026-01-01", evidenceTo: "2026-02-18" }],
  years: ["2026"],
  threads: themes.map((theme) => ({ id: theme.id, title: theme.title, letters: [page.id], latestDate: "2026-02-20", category: "personal-lines" })),
};
const vault = {
  name: "The Way Here 演示 Wiki",
  root: "/demo",
  knowledgeBaseId: "demo",
  knowledgeBases: [{ id: "demo", name: "The Way Here 演示 Wiki" }],
  adapter: "local",
  pageCount: 1,
  sourceCount: 1,
  lastIndexedAt: "2026-02-20T00:00:00Z",
  categories: {},
  agentAvailable: false,
  runtimes: [],
  companionshipStartedAt: "2024-01-01T00:00:00.000Z",
} as VaultInfo;

beforeEach(() => {
  storage.clear();
  storage.set("desktop.locale", "en");
  // 手记外观下跑：存下来的偏好给 useAppearance() 看，<html> 上的投影给翻译看。
  storage.set("desktop.appearance", "book");
  Object.defineProperty(globalThis, "document", { value: { documentElement: { dataset: {} }, querySelector: () => null }, configurable: true });
  applyAppearance("book");
  Object.defineProperty(globalThis, "localStorage", { value: localStorageStub, configurable: true });
  mocks.useApi.mockImplementation((url: string) => {
    if (url === "/api/vault") return { data: vault, loading: false };
    if (url === "/api/views/letters") return { data: letters, loading: false };
    if (url === "/api/runs") return { data: [], loading: false };
    if (url === "/api/lenses") return { data: [{ id: "lens", displayName: "Example", attention: "Evidence", signals: [], helperUse: "", relativePath: "lenses/example.md" }], loading: false };
    if (url === "/api/views/life-map") return { data: { stages: [] }, loading: false };
    if (url.startsWith("/api/pages/")) return { data: documentPage, loading: false };
    return { data: undefined, loading: false };
  });
});

function renderNow() {
  return renderToStaticMarkup(<MemoryRouter><ActiveLibraryProvider id="demo"><BookNow revision={0} knowledgeBaseId="demo" /></ActiveLibraryProvider></MemoryRouter>);
}

function renderLetters(url = "/letters") {
  return renderToStaticMarkup(<MemoryRouter initialEntries={[url]}><ActiveLibraryProvider id="demo"><Letters revision={0} /></ActiveLibraryProvider></MemoryRouter>);
}

describe("English chrome", () => {
  it("renders Now without Chinese in visible text or accessible names", () => {
    const html = renderNow();
    expect(html).toContain("Jot something down");
    expect(html).toContain("Recently written");
    expect(html).toContain("Questions worth talking about");
    expect(chromeText(html)).not.toMatch(CJK);
  });

  it("renders Letters without Chinese chrome, aside from bracketed demo content", () => {
    // /letters 是回信的目录；地址上带了 letter= 才是那一封信的纸页。
    const index = renderLetters();
    expect(index).toContain("Write one now");
    expect(index).toContain("Default lens");
    expect(chromeText(index)).not.toMatch(CJK);
    const html = renderLetters(`/letters?letter=${encodeURIComponent(page.id)}`);
    expect(html).toContain("【中文片段】");
    expect(chromeText(html)).not.toMatch(CJK);
  });

  it("flags a failed refresh of the latest understanding in English", () => {
    mocks.useApi.mockImplementation((url: string) => {
      if (url === "/api/vault") return { data: vault, loading: false };
      if (url === "/api/pages?sources=false") return { data: [], loading: false, refreshError: "网络中断" };
      return { data: undefined, loading: false };
    });
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={["/knowledge"]}><ActiveLibraryProvider id="demo"><BookKnow revision={0} /></ActiveLibraryProvider></MemoryRouter>);
    // 这一章从目录开始，四行各通到一个 小节；摘要不再摆在这里。
    expect(html).toContain("Understanding");
    expect(html).toContain('data-catalog');
    expect(html).not.toContain("网络中断");
    expect(chromeText(html)).not.toMatch(CJK);
  });

  it("translates the reasoning lenses", () => {
    const lenses: ReasoningLens[] = [
      ["albert-einstein", "阿尔伯特·爱因斯坦", "默认参照系、隐藏假设、关系和惊奇", "提出一个新的参照位置或隐藏假设", ["抽象问题", "学习"]],
      ["elon-musk", "埃隆·马斯克", "底层约束、关键瓶颈和验证速度", "指出一个底层约束、瓶颈或可验证台阶", ["技术研发"]],
      ["charlie-munger", "查理·芒格", "机制、激励、重复模式和可避免的大错", "校验一个机制盲点、反例或严重下行", ["复杂决策"]],
      ["richard-feynman", "理查德·费曼", "证据、真正理解、自我欺骗和诚实未知", "校验一个证据跳跃、竞争解释或可验证问题", ["研究"]],
      ["steve-jobs", "史蒂夫·乔布斯", "真正重要的体验、专注、取舍和有限生命", "确认一项核心体验、必要取舍或应删除的支线", ["产品"]],
      ["warren-buffett", "沃伦·巴菲特", "长期承担者、信任、复利和不可逆损失", "校验一个长期承担、不可逆损失或现实底盘问题", ["金钱"]],
      ["benjamin-franklin", "本杰明·富兰克林", "价值怎样进入日常、人与人怎样共同改进", "把一个价值判断落到日常证据或低负担实验", ["习惯"]],
      ["yanni", "雅尼", "场景里的感受、内在声音、并存情绪和非功利价值", "补充被遗漏的感受、非功利价值或创作自由", ["音乐"]],
      ["zeng-guofan", "曾国藩", "立志是否真、功夫断在哪里、言与行的落差", "校验一处功夫间断或立志只停在口头", ["立志与中断", "日记复盘"]],
    ].map(([id, displayName, attention, helperUse, signals]) => ({ id, displayName, attention, helperUse, signals, relativePath: `lenses/${id}.md` })) as ReasoningLens[];
    const html = renderToStaticMarkup(<LensMenu lenses={lenses} currentName="" onPick={() => undefined} />);
    expect(html).toContain("Albert Einstein");
    expect(html).toContain("Elon Musk");
    expect(html).toContain("Charlie Munger");
    expect(html).toContain("Richard Feynman");
    expect(html).toContain("Steve Jobs");
    expect(html).toContain("Warren Buffett");
    expect(html).toContain("Benjamin Franklin");
    expect(html).toContain("Yanni");
    expect(html).toContain("Zeng Guofan");
    expect(html).toContain("Default frames of reference");
    expect(chromeText(html)).not.toMatch(CJK);
  });

  it("overlays demo letter titles, excerpts, and the file-actions name", () => {
    const relativePath = "wiki/12 近况对话/2026-09-20 芒格视角：别让掌声替你决定投入.md";
    const excerpt = demoSeedExcerpts[relativePath]!;
    const title = "2026-09-20 芒格视角：别让掌声替你决定投入";
    const html = renderToStaticMarkup(<MemoryRouter><ActiveLibraryProvider id="demo"><FileBrowserItem page={{ title, relativePath, excerpt }} active={false} onSelect={() => undefined} actions={<FileMenu page={{ id: "wiki/12 近况对话/2026-09-20 芒格视角：别让掌声替你决定投入", title, relativePath, excerpt }} />} /></ActiveLibraryProvider></MemoryRouter>);
    const text = chromeText(html);
    expect(text).toContain("Munger lens: don't let applause decide what you invest in");
    expect(text).toContain("You brought the work out to share");
    expect(text).toContain("More actions: Munger lens: don't let applause decide what you invest in");
    expect(text).not.toMatch(CJK);
  });

  it("overlays demo life-record excerpts", () => {
    const relativePath = "sources/照片记忆/一张新城市餐桌的照片.md";
    const excerpt = demoSeedExcerpts[relativePath]!;
    const title = "一张新城市餐桌的照片";
    const html = renderToStaticMarkup(<MemoryRouter><ActiveLibraryProvider id="demo"><FileBrowserItem page={{ title, relativePath, excerpt }} active={false} onSelect={() => undefined} actions={<FileMenu page={{ id: relativePath.replace(/\.md$/, ""), title, relativePath, excerpt }} />} /></ActiveLibraryProvider></MemoryRouter>);
    const text = chromeText(html);
    expect(text).toContain("A photo of a table in a new city · fictional demo");
    expect(text).toContain("This is a fully fictional demo photo memory.");
    expect(text).toContain("More actions: A photo of a table in a new city · fictional demo");
    expect(text).not.toMatch(CJK);
  });

  it("names the current lens in English on the reread control", () => {
    const lens = { id: "charlie-munger", displayName: "Charlie Munger", attention: "Mechanisms, incentives, repeated patterns", helperUse: "", signals: [], relativePath: "lenses/charlie-munger.md" } as ReasoningLens;
    const other = { ...lens, id: "yanni", displayName: "Yanni", attention: "Feelings in the scene", helperUse: "", signals: [], relativePath: "lenses/yanni.md" } as ReasoningLens;
    const unrecorded = renderToStaticMarkup(<MemoryRouter><ActiveLibraryProvider id="demo"><LensMenu lenses={[lens, other]} currentName="" onPick={() => undefined} /></ActiveLibraryProvider></MemoryRouter>);
    expect(chromeText(unrecorded)).toContain("No lens is recorded for this letter");
    expect(chromeText(unrecorded)).toContain("Charlie Munger");
    expect(chromeText(unrecorded)).not.toMatch(CJK);
    const current = renderToStaticMarkup(<MemoryRouter><ActiveLibraryProvider id="demo"><LensMenu lenses={[lens, other]} currentName="Charlie Munger" onPick={() => undefined} /></ActiveLibraryProvider></MemoryRouter>);
    expect(chromeText(current)).toContain("Current lens: Charlie Munger");
    expect(chromeText(current)).toContain("(current)");
    expect(chromeText(current)).not.toMatch(CJK);
  });

  it("translates digest tags and search excerpts from demo payloads", () => {
    const tags = renderToStaticMarkup(<ActiveLibraryProvider id="demo"><TagSummary tags={["wiki/个人主线", "主线/从证明自己到建设选择权", "来源/wiki", "类型/wiki", "循环/立志中断后又重新开始", "系统/家庭系统", "思维模型/把评价当信息，不当判决"]} /></ActiveLibraryProvider>);
    expect(chromeText(tags)).not.toContain("Personal thread");
    expect(chromeText(tags)).toContain("Thread/");
    expect(chromeText(tags)).toContain("System/Family system");
    expect(chromeText(tags)).not.toMatch(CJK);
    const stored = "sources/照片记忆/一张新城市餐桌的照片.md";
    const relativePath = `vault/demo/${stored}`;
    const page = { id: "sources/照片记忆/一张新城市餐桌的照片", title: "一张新城市餐桌的照片.md", relativePath, excerpt: demoSeedExcerpts[stored]!, isSource: true, category: "sources", tags: [], aliases: [], locations: [], sources: [], modifiedAt: "2026-03-12T00:00:00Z" } as WikiPageSummary;
    mocks.useApi.mockImplementation((url: string) => {
      if (url.startsWith("/api/search")) return { data: [page], loading: false };
      return { data: undefined, loading: false };
    });
    const html = renderToStaticMarkup(<MemoryRouter initialEntries={["/search?q=photo"]}><ActiveLibraryProvider id="demo"><SearchResults revision={0} libraryId="demo" /></ActiveLibraryProvider></MemoryRouter>);
    const text = chromeText(html).replace(/\s+/g, " ");
    expect(text).toContain("vault/demo/sources/Photo memories/A photo of a table in the new city.md");
    expect(text).toContain("A photo of a table in a new city · fictional demo");
    expect(text).toContain("This is a fully fictional demo");
    expect(text).not.toMatch(CJK);
  });

  it("renders Worth talking about cards and life-record period tags in English", () => {
    mocks.useApi.mockImplementation((url: string) => {
      if (url === "/api/views/today") return { data: { currentStages: [], stateSignals: [], focusCandidates: [], conversationPrompts: [], focusPages: [], recentPages: [] }, loading: false };
      if (url === "/api/imports") return { data: [{ id: "bills", createdAt: "2026-03-12T00:00:00Z", fileCount: 1, totalBytes: 1, files: [], journey: { provider: "alipay", title: "从车票到两只杯子 · 虚构消费旅程", reportPath: "sources/账单记忆/支付宝消费旅程 2022-03-11 至 2022-03-12.md", period: { start: "2022-03-11", end: "2022-03-12" }, transactionCount: 5, activeDays: 2, netExpense: 234, refundCount: 0, agentPrompt: "", clusters: [{ id: "journey-t001", kind: "journey", title: "从南京到杭州的一张车票", summary: "两笔交通记录", question: "这次移动对你意味着什么？", startDate: "2022-03-11", endDate: "2022-03-12", entryCount: 2, categories: ["出行"], evidence: [], transactions: [] }] } }], loading: false };
      return { data: undefined, loading: false };
    });
    const cards = renderToStaticMarkup(<MemoryRouter><ActiveLibraryProvider id="demo"><BookTalks revision={0} libraryId="demo" /></ActiveLibraryProvider></MemoryRouter>);
    const cardText = chromeText(cards);
    expect(cardText).toContain("Recent bills and 2 others");
    expect(cardText).toContain("What did this move mean to you?");
    expect(cardText).not.toMatch(CJK);
    const tags = renderToStaticMarkup(<ActiveLibraryProvider id="demo"><SourceProperties properties={{ period: "约 2007—2010 年，回顾性记录", tags: ["demo"] }} /><SourceProperties properties={{ period: "约 2010—2013 年，回顾性记录" }} /></ActiveLibraryProvider>);
    const tagText = chromeText(tags);
    expect(tagText).toContain("About 2007–2010, written in retrospect");
    expect(tagText).toContain("About 2010–2013, written in retrospect");
    expect(tagText).not.toMatch(CJK);
  });

  it("renders the life-record related panel and the runtime warning in English", () => {
    const relativePath = "wiki/07 人物与城市/生活过的城市/杭州.md";
    const related = { id: relativePath.replace(/\.md$/, ""), title: "杭州：职业机会与日常生活", relativePath, excerpt: demoSeedExcerpts[relativePath]!, category: "entities", tags: ["实体/杭州"], aliases: [], locations: [], sources: [], modifiedAt: "2026-03-12T00:00:00Z", isSource: false } as WikiPageSummary;
    const source = { id: "photo", title: "照片", relativePath: "sources/照片记忆/一张新城市餐桌的照片.md", excerpt: "", category: "sources", tags: [], aliases: [], locations: [], sources: [], modifiedAt: "2026-03-12T00:00:00Z", isSource: true, markdown: "", renderedMarkdown: "", properties: {}, sections: [], outgoingLinks: [], incomingLinks: [], relatedPages: [related] } satisfies WikiPage;
    const html = renderToStaticMarkup(<MemoryRouter><ActiveLibraryProvider id="demo"><SourceKnowledgeConnections page={source} /></ActiveLibraryProvider></MemoryRouter>);
    const text = chromeText(html);
    expect(text).toContain("Hangzhou: career chances and everyday life");
    expect(text).toContain("Hangzhou first meant a new platform");
    expect(text).not.toMatch(CJK);
    const settings = renderToStaticMarkup(<AiConfiguration id="models" agent={{ draft: { runtimeId: "codex", codex: { model: "gpt", effort: "low" }, thirdParty: {} }, loading: false, codexRuntime: { available: false, reason: "运行时未启用", models: [] }, codexModels: [{ id: "gpt", displayName: "GPT" }], codexEfforts: ["low"], selectRuntime: () => undefined, selectCodexModel: () => undefined, setCodexEffort: () => undefined } as never} />);
    expect(chromeText(settings)).toContain("Codex isn’t available on this Mac");
    expect(chromeText(settings)).not.toMatch(CJK);
  });

  const seedCard = (relativePath: string, sections: Array<{ heading: string; body: string }>) => ({ id: relativePath.replace(/\.md$/, ""), title: relativePath.split("/").pop()!.replace(/\.md$/, ""), excerpt: demoSeedExcerpts[relativePath]!, sections } as StructuredCard);
  const seedLine = () => seedCard("wiki/01 个人主线/从热血自责到可持续的行动.md", [{ heading: "核心判断", body: "早年的行动常由评价、热血和自责点燃。" }]);
  const seedCycle = () => seedCard("wiki/04 反复循环/立志中断后又重新开始.md", [{ heading: "循环", body: "对自己提出很高要求 → 热情启动。" }, { heading: "有效部分与代价", body: "愿意反思。" }, { heading: "中断点", body: "把目标缩小。" }]);
  const seedSystems = () => [seedCard("wiki/06 现实系统/家庭系统.md", [{ heading: "当前定义", body: "家庭包括阿宁。" }]), seedCard("wiki/06 现实系统/注意力系统.md", [{ heading: "当前定义", body: "注意力在工作交付之间分配。" }])];
  const seedModel = () => seedCard("wiki/09 思维模型/把评价当信息，不当判决.md", [{ heading: "模型定义", body: "当评价被用来判断“我这个人行不行”。" }]);

  const insightAt = (url: string) => chromeText(renderToStaticMarkup(<MemoryRouter initialEntries={[url]}><ActiveLibraryProvider id="demo"><BookInsight revision={0} /></ActiveLibraryProvider></MemoryRouter>)).replace(/\s+/g, " ");
  const cardAt = (it: string, id: string, libraryId = "demo") => chromeText(renderToStaticMarkup(<MemoryRouter initialEntries={[`/insights?${new URLSearchParams({ it, item: id })}`]}><ActiveLibraryProvider id={libraryId}><BookInsight revision={0} /></ActiveLibraryProvider></MemoryRouter>)).replace(/\s+/g, " ");

  it("shows the demo library's seed text in English on the Understanding index and on a loop's page", () => {
    mocks.useApi.mockImplementation((url: string) => {
      if (url === "/api/vault") return { data: vault, loading: false };
      if (url === "/api/views/cards/personal-lines") return { data: [seedLine()], loading: false };
      if (url === "/api/views/cards/cycles") return { data: [seedCycle()], loading: false };
      if (url === "/api/views/cards/systems") return { data: seedSystems(), loading: false };
      if (url === "/api/views/cards/mental-models") return { data: [seedModel()], loading: false };
      if (url === "/api/views/life-map") return { data: { stages: [] }, loading: false };
      if (url === "/api/pages?sources=false") return { data: [], loading: false };
      return { data: undefined, loading: false };
    });
    const index = insightAt("/insights");
    expect(index).toContain("Early action was often lit by evaluation, heat, and self-blame");
    expect(index).toContain("Set a high bar for yourself → start with heat");
    expect(index).toContain("Family includes everyday care with Aning and their daughter");
    expect(index).toContain("When evaluation is used to decide \"am I good enough as a person,\"");
    expect(index).not.toMatch(CJK);
    const loop = cardAt("loop", seedCycle().id);
    expect(loop).toContain("Set a high bar for yourself → start with heat → everyday execution breaks");
    expect(loop).toContain("Willingness to reflect and restart is real strength");
    expect(loop).toContain("Shrink the goal to one action that fits an ordinary day.");
    expect(loop).not.toMatch(CJK);
  });

  it("keeps a person's own text as written in every library but the demo one", () => {
    const own = (id: string, sections: Array<{ heading: string; body: string }>) => ({ id, title: id, excerpt: "开头的摘要。", sections, updatedAt: "2026-03-12" }) as StructuredCard;
    mocks.useApi.mockImplementation((url: string) => {
      if (url === "/api/vault") return { data: vault, loading: false };
      if (url === "/api/views/cards/personal-lines") return { data: [own("wiki/01 个人主线/我自己的主线", [{ heading: "核心判断", body: "我自己的一条主线。" }])], loading: false };
      if (url === "/api/views/cards/cycles") return { data: [own("wiki/04 反复循环/我自己的循环", [{ heading: "循环", body: "被评价 → 急着证明。" }])], loading: false };
      if (url === "/api/views/cards/systems") return { data: [own("wiki/06 现实系统/我自己的系统", [{ heading: "当前定义", body: "我自己的系统。" }])], loading: false };
      if (url === "/api/views/cards/mental-models") return { data: [own("wiki/09 思维模型/我自己的模型", [{ heading: "模型定义", body: "我自己的模型。" }])], loading: false };
      if (url === "/api/views/life-map") return { data: { stages: [] }, loading: false };
      if (url === "/api/pages?sources=false") return { data: [], loading: false };
      return { data: undefined, loading: false };
    });
    for (const libraryId of ["demo", "personal"]) {
      expect(cardAt("line", "wiki/01 个人主线/我自己的主线", libraryId)).toContain("我自己的一条主线。");
      expect(cardAt("loop", "wiki/04 反复循环/我自己的循环", libraryId)).toContain("被评价 → 急着证明");
      expect(cardAt("sys", "wiki/06 现实系统/我自己的系统", libraryId)).toContain("我自己的系统。");
      expect(cardAt("model", "wiki/09 思维模型/我自己的模型", libraryId)).toContain("我自己的模型。");
      expect(cardAt("line", "wiki/01 个人主线/我自己的主线", libraryId)).toContain("Personal thread");
    }
  });

  it("renders the insight page and relationship rows in English", () => {
    const lineId = "wiki/01 个人主线/从证明自己到建设选择权";
    const line = { id: lineId, title: "从证明自己到建设选择权", excerpt: demoSeedExcerpts[`${lineId}.md`]!, sections: [{ heading: "早年", body: "想摆脱被评价。" }] } as StructuredCard;
    const modelId = "wiki/09 思维模型/把评价当信息，不当判决";
    const model = { id: modelId, title: "把评价当信息，不当判决", excerpt: demoSeedExcerpts[`${modelId}.md`]!, sections: [{ heading: "模型定义", body: "当评价被用来判断整个人。" }, { heading: "它解释什么", body: "绩效前夜的焦虑。" }] } as StructuredCard;
    const personPath = "wiki/07 人物与城市/人物/认识的人/家人/阿宁.md";
    const roleId = "wiki/05 人物关系图谱/反面样本";
    const role = { id: roleId, title: "反面样本", excerpt: demoSeedExcerpts[`${roleId}.md`]!, sections: [{ heading: "人物", body: "邵工" }] } as StructuredCard;
    const summary = { tags: [], aliases: [], locations: [], sources: [], modifiedAt: "2026-03-12T00:00:00Z", isSource: false };
    const person = { ...summary, id: personPath.replace(/\.md$/, ""), title: "阿宁", relativePath: personPath, excerpt: demoSeedExcerpts[personPath]!, category: "entities", mentionCount: 2, relatedStages: [], relatedRoles: [{ ...summary, id: roleId, title: "反面样本", relativePath: `${roleId}.md`, excerpt: role.excerpt, category: "relationship-roles" }], relatedSystems: [] } as PersonInsight;
    const relationships = { roles: [role], groups: [{ name: "家人", people: [person] }], totalPeople: 1 } as RelationshipsView;
    mocks.useApi.mockImplementation((url: string) => {
      if (url === "/api/views/cards/personal-lines") return { data: [line], loading: false };
      if (url === "/api/views/cards/cycles") return { data: [], loading: false };
      if (url === "/api/views/cards/systems") return { data: [], loading: false };
      if (url === "/api/views/cards/mental-models") return { data: [model], loading: false };
      if (url === "/api/views/mental-models") return { data: undefined, loading: false };
      if (url === "/api/views/life-map") return { data: { stages: [] }, loading: false };
      if (url === "/api/pages?sources=false") return { data: [], loading: false };
      if (url === "/api/views/relationships") return { data: relationships, loading: false };
      if (url.startsWith("/api/pages/")) return { data: documentPage, loading: false };
      return { data: undefined, loading: false };
    });
    const insight = cardAt("model", model.id);
    expect(insight).toContain("Treat evaluation as information, not a verdict");
    expect(insight).toContain("Model definition");
    expect(insight).toContain("What it explains");
    expect(insight).not.toMatch(CJK);
    const people = chromeText(renderToStaticMarkup(<MemoryRouter><ActiveLibraryProvider id="demo"><BookPeople revision={0} /></ActiveLibraryProvider></MemoryRouter>)).replace(/\s+/g, " ");
    expect(people).toContain("Aning");
    expect(people).toContain("Counterexamples");
    expect(people).toContain("Long term partner");
    expect(people).not.toMatch(CJK);
  });
});
