import { expect, test } from "vitest";
import { spineLabel } from "./volume";

test("a spine label keeps four Chinese characters and cuts longer names to three with an ellipsis", () => {
  expect(spineLabel("演示库")).toBe("演示库");
  expect(spineLabel("我的笔记本")).toBe("我的笔…");
});

test("a spine label gives Latin names six sideways letters", () => {
  expect(spineLabel("Notes")).toBe("Notes");
  expect(spineLabel("My The Way Here")).toBe("My Th…");
  expect(spineLabel("  Work  ")).toBe("Work");
});
