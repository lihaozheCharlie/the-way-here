import { describe, expect, test } from "vitest";
import { shownTags } from "./BookInsight";

describe("tags shown on an insight", () => {
  const tags = ["主线/从热血自责到可持续的行动", "来源/wiki", "类型/wiki", "wiki/主线", "评价", "循环/立志中断后又重新开始"];

  test("drops classification markers and keeps topic tags", () => {
    expect(shownTags(tags)).toEqual(["主线/从热血自责到可持续的行动", "评价", "循环/立志中断后又重新开始"]);
  });

  test("drops a tag that only names the page's own category and title", () => {
    expect(shownTags(tags, "从热血自责到可持续的行动")).toEqual(["评价", "循环/立志中断后又重新开始"]);
  });
});
