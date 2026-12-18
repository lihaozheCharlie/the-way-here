import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dreamTitle, type DreamCollection, type DreamCitation, type DreamEnvironment, type DreamFinding, type DreamPoint, type DreamPointCandidate, type DreamReport, type DreamRun, type DreamRunListItem } from "@the-way-here/shared";
import { Dreams } from "./BookDreams";
import { DescribeDream, PointTools, PrepareDream } from "./BookDreamInputs";
import { applyAppearance } from "../../shared/appearance";
import { bookEnMessages } from "../../shared/i18n/book-en-messages";

const mocks = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock("../../shared/use-api", () => ({ useApi: mocks.useApi }));

const storage = new Map<string, string>([["desktop.locale", "en"]]);
const localStorageStub: Storage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => { storage.set(key, value); },
  removeItem: (key) => { storage.delete(key); },
  clear: () => storage.clear(),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() { return storage.size; },
};

const CJK = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/;
function chromeText(html: string): string {
  const decoded = html.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&#x27;/g, "'");
  const attrs = [...decoded.matchAll(/\b(?:aria-label|title|placeholder|aria-description)="([^"]*)"/g)].map((match) => match[1] ?? "");
  return `${decoded.replace(/<[^>]+>/g, " ")}\n${attrs.join("\n")}`.replace(/\s+/g, " ").trim();
}
// dreamTitle in packages/shared frames every title in Chinese. That is content formatting, not page chrome.
const withoutTitles = (text: string, runs: Array<Pick<DreamRun, "point" | "title">>) => runs.reduce((clean, run) => clean.split(dreamTitle(run)).join(""), text);

