import { describe, expect, it } from "vitest";
import { rememberedFolderParent, sourceFolderOptions } from "./source-folders";

describe("source folder options", () => {
  it("lists only existing folders after loading, excluding stale selections", () => {
    expect(sourceFolderOptions([{ path: "日记" }, { path: "读书笔记" }, { path: "日记" }], "日记/2026")).toEqual([
      "读书笔记",
      "日记",
    ]);
  });
});

describe("the parent asked about a remembered folder", () => {
  const roots = [{ path: "日记" }, { path: "外部来源/connected" }];

  it("asks nothing for a top-level folder: the root listing already says whether it is there", () => {
    // 连接的根的上一级是「外部来源」，拿去问会被拒（403 请选择已打开的文件夹）。
    expect(rememberedFolderParent("日记", roots)).toBe("");
    expect(rememberedFolderParent("外部来源/connected", roots)).toBe("");
  });

  it("asks the parent only of a nested folder whose top-level folder is still listed", () => {
    expect(rememberedFolderParent("日记/2026/十月", roots)).toBe("日记/2026");
    expect(rememberedFolderParent("外部来源/connected/旅行", roots)).toBe("外部来源/connected");
  });

  it("asks nothing once the top-level folder is gone, such as a connection removed from the list", () => {
    expect(rememberedFolderParent("外部来源/removed", roots)).toBe("");
    expect(rememberedFolderParent("外部来源/removed/旅行", roots)).toBe("");
    expect(rememberedFolderParent("旧文件夹/2026", roots)).toBe("");
  });

  it("takes the folder for present until the root listing arrives, so the page does not flash onto all records", () => {
    expect(rememberedFolderParent("日记/2026", undefined)).toBe("日记");
    expect(rememberedFolderParent("外部来源/connected", undefined)).toBe("");
    expect(rememberedFolderParent("", undefined)).toBe("");
  });
});
