import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LifeMapView, LifeStageView, WikiPageSummary } from "@the-way-here/shared";
import { Timeline } from "./Timeline";

const mocks = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock("../../shared/use-api", () => ({ useApi: mocks.useApi }));
vi.mock("../desktop/InspectorContext", () => ({ PageAgentContext: () => null }));

const page = (id: string, title: string, category: WikiPageSummary["category"] = "events", start?: string): WikiPageSummary => ({
  id, title, relativePath: `wiki/${id}.md`, excerpt: `关于${title}的描述`, category,
  aliases: [], tags: [], locations: [], sources: [], modifiedAt: "2026-12-20", isSource: false, start,
});

const stage = (id: string, title: string, range: string, order: number, lane = 0, current = false): LifeStageView => ({
  page: page(id, title, "life-stages"), range, focus: `${title}的核心关注`, lane, order, current,
  relatedEvents: [page(`${id}-e1`, `01 ${title}转折`, "events", `${2020 + order}-05-01`), page(`${id}-e2`, `02 ${title}选择`, "events")],
  relatedPeople: [page(`${id}-p`, "示例人物", "entities")],
  relatedPlaces: [page(`${id}-pl`, "杭州：生活过的地方", "entities")],
  relatedSystems: [page(`${id}-s`, "运动系统", "systems")],
  relatedLetters: lane > 0 ? [page(`${id}-l`, "春日回信", "letters", "2026-04-01")] : [],
});

const mapWith = (stages: LifeStageView[]): LifeMapView => ({ stages, events: stages.flatMap((s) => s.relatedEvents) });

const renderTimeline = (data: LifeMapView, entry = "/timeline") => {
  mocks.useApi.mockImplementation((url: string) => url === "/api/views/life-map" ? { data, loading: false } : { data: undefined, loading: false });
  return renderToStaticMarkup(<MemoryRouter initialEntries={[entry]}><Timeline revision={0} /></MemoryRouter>);
};

describe("Timeline horizontal track and stage detail", () => {
  beforeEach(() => mocks.useApi.mockReset());

  it("renders main and parallel lanes, selects the current main stage and shows its detail in the same screen", () => {
    const html = renderTimeline(mapWith([
      stage("work", "工作阶段：工程训练", "2017-2022", 0, 0, false),
      stage("now", "现在阶段：独立创造", "2022 至今", 1, 0, true),
      stage("family", "家庭阶段：共同体", "2019 至今", 2, 1, true),
    ]));
    expect(html).toContain('class="lm-track"');
    expect(html).toContain("人生主线");
    expect(html).toContain("并行人生线");
    expect(html).toContain("转折事件数");
    expect(html.match(/class="lm-node[^"]*"/g)).toHaveLength(3);
    expect(html).toContain("is-par");
    expect(html).toContain("当前阶段");
    expect(html).toContain("现在阶段：独立创造");
    expect(html).toContain("3 / 3");
    expect(html).toContain("关键事件");
    expect(html).toContain("示例人物");
    expect(html).toContain(">杭州<"); // 地点胶囊取冒号前的城市名
    expect(html).toContain("补充一段经历");
    expect(html).toContain('aria-label="现在阶段：独立创造，2022 至今，2 个关键事件"');
    expect(html).not.toContain("lm-detail-inner is-swapping"); // 初次进入不播切换动画
  });

  it("honors ?stage= deep links and falls back to the parallel-only current when no main stage is current", () => {
    const html = renderTimeline(mapWith([
      stage("a", "早年阶段", "2000-2005", 0),
      stage("b", "家庭阶段", "2020 至今", 1, 1, true),
    ]), "/timeline?stage=a");
    expect(html).toContain("早年阶段的核心关注");
    expect(html).toContain("1 / 2");
    expect(html).not.toContain("lm-tag is-turn"); // 选中非 current 的早年段时不挂当前标签

    const fallback = renderTimeline(mapWith([
      stage("a", "早年阶段", "2000-2005", 0),
      stage("b", "家庭阶段", "2020 至今", 1, 1, true),
    ]));
    expect(fallback).toContain("家庭阶段的核心关注");
    expect(fallback).toContain("春日回信");
  });

  it("uses one main lane when no parallel stages exist and renders honest empty states", () => {
    const bare = stage("only", "唯一阶段", "待补充", 0);
    bare.relatedEvents = []; bare.relatedPeople = []; bare.relatedPlaces = []; bare.relatedSystems = [];
    const html = renderTimeline(mapWith([bare]));
    expect(html).not.toContain('class="lm-lg-par"');
    expect(html).toContain("待补充");
    expect(html).toContain("这个阶段还没有关联的关键事件。");
    expect(html).toContain("这一段还没有牵出别的东西。");
    expect(html).not.toContain("日期待补"); // 无关联事件时不渲染假日期

    mocks.useApi.mockImplementation(() => ({ data: { stages: [], events: [] }, loading: false }));
    const empty = renderToStaticMarkup(<MemoryRouter><Timeline revision={0} /></MemoryRouter>);
    expect(empty).toContain("还没有人生阶段。写下一段经历之后，这里会长出第一段。");
  });
});