const range = { earliest: "2015-06-01", latest: "2015-06-30" };
const point: DreamPoint = { source: { kind: "life-stage", pageId: "wiki/stages/college" }, title: "Choosing a major", decisionAt: range, actualChoice: "I stayed with engineering", aftermath: "I moved to a new city", alternatives: ["I switched to design", "I took a gap year"], horizon: "now" };
const cite: DreamCitation = { pageId: "wiki/stages/college", line: 12, quote: "I wasn’t sure about engineering.", date: "2015-05-01" };
const own: DreamCitation = { pageId: "dream-self", line: 3, quote: "I wanted something creative." };
const finding = (verdict: DreamFinding["verdict"], text: string, evidence: DreamCitation[] = [cite]): DreamFinding => ({ verdict, text, evidence });
const entry = { horizon: "1 year later", date: "2016-06-01", possibility: "I interned at a studio.", condition: "if I built a portfolio", basis: [cite], review: finding("supported", "The diary mentions the studio.") };
const report: DreamReport = {
  decision: "What if I had switched to design in 2015", summary: "Design would have meant a slower start and more debt.", verification: "reviewed",
  actualPath: finding("supported", "I stayed with engineering and moved for work."),
  actualTimeline: [{ date: "2016-06-01", finding: finding("supported", "I graduated.") }],
  unchanged: "I kept close friends from that time.", changed: "My confidence grew.",
  takeaways: ["I value stability more than I admitted.", "Teaching stayed part of my life."],
  comparison: [{ dimension: "Work", actual: "Engineering job", branches: [{ id: "design", text: "Design studio" }] }],
  backtest: [{ claim: "I would have moved abroad.", review: finding("supported", "I did move abroad.") }, { claim: "I would have quit.", review: finding("unknown", "No record either way.", []) }],
  branchLimitReason: "The material only supports two branches.",
  branches: [
    { id: "design", title: "Design", intervention: "I switched to design", status: "reviewed", gaps: ["No records about tuition."], timeline: [
      entry,
      { ...entry, horizon: "3 years later", date: "2018-06-01", possibility: "I became a junior designer.", condition: "", review: { ...finding("partial", "Partly supported.", [own]) } },
      { ...entry, horizon: "Now", possibility: "I run a small studio.", condition: "", basis: [], review: { verdict: "unknown", text: "Nothing to check.", evidence: [] } },
    ] },
    { id: "travel", title: "Travel", intervention: "I took a gap year", status: "reviewed", gaps: [], timeline: [
      { ...entry, possibility: "I taught abroad.", condition: "", review: { ...finding("contradicted", "Records show I was home."), revision: "I was home that year." } },
    ] },
  ],
};
const prior: DreamReport = { ...report, summary: "Travel would have widened my world.", comparison: [], backtest: [], branches: [
  { id: "travel", title: "Travel", intervention: "I took a gap year", status: "reviewed", gaps: [], timeline: [{ ...entry, possibility: "I taught abroad.", condition: "" }] },
] };
const run: DreamRun = { id: "run-main", knowledgeBaseId: "demo", point, runtimeId: "codex", model: "demo", status: "ready", createdAt: "2026-03-01T08:00:00.000Z", finishedAt: "2026-03-01T09:00:00.000Z", until: "2018-06-01", previousRunId: "run-previous", report };
const withoutReport = { finishedAt: undefined, until: undefined, previousRunId: undefined, report: undefined };
const details: Record<string, DreamRun> = {
  "run-main": run,
  "run-high": { ...run, id: "run-high", report: { ...report, backtest: [{ claim: "I would have moved abroad.", review: finding("supported", "I did.") }, { claim: "I would have taught.", review: finding("supported", "I did.") }] } },
  "run-previous": { ...run, id: "run-previous", previousRunId: undefined, report: prior },
  "run-active": { ...run, id: "run-active", status: "running", phase: "analyze", ...withoutReport, progress: { finished: 1, total: 3 }, environment: { before: 4, after: 6 }, updates: [{ label: "2016", text: "I imagine a design studio." }], error: "The model timed out once." },
  "run-failed": { ...run, id: "run-failed", status: "failed", ...withoutReport, error: "The model was unavailable." },
  "run-resumable": { ...run, id: "run-resumable", status: "partial", ...withoutReport, resumable: true },
};
const item = (id: string, status: DreamRunListItem["status"], extra: Partial<DreamRunListItem> = {}): DreamRunListItem => ({ id, knowledgeBaseId: "demo", point, runtimeId: "codex", model: "demo", status, createdAt: "2026-03-01T08:00:00.000Z", finishedAt: "2026-03-01T09:00:00.000Z", ...extra });
const items: DreamRunListItem[] = [
  item("run-main", "ready", { verification: "reviewed", branchCount: 2, until: "2018-06-01", previousRunId: "run-previous" }),
  item("run-high", "ready", { verification: "reviewed" }),
  item("run-active", "running", { finishedAt: undefined, progress: { finished: 1, total: 3 }, updates: [{ label: "2016", text: "I imagine a design studio." }] }),
  item("run-unreviewed", "ready", { verification: "unreviewed" }),
  item("run-partial", "partial"),
  item("run-resumable", "partial", { resumable: true }),
  item("run-thin", "insufficient"),
  item("run-failed", "failed"),
  item("run-stopped", "cancelled", { finishedAt: undefined }),
  item("run-queued", "queued", { finishedAt: undefined }),
  item("run-previous", "ready", { finishedAt: "2026-03-01T08:00:00.000Z" }),
];
const described: DreamPointCandidate = { source: { kind: "self-described", pointId: "point-own" }, title: "Quitting my first job", suggestedDecisionAt: { earliest: "2019-03-01", latest: "2019-03-31" }, notes: { actualChoice: "I stayed another year" } };
const collection: DreamCollection = { favorites: ["run-main"], pointPreferences: { "life-stage:wiki/stages/college": "saved", "decision:wiki/decisions/move": "ignored" }, insights: [
  { runId: "run-main", key: 0, text: report.takeaways![0]!, savedAt: "2026-03-02T08:00:00.000Z" },
  { runId: "run-gone", key: 1, text: "An insight whose dream was deleted.", savedAt: "2026-03-02T08:00:00.000Z", sourceDeleted: true },
] };
const candidate = (extra: Partial<DreamPointCandidate>): DreamPointCandidate => ({ source: { kind: "life-stage", pageId: "wiki/stages/college" }, title: "Choosing a major", ...extra });
const candidates: DreamPointCandidate[] = [
  candidate({ suggestedDecisionAt: range, reason: "The diary doubts engineering.", notes: { actualChoice: "I stayed", aftermath: "I moved" }, fresh: true }),
  candidate({ source: { kind: "decision", pageId: "wiki/decisions/move" }, title: "Moving cities", stageId: "wiki/stages/college" }),
  candidate({ source: { kind: "decision", pageId: "wiki/decisions/offer" }, title: "Declining an offer" }),
  { ...described, fresh: true },
  { source: { kind: "conversation", pointId: "point-chat" }, title: "Changing careers", suggestedDecisionAt: range },
];
const environment: DreamEnvironment = { before: 4, after: 6, until: "2018-06-01", suggestions: ["I moved abroad"], actualChoice: "I stayed" };
const noop = async () => environment;
const recommend = async () => ["I studied abroad"];
const workspace = { knowledgeBaseId: "demo", decisions: [], described: [described], collection };

