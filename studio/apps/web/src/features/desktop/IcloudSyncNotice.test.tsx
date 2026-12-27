import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { IcloudSyncNotice } from "./IcloudSyncNotice";

const render = (sync?: Parameters<typeof IcloudSyncNotice>[0]["sync"]) => renderToStaticMarkup(<IcloudSyncNotice sync={sync} />);

describe("what the storage page says about iCloud and the shared location", () => {
  it("counts what iCloud still has to upload instead of calling the library ready", () => {
    const html = render({ available: true, total: 1245, uploaded: 1200, uploading: 1, pending: 44, notSynced: 0, unreadable: 0 });
    expect(html).toContain('role="status"');
    expect(html).toContain("iCloud 正在上传：已上传 1200 / 1245 项");
    expect(html).toContain("传完后 iPhone 上的 The Way Here 才能读到");
    expect(html).not.toContain("已全部上传");
  });

  it("says the iPhone can see the library once everything reached iCloud", () => {
    const html = render({ available: true, total: 1246, uploaded: 1245, uploading: 0, pending: 0, notSynced: 1, unreadable: 0 });
    expect(html).toContain("已全部上传到 iCloud");
    expect(html).not.toContain("正在上传");
  });

  it("warns when iCloud does not manage the folder at all, since the iPhone will never receive it", () => {
    const html = render({ available: true, total: 3, uploaded: 0, uploading: 0, pending: 0, notSynced: 3, unreadable: 0 });
    expect(html).toContain('role="alert"');
    expect(html).toContain("没有在 iCloud 云盘里同步");
  });

  it("keeps the plain statement without a reading, off macOS, for an empty folder, or for files it could not read", () => {
    for (const sync of [undefined, { available: false }, { available: true, total: 0 }, { available: true, total: 2, unreadable: 2 }]) {
      const html = render(sync as Parameters<typeof IcloudSyncNotice>[0]["sync"]);
      expect(html).toContain("知识库已在 iPhone 共享位置。");
      expect(html).not.toContain("正在上传");
    }
  });
});
