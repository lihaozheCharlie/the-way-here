import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { expect, it } from "vitest";
import type { LifePredictionReport, LifeScenario, PredictionPathway, PredictionView } from "@the-way-here/shared";
import { FutureBook } from "./Futures";

const report = JSON.parse(readFileSync(new URL("../../../../../test/fixtures/life-prediction.json", import.meta.url), "utf8")) as LifePredictionReport;
const first = report.scenarios[0]!;
const view: PredictionView = { knowledgeBaseId: "demo", understanding: { version: 1, score: 80, threshold: 60, unlocked: true, facets: [] }, status: "ready", stale: false, report, generatedAt: "2026-12-01T00:00:00.000Z" };
// 改过的报告：只动第一条路。
const withFirst = (patch: Partial<LifeScenario>): PredictionView => { const data = structuredClone(view); Object.assign(data.report!.scenarios[0]!, patch); return data; };
const render = (url = "/predict-self", data: PredictionView = view) => renderToStaticMarkup(<MemoryRouter initialEntries={[url]}><FutureBook view={data} report={data.report!} generating={false} scanning={false} canPredict refresh={() => undefined} /></MemoryRouter>);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const sheetOf = (data: PredictionView) => render(`/predict-self?future=${encodeURIComponent(data.report!.scenarios[0]!.id)}`, data);

it("opens on the present and a catalog of the possible futures", () => {
  const html = render();
  expect(html).toContain(report.current);
  expect(html).toContain('data-book-layout="catalog"');
  expect(html).toContain('data-catalog');
  expect(html).toContain(first.overview.slice(0, 12));
  // 通向哪一条路不是一上来就摊开细节：目录上只有一行，每行是个能点的链接。
  expect(html).not.toContain(first.probabilityReason);
  expect(html).not.toContain("这次什么改变了判断");
  expect(html).toContain(`data-to="/predict-self?future=${encodeURIComponent(first.id)}"`);
  expect(html).toContain("重新预测");
  expect(html).toContain("说说你的想法");
});

it.each([["inertia", "顺从惯性"], ["willed", "遵从意愿"], ["wildcard", "随机事件"]] as const)("labels the %s pathway on its row, without the wildcard note", (pathway, label) => {
  const html = render("/predict-self", withFirst({ pathway: pathway as PredictionPathway }));
  expect(html).toContain(label);
  expect(html).not.toContain("愿你保持清醒");
});

it("puts a conditional probability on the row itself", () => {
  expect(text(render("/predict-self", withFirst({ probability: 65, probabilityBasis: "conditional", probabilityCondition: "有固定空闲时间" })))).toContain("65% · 假设成立时");
});

it("shows a future as one page: life, evidence, rhythm and the four dimensions, each action once", () => {
  const html = sheetOf(view);
  expect(html).toContain('data-book-layout="sheet"');
  for (const name of ["这条路的取舍", "为什么可能这样走", "整体节奏", "四个维度", "健康", "工作", "娱乐", "爱"]) expect(html).toContain(name);
  expect(html).toContain(first.overview);
  expect(html.split(first.actions[0]!.action)).toHaveLength(2);
  expect(html.indexOf(first.probabilityReason)).toBeLessThan(html.indexOf("查看原文"));
  expect(html).toContain('<details class="prediction-evidence-sources">');
});

it("says so when a wildcard future opens, and lists the present dimensions on their own page", () => {
  const wildcard = report.scenarios.find(scenario => scenario.pathway === "wildcard")!;
  expect(render(`/predict-self?future=${encodeURIComponent(wildcard.id)}`)).toContain("愿你保持清醒");
  // 现在的四个维度是一张表：一行一个维度。
  const now = render("/predict-self?future=now");
  expect(now).toContain('data-book-layout="sheet"');
  expect(now).toContain('<table class="fut-now-table">');
  expect(now).toContain('<th scope="row">健康</th>');
  expect(now).toContain("当前的限制与牵挂");
  expect(now).not.toContain(first.dimensions[0]!.future);
});

it("keeps an empty report and a conditional, unknown estimate honest", () => {
  const empty = structuredClone(view); empty.report!.scenarios = [];
  expect(render("/predict-self", empty)).toContain("补充近期的工作、居住或生活安排后，可以重新预测。");
  const sheet = sheetOf(withFirst({ probability: null, probabilityBasis: "conditional", probabilityCondition: "已取得合法工作资格" }));
  expect(sheet).toContain("暂不能估计"); expect(sheet).toContain("已取得合法工作资格"); expect(sheet).not.toContain("null%");
});

it("offers the refresh on a stale report and lets it be put off", () => {
  const stale = { ...view, stale: true, changeToken: "abc" };
  // 两页都有：通知落在页眉上方那一行，不挤进纸页的正文里。
  expect(render("/predict-self", stale)).toMatch(/<div class="notices">[^]*?有更新，可以重新预测了/);
  expect(render("/predict-self?future=now", stale)).toMatch(/<div class="notices">[^]*?有更新，可以重新预测了/);
  expect(render("/predict-self", { ...stale, status: "failed", error: "模型不可用" })).not.toContain("有更新，可以重新预测了");
});
