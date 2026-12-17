import { describe, expect, it } from "vitest";
import { bookPageAt, bookPageById, bookPages, bookParent, bookTabs, bookTurnDirection, type BookPageDef } from "./registry";

const sampleUrls = [
  "/toc", "/", "/questions", "/focus/a%20b", "/sources", "/sources/materials", "/sources/files", "/page/sources/x", "/page/sources/x?read=1", "/page/x?from=source&kind=all", "/page/wiki/a",
  "/knowledge", "/insights", "/insights?it=sys", "/insights?it=sys&item=a", "/cards/personal-lines", "/mental-models?model=a",
  "/timeline", "/timeline?stage=a", "/letters", "/letters?letter=a", "/relationships", "/relationships?person=a", "/page/wiki/a?from=people",
  "/dreams", "/dreams/points", "/dreams/describe", "/dreams/prepare", "/dreams/insights", "/dreams/run-1", "/dreams/run-1/progress", "/dreams/run-1/other",
  "/organize", "/predict-self", "/search?q=a",
];

describe("book registry", () => {
  it("numbers every page once, in the order the pages turn", () => {
    const folios = bookPages.map((page) => page.folio);
    expect(new Set(bookPages.map((page) => page.id)).size).toBe(bookPages.length);
    expect(new Set(folios).size).toBe(bookPages.length);
    expect([...folios].sort((a, b) => a - b)).toEqual(folios);
    for (let index = 1; index < bookPages.length; index += 1) {
      expect(bookTurnDirection(bookPages[index - 1]!, bookPages[index]!)).toBe("forward");
      expect(bookTurnDirection(bookPages[index]!, bookPages[index - 1]!)).toBe("backward");
    }
  });

  it("gives every tab an opening page and every sheet a catalog to go back to", () => {
    for (const tab of bookTabs) {
      const opening = bookPageAt(tab.to);
      expect(opening?.tab, tab.id).toBe(tab.id);
      // 此刻和梦境这两章打开就是一页可以写的纸；其余各章都从目录开始。
      expect(["catalog", "write"], tab.id).toContain(opening?.layout);
    }
    for (const page of bookPages) {
      if (page.tab) expect(bookTabs.some((tab) => tab.id === page.tab), page.id).toBe(true);
      // 一页纸要么回到它那一节的目录，要么像阅读页那样从各处点进来、只回总目录。
      // 梦境的入口是先写后列的一页：梦的纸页翻回它，回到的是下面那份梦的目录。
      if (page.layout === "sheet" && page.up) {
        const up = bookPageById(page.up);
        expect(up?.layout === "catalog" || (up?.id === "dream" && up.layout === "write"), `${page.id} goes back to a catalog`).toBe(true);
      }
      if (page.layout === "catalog") expect(page.to, `${page.id} has a fixed address`).toBeTruthy();
      if (page.up) expect(bookPageById(page.up), `${page.id} goes back to a page that exists`).toBeDefined();
    }
    expect(bookParent(bookPageById("letter")!)).toEqual({ label: "近况回信", to: "/letters" });
  });

  it("tells a section's catalog from one of its sheets, and no address lands on two pages", () => {
    const cases: Array<[string, string]> = [
      ["/letters", "letters"], ["/letters?letter=a", "letter"], ["/timeline", "timeline"], ["/timeline?stage=a", "stage"],
      ["/insights?it=sys", "insight"], ["/insights?it=sys&item=a", "icard"], ["/cards/personal-lines", "insight"],
      ["/relationships", "people"],
      ["/page/sources/x", "log"], ["/page/sources/x?read=1", "read"], ["/page/wiki/a", "read"], ["/page/x?from=source", "log"],
      ["/dreams/run-1", "ddetail"], ["/dreams/run-1/progress", "dprog"], ["/dreams/points", "dpoints"],
    ];
    for (const [url, id] of cases) {
      const [pathname, search = ""] = url.split("?") as [string, string?];
      expect(bookPageAt(pathname, search)?.id, url).toBe(id);
    }
    for (const url of sampleUrls) {
      const [pathname, search = ""] = url.split("?") as [string, string?];
      const hits = bookPages.filter((page: BookPageDef) => page.matches(pathname, search)).map((page) => page.id);
      expect(hits.length, `${url} matches ${hits.join(", ")}`).toBe(1);
    }
    expect(bookPageAt("/nowhere")).toBeUndefined();
  });
});
