import { expect, test } from "vitest";
import { updateNotice } from "./BookAppUpdates";

const t = (key: string) => key;
const base = { version: "0.1.14", progress: 0 };

test("says nothing while there is nothing to do", () => {
  expect(updateNotice(undefined, false, t)).toBe("");
  expect(updateNotice({ ...base, status: "current" }, false, t)).toBe("");
  expect(updateNotice({ ...base, status: "disabled" }, false, t)).toBe("");
});

test("names the action when an update is waiting", () => {
  expect(updateNotice({ ...base, status: "available" }, false, t)).toBe("下载更新 下载完成后将自动重启并安装更新。");
  expect(updateNotice({ ...base, status: "ready" }, false, t)).toBe("已下载，等待空闲安装");
});

test("asks for a retry after a failed download or install", () => {
  expect(updateNotice({ ...base, status: "download-error" }, false, t)).toBe("更新失败，请点击重试。");
  expect(updateNotice({ ...base, status: "downloading", progress: 40 }, true, t)).toBe("更新失败，请点击重试。");
});