type Served = { workspace?: object; points?: DreamPointCandidate[]; runs?: DreamRunListItem[]; details?: Record<string, DreamRun>; missing?: string; loading?: boolean; failure?: string };
function serve(data: Served) {
  const views = data.details ?? {};
  const list = (value: unknown) => ({ data: value, loading: false, refreshError: data.failure });
  mocks.useApi.mockImplementation((url: string) => {
    if (url.startsWith("/api/dreams/workspace")) return list(data.workspace);
    if (url.startsWith("/api/dreams/points")) return list({ points: data.points ?? [] });
    if (url === "/api/dreams?knowledgeBaseId=demo") return list({ runs: data.runs ?? [] });
    return { data: views[url.slice("/api/dreams/".length, url.indexOf("?"))], loading: data.loading ?? false, error: data.missing };
  });
}
// The shell mounts Dreams under /dreams/*, which is where useParams reads the view name.
const page = (path: string) => renderToStaticMarkup(<MemoryRouter initialEntries={[path]}><Routes><Route path="/dreams/*" element={<Dreams knowledgeBaseId="demo" />} /></Routes></MemoryRouter>);
const full: Served = { workspace, points: candidates, runs: items, details };

beforeEach(() => {
  storage.set("desktop.locale", "en");
  // 手记外观下跑：存下来的偏好给 useAppearance() 看，<html> 上的投影给翻译看。
  storage.set("desktop.appearance", "book");
  vi.stubGlobal("localStorage", localStorageStub);
  vi.stubGlobal("document", { documentElement: { dataset: {} }, querySelector: () => null });
  applyAppearance("book");
});
afterEach(() => { vi.unstubAllGlobals(); mocks.useApi.mockReset(); });

