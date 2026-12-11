import { afterEach, expect, it, vi } from "vitest";
import type { DreamPointCandidate } from "@the-way-here/shared";
import { dateRange, dreamDay, dreamPointGroups, eventData, focusHint, forkScenario } from "./dream-model";

const storage = new Map<string, string>();
const localStorageStub: Storage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => { storage.set(key, value); },
  removeItem: (key) => { storage.delete(key); },
  clear: () => storage.clear(),
  key: (index) => [...storage.keys()][index] ?? null,
  get length() { return storage.size; },
};
afterEach(() => { vi.unstubAllGlobals(); storage.clear(); });

it("reads a date range written with the English word or the Chinese one", () => {
  const expected = { earliest: "2018-06-01", latest: "2018-08-31" };
  expect(dateRange("2018-06 to 2018-08")).toEqual(expected);
  expect(dateRange("2018-06 至 2018-08")).toEqual(expected);
  expect(dateRange("2018-08 to 2018-06")).toBeUndefined();
  expect(dateRange("2018-06 to 2018-08 extra")).toBeUndefined();
});

const stage = (pageId: string, title: string, stageStart: string, stageEnd: string): DreamPointCandidate =>
  ({ source: { kind: "life-stage", pageId }, title, stageStart, stageEnd, suggestedDecisionAt: { earliest: stageEnd, latest: stageEnd } });
const decision = (pageId: string, title: string, stageId: string, stageTitle: string): DreamPointCandidate =>
  ({ source: { kind: "decision", pageId }, title, stageId, stageTitle, stageStart: "2017-07-17", stageEnd: "2022-01-19", suggestedDecisionAt: { earliest: "2018-08-15", latest: "2018-08-31" } });
const college = stage("wiki/stages/college", "大学：从参与者到承担者", "2013-09-01", "2017-06-15");
const telecom = stage("wiki/stages/telecom", "通信大厂：从硬扛到主动选择", "2017-07-17", "2022-01-19");
const leaving = decision("wiki/decisions/leaving", "离开熟悉的职业环境", "wiki/stages/telecom", "通信大厂：从硬扛到主动选择");
const review = decision("wiki/decisions/review", "绩效前夜之后，要不要走", "wiki/stages/telecom", "通信大厂：从硬扛到主动选择");
const club = decision("wiki/decisions/club", "在学生组织承担责任", "wiki/stages/college", "大学：从参与者到承担者");
const own: DreamPointCandidate = { source: { kind: "self-described", pointId: "own" }, title: "如果大学选了另一个专业" };

it("groups entry points by life stage, newest stage first, with the stage itself as the heading", () => {
  vi.stubGlobal("localStorage", localStorageStub);
  // 分岔排在阶段前面，分组不因此改变。
  const groups = dreamPointGroups([leaving, own, review, club, telecom, college]);
  expect(groups.map(group => group.title)).toEqual(["通信大厂：从硬扛到主动选择", "大学：从参与者到承担者", "其他时刻"]);
  expect(groups[0]?.stage).toBe(telecom);
  expect(groups[0]!.points.map(point => point.title)).toEqual(["离开熟悉的职业环境", "绩效前夜之后，要不要走"]);
  expect(groups[1]?.stage).toBe(college);
  expect(groups[1]!.points.map(point => point.title)).toEqual(["在学生组织承担责任"]);
  expect(groups[2]?.stage).toBeUndefined();
  expect(groups[2]?.points).toEqual([own]);
});

it("keeps a stage heading for forks whose stage page is not itself an entry point", () => {
  vi.stubGlobal("localStorage", localStorageStub);
  // 阶段页还没到（或这个阶段没有整阶段的入梦点）：分岔仍然归在它的阶段名下，只是标题不能再点开入梦。
  const groups = dreamPointGroups([leaving, review]);
  expect(groups).toHaveLength(1);
  expect(groups[0]).toMatchObject({ key: "wiki/stages/telecom", title: "通信大厂：从硬扛到主动选择" });
  expect(groups[0]?.stage).toBeUndefined();
  expect(groups[0]?.points).toEqual([leaving, review]);
});

it("names a day the way the notebook writes it, in the local calendar", () => {
  vi.stubGlobal("localStorage", localStorageStub);
  const localDay = (instant: string) => { const date = new Date(instant); return [date.getFullYear(), date.getMonth() + 1, date.getDate()]; };
  const day = dreamDay("2026-09-22T09:12:00.000Z")!;
  expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(day.split("-").map(Number)).toEqual(localDay("2026-09-22T09:12:00.000Z"));
  expect(dreamDay("2026-01-01T00:00:00.000Z")!.split("-").map(Number)).toEqual(localDay("2026-01-01T00:00:00.000Z"));
  expect(dreamDay("2026-09-22")).toBe("2026-09-22");
  expect(dreamDay(undefined)).toBeUndefined();
});

it("mentions the date once when a path node is named by its date", () => {
  expect(focusHint({ id: "actual-0", label: "2022-03-11", text: "搬进新住处。", date: "2022-03-11" })).toBe("2022-03-11");
  expect(focusHint({ id: "b1-0", label: "2022 年内", text: "继续在熟悉的团队里工作。", date: "2022-06-30" })).toBe("2022-06-30 · 2022 年内");
  expect(focusHint({ id: "actual-path", label: "真实路径", text: "没有日期的节点。" })).toBe("真实路径");
});

it("keeps the fork scenario as one sentence for the dream, separate from what the page says", () => {
  expect(forkScenario("继续在熟悉的团队里工作。")).toBe("承接上一份梦境中的假设情境：继续在熟悉的团队里工作。");
  expect(forkScenario("长".repeat(3000))).toHaveLength(2400);
});

it("reads the data a pushed event carries and treats anything unreadable as no event", () => {
  const carried = (data: string) => new MessageEvent("library", { data });
  expect(eventData<{ id: string }>(carried('{"id":"dream-1"}'))).toEqual({ id: "dream-1" });
  for (const data of ["", "{not json", "42", "null", '"text"']) expect(eventData(carried(data))).toBeUndefined();
});
