import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { WikiIndex } from "@the-way-here/wiki-core";
import { buildKnowledgeOverview, overviewShortLabel } from "./index.js";

test("short labels keep a readable core for the road", () => {
  expect(overviewShortLabel("从证明自己到建设选择权")).toBe("建设选择权");
  expect(overviewShortLabel("评价触发后急于证明自己")).toBe("急于证明自己");
  expect(overviewShortLabel("组织里的位置感与选择权")).toBe("位置感与选择权");
  expect(overviewShortLabel("被评价触发-想证明自己-忽略真实目标")).toBe("被评价触发");
  expect(overviewShortLabel("晋升3-1")).toBe("晋升3-1");
  expect(overviewShortLabel("演示场景：搬到杭州后的周末")).toBe("搬到杭州后的周末");
});

test("builds a generic road from stages, understanding pages and open questions", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "twh-overview-"));
  const stageOne = "wiki/02 人生阶段/阶段一";
  const stageTwo = "wiki/02 人生阶段/阶段二";
  const line = "wiki/01 个人主线/从旧到新";
  const cycle = "wiki/04 反复循环/循环一";
  const event = "wiki/03 关键事件与决策/01 开始改变";
  const system = "wiki/06 现实系统/工作系统";
  const role = "wiki/05 人物关系图谱/支持者";
  const model = "wiki/09 思维模型/把评价当信息";
  const prompt = "wiki/11 状态追踪/值得聊聊";
  const sourceOne = "sources/2021-01-02 记录一";
  const sourceTwo = "sources/2024-05-06 记录二";
  const files: Record<string, string> = {
    "wiki/02 人生阶段/人生阶段总览": `# 人生阶段总览\n\n## 阶段地图\n\n| 阶段 | 时间范围 | 核心问题 | 代表入口 |\n|---|---|---|---|\n| [[${stageOne}]] | 2020-2022 | 开始改变 | [[${event}]] |\n| [[${stageTwo}]] | 2022 至今 | 继续建设 | [[${event}]] |`,
    [stageOne]: `---\nStart: 2020-01-01\nend: 2022-01-01\n---\n# 阶段一\n\n从离开旧环境开始。\n\n[[${line}]] [[${cycle}]] [[${system}]]`,
    [stageTwo]: `---\nStart: 2022-01-01\nend: 2026-12-01\n---\n# 阶段二\n\n继续把选择权建起来。\n\n[[${line}]] [[${system}]]`,
    [line]: `---\nStart: 2020-01-01\nend: 2026-12-01\nsource:\n  - "${sourceOne}"\n  - "${sourceTwo}"\n---\n# 从证明自己到建设选择权\n\n## 核心判断\n\n评价是一条信息，不是判决。开始把注意力放回能选择的生活。\n\n## 关联\n\n[[${stageOne}]] [[${stageTwo}]] [[${cycle}]]`,
    [cycle]: `---\nStart: 2020-01-01\nend: 2026-12-01\n---\n# 评价触发后急于证明自己\n\n## 循环定义\n\n被评价击中后急着证明自己，注意力离开真正想做的事。\n\n[[${stageOne}]] [[${stageTwo}]] [[${sourceOne}]]`,
    [event]: `---\nStart: 2021-03-01\nend: 2021-03-01\nimportance: 5\nsource:\n  - "${sourceOne}"\n---\n# 01 开始改变\n\n## 一句话定义\n\n第一次决定离开旧环境，重新选择想要的生活。`,
    [system]: `---\nStart: 2022-02-01\nend: 2026-11-01\n---\n# 工作系统\n\n## 当前定义\n\n工作、睡眠和家庭时间互相牵制，需要一起安排。`,
    [role]: `---\nStart: 2020-01-01\nend: 2026-11-01\n---\n# 支持者\n\n## 定义\n\n在关键阶段给过具体帮助的人。`,
    [model]: `---\nStart: 2025-01-01\nend: 2026-11-01\n---\n# 把评价当信息，不当判决\n\n## 模型定义\n\n把评价拆回事实、可改进动作和未知部分。`,
    [prompt]: `---\nStart: 2026-01-01\nend: 2026-12-01\n---\n# 值得聊聊\n\n## 接下来往哪走\n\n- 问题：下一份工作最看重什么？\n- 当前理解：工资、作品和家庭时间都重要。\n- 为什么现在：最近刚换了团队。\n- 仍然未知：哪一项最不能让步。\n- 相关知识：[[${system}]]\n- 状态：active\n- 权重：5`,
    [sourceOne]: "# 2021-01-02 记录一\n\n开始考虑改变。",
    [sourceTwo]: "# 2024-05-06 记录二\n\n生活稳定下来。",
  };
  try {
    for (const [id, markdown] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, `${id}.md`)), { recursive: true });
      await writeFile(path.join(root, `${id}.md`), markdown);
    }
    const index = new WikiIndex(root);
    await index.rebuild();
    const overview = buildKnowledgeOverview(index, new Date("2026-12-28"));
    expect(overview.stages.map((stage) => stage.short)).toEqual(["阶段一", "阶段二"]);
    expect(overview.stages[1]).toMatchObject({ range: "2022 至今", current: true });
    expect(overview.meta.sourceCount).toBe(2);
    const byTitle = new Map(overview.items.map((item) => [item.title, item]));
    const lineItem = byTitle.get("从证明自己到建设选择权")!;
    expect(lineItem).toMatchObject({ kind: "line", dimension: "line", short: "建设选择权", stageId: stageOne });
    expect(lineItem.stageIds).toEqual([stageOne, stageTwo]);
    expect(lineItem.evidenceCount).toBe(2);
    expect(lineItem.weight).toBeGreaterThan(55);
    expect(lineItem.weightParts.span).toBe(5);
    expect(lineItem.evidence[0]).toMatchObject({ isSource: true });
    const cycleItem = byTitle.get("评价触发后急于证明自己")!;
    expect(cycleItem).toMatchObject({ kind: "cycle", dimension: "cycle", short: "急于证明自己" });
    expect(cycleItem.stageIds).toEqual([stageOne, stageTwo]);
    const eventItem = byTitle.get("开始改变")!;
    expect(eventItem).toMatchObject({ kind: "event", dimension: "line", stageId: stageOne });
    expect(eventItem.weightParts.importance).toBe(8);
    expect(byTitle.get("工作系统")?.dimension).toBe("system");
    expect(byTitle.get("支持者")?.dimension).toBe("people");
    expect(byTitle.get("把评价当信息，不当判决")?.dimension).toBe("model");
    const ask = overview.items.find((item) => item.kind === "ask")!;
    expect(ask).toMatchObject({ title: "接下来往哪走", pageId: system, stageId: stageTwo });
    expect(ask.ask?.question).toBe("下一份工作最看重什么？");
    expect(ask.relatedIds).toContain(byTitle.get("工作系统")!.id);
    // 返回值只带结构化摘要，不带整页正文。
    const json = JSON.stringify(overview);
    expect(json).not.toContain('"markdown"');
    expect(json).not.toContain('"properties"');
    expect(Buffer.byteLength(json)).toBeLessThan(60_000);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("keeps a road even when the library has no stages or items", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "twh-overview-empty-"));
  try {
    await mkdir(path.join(root, "wiki"), { recursive: true });
    const index = new WikiIndex(root);
    await index.rebuild();
    const overview = buildKnowledgeOverview(index, new Date("2026-12-28"));
    expect(overview.stages).toHaveLength(1);
    expect(overview.stages[0]!.short).toBe("一路走来");
    expect(overview.items).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