describe("English dreams chrome", () => {
  it("has English for every chrome key in the dreams sources", () => {
    // Keys that reach tr() through a lookup table or form state rather than as a literal argument.
    const tabled = ["等待入梦", "部分完成", "依据较少", "钉住 T，封存当时的资料", "规划不同的选择", "推演各条路径", "沿实际选择盲推，用于回测", "回到真实时间线核对并整理结果", "整理未核对的推演",
      "已印证", "部分印证", "无法验证", "被现实纠正", "中低", "中", "较高", "上一版梦境", "入梦点提供的线索", "根据入梦时的资料推荐", "你添加的", "到 T 之后 1 年", "到 T 之后 3 年", "一直到现在",
      "还没有梦", "还没有收藏的梦", "这个分类下还没有梦。", "还没有可自动发现的入梦点", "你还没有描述过入梦点", "还没有收藏的入梦点", "还没有忽略的入梦点",
      "这次推演会停止，梦境档案将从本机删除。", "梦境档案将从本机删除。", "描述了这个时刻", "给出了入梦时间", "知道你当时选了什么", "有后续的真实时间点", "已补充", "待核对",
      "请填写年份、年月、日期或有效的日期区间。", "请先确认入梦时间。", "请确认入梦时间。", "已经添加了这个假如。", "至少选一个假如，或让梦境建议。", "可以勾选想梦见的假如。", "这次没有找到可推荐的备选，可以自己添加。"];
    // 原路径上是 main 的那套做梦页面；这里查的是手记的 Book 版本和两种外观共用的那几个文件。
    const literal = ["BookDreams.tsx", "BookDreamInputs.tsx", "BookDreamDetail.tsx", "DreamPoints.tsx", "DreamProgress.tsx", "PagePeek.tsx", "dream-model.ts"].flatMap(file => [...readFileSync(new URL(file, import.meta.url), "utf8").matchAll(/\b(?:t|tr)\(\s*"((?:[^"\\\n]|\\.)*)"/g)].map(match => match[1]!));
    expect(new Set(literal).size).toBeGreaterThan(150);
    expect(literal.filter(key => !bookEnMessages[key])).toEqual([]);
    expect(tabled.filter(key => !bookEnMessages[key])).toEqual([]);
  });

  it("renders the dream list and its states in English", () => {
    serve(full);
    const list = withoutTitles(chromeText(page("/dreams")), items);
    expect(list).toContain("Where will you dream tonight?");
    expect(list).toContain("My dreams");
    expect(list).toContain(`${items.length} dreams`);
    expect(list).toContain("Entry point");
    expect(list).toContain("Saved insights (2)");
    for (const label of ["Queued", "Dreaming", "Ready", "Partly done", "Thin evidence", "Check unfinished", "Stopped", "Unchecked dream"]) expect(list).toContain(label);
    expect(list).not.toMatch(CJK);
    serve({ ...full, runs: [], points: [], workspace: { ...workspace, described: [] } });
    const empty = withoutTitles(chromeText(page("/dreams")), []);
    expect(empty).toContain("No dreams yet");
    expect(empty).toContain("What if I had taken that offer back then");
    expect(empty).not.toMatch(CJK);
    serve({ ...full, failure: "Offline" });
    const failed = page("/dreams");
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("Couldn’t refresh the library just now");
    expect(failed).not.toContain("Offline");
  });

  it("renders entry points, describing one, and preparing one in English", () => {
    serve(full);
    const statics = (element: React.ReactElement) => chromeText(renderToStaticMarkup(<MemoryRouter>{element}</MemoryRouter>));
    const points = chromeText(page("/dreams/points"));
    for (const label of ["By life stage", "Described by me · 1", "Date to be confirmed", "Rediscover", "+ Describe an entry point"]) expect(points).toContain(label);
    expect(points).not.toMatch(CJK);
    // 收藏、忽略、看原始依据跟着入梦准备页走，在它的页眉上。
    const tools = (point: DreamPointCandidate, preference?: "saved" | "ignored" | null) => statics(<PointTools point={point} preference={preference} busy={false} prefer={() => undefined} peek={() => undefined} />);
    const saved = tools(candidate({ suggestedDecisionAt: range }), "saved");
    for (const label of ["Unsave entry point", "Not a fork. Ignore"]) expect(saved).toContain(label);
    expect(tools(candidates[4]!)).toContain("View the original chat");
    expect(tools({ ...described })).toContain("Save entry point");
    expect(saved).not.toMatch(CJK);
    serve({ ...full, points: [], workspace: { ...workspace, described: [] } });
    expect(chromeText(page("/dreams/points"))).toContain("No entry points to find automatically yet");
    expect(chromeText(page("/dreams/points?tab=mine"))).toContain("You haven’t described an entry point yet");
    serve(full);
    const describe = chromeText(page("/dreams/describe"));
    expect(describe).toContain("Save and dream");
    expect(describe).not.toMatch(CJK);
    expect(chromeText(page("/dreams/prepare"))).toContain("Choose an entry point first");
    const prepare = (props: Partial<React.ComponentProps<typeof PrepareDream>>) => statics(<PrepareDream point={candidate({ suggestedDecisionAt: range })} busy={false} start={() => undefined} inspect={noop} recommend={recommend} cancel={() => undefined} {...props} />);
    const ready = prepare({ environment });
    for (const label of ["Entry point T", "I remember it differently. Edit", "Suggest what-ifs", "1 year after T", "Up to now", "Confidence cap Fairly high"]) expect(ready).toContain(label);
    expect(ready).not.toMatch(CJK);
    expect(prepare({ environment: { ...environment, actualChoice: undefined } })).toContain("Confidence cap Medium");
    const low = prepare({ environment: { ...environment, before: 1, after: 0 }, initial: { ...point.source, alternatives: ["I switched to design"], reviewFocus: "2016 · the internship" } });
    expect(low).toContain("Please check this part again: 2016 · the internship");
    expect(low).toContain("Add what you remember");
    const described_ = statics(<DescribeDream initial="" initialDate="2016" scenario="A quieter city." busy={false} save={() => undefined} />);
    expect(described_).toContain("Confidence cap Medium-low");
    expect(described_).toContain("It continues the hypothetical situation from the previous version.");
  });

  it("renders a dream in progress and a finished dream in English", () => {
    serve(full);
    const progress = withoutTitles(chromeText(page("/dreams/run-active/progress")), items);
    for (const label of ["Entering the dream", "Pin down T and freeze the material from that time", "Plan a different choice", "Explore each path", "Trace the actual choice blind, for a backtest", "4 records from before the entry point", "6 records from after the entry point to check against", "1 / 3 done", "Fragments of the dream", "Leave and do something else", "Stop dreaming"]) expect(progress).toContain(label);
    expect(progress).not.toMatch(CJK);
    expect(withoutTitles(chromeText(page("/dreams/run-failed/progress")), items)).toContain("Dream again");
    expect(withoutTitles(chromeText(page("/dreams/run-resumable/progress")), items)).toContain("Continue checking");
    const finishedProgress = withoutTitles(chromeText(page("/dreams/run-main/progress")), items);
    expect(finishedProgress).toContain("See the dream");
    expect(finishedProgress).toContain("Back to dreams");
    const detail = withoutTitles(chromeText(page("/dreams/run-main?node=design-0")), [run]);
    for (const label of ["Dream summary", "Life paths", "Reality", "Dream A · Design", "View evidence and check", "Dream again from this node", "Path comparison", "View the original premise", "Differences from the previous version", "View the check of the whole dream", "Confidence Medium", "Backtest hits 1/2", "View what the exploration was missing", "View corrected nodes", "Take back to reality", "Fork again from this dream", "Dreamed until 2018-06-01", "Ready at", "View the previous version"]) expect(detail).toContain(label);
    expect(detail).not.toMatch(CJK);
    expect(withoutTitles(chromeText(page("/dreams/run-high")), [details["run-high"]!])).toContain("Confidence Fairly high");
    const insights = chromeText(page("/dreams/insights"));
    expect(insights).toContain("The source dream was deleted");
    expect(insights).toContain("Saved insights");
    expect(insights).not.toMatch(CJK);
    serve({ ...full, missing: "No such dream" });
    const missing = chromeText(page("/dreams/nowhere"));
    expect(missing).toContain("This dream can’t be opened");
    expect(missing).not.toMatch(CJK);
    serve({ ...full, loading: true });
    expect(chromeText(page("/dreams/nowhere"))).toContain("Opening the dream…");
  });
});
