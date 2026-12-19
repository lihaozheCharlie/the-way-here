import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appearancePreferenceKey, applyAppearance } from "../../shared/appearance";
import { appearanceChoiceAt, bookReturn, bookReturnState, switchAppearance, useAppearanceChooser, type AppearanceSwitch } from "./appearance-switch";

// 这里没有 DOM 测试环境。树只渲染 null 时 React 只读这几个字段（同 appearance.test.tsx）。
const body = { tagName: "BODY", nodeType: 1 };
class Element {}
const listeners = new Map<string, Set<() => void>>();
const html = { dataset: {} as Record<string, string> };
const browser = {
  event: undefined, HTMLIFrameElement: Element, HTMLInputElement: Element, HTMLTextAreaElement: Element, setTimeout,
  document: { body, activeElement: body, documentElement: html, querySelector: () => null },
  addEventListener: (type: string, listener: () => void) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)); },
  removeEventListener: (type: string, listener: () => void) => { listeners.get(type)?.delete(listener); },
  dispatchEvent: (event: { type: string }) => { for (const listener of [...listeners.get(event.type) ?? []]) listener(); return true; },
};
const container = { nodeType: 1, tagName: "DIV", ownerDocument: { body, defaultView: browser, addEventListener: () => undefined }, addEventListener: () => undefined };
let store = new Map<string, string>();

let chooser: ReturnType<typeof useAppearanceChooser> | undefined;
function Probe({ around }: { around?: AppearanceSwitch }) {
  const value = useAppearanceChooser(around);
  useEffect(() => { chooser = value; });
  return null;
}
let root: ReturnType<typeof createRoot>;
const render = (around?: AppearanceSwitch) => act(async () => { root.render(<Probe around={around} />); });
const settle = (action: () => void) => act(async () => { action(); await new Promise((resolve) => setTimeout(resolve, 0)); });
const key = (name: string, modifiers: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean }> = {}) => {
  const event = { key: name, altKey: false, ctrlKey: false, metaKey: false, preventDefault: vi.fn(), ...modifiers };
  chooser!.move(event as unknown as React.KeyboardEvent<HTMLDivElement>);
  return event.preventDefault;
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", browser.document);
  store = new Map();
  vi.stubGlobal("localStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } });
  listeners.clear();
  delete html.dataset.appearance;
  chooser = undefined;
  applyAppearance("default");
  root = createRoot(container as unknown as HTMLElement);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.unstubAllGlobals();
});

describe("choosing a look on the Appearance tab", () => {
  it("names the looks in the order the cards are shown and cycles through them with the arrow keys", () => {
    expect(appearanceChoiceAt("ArrowRight", "default")).toBe("book");
    expect(appearanceChoiceAt("ArrowLeft", "default")).toBe("book");
    expect(appearanceChoiceAt("ArrowDown", "book")).toBe("default");
    expect(appearanceChoiceAt("Home", "book")).toBe("default");
    expect(appearanceChoiceAt("End", "default")).toBe("book");
    for (const other of ["Enter", " ", "Tab", "a"]) expect(appearanceChoiceAt(other, "default")).toBeUndefined();
  });

  it("saves the chosen look and reports it as the current one", async () => {
    await render();
    expect(chooser!.appearance).toBe("default");
    await settle(() => chooser!.choose("book"));
    expect(store.get(appearancePreferenceKey)).toBe("book");
    expect(html.dataset.appearance).toBe("book");
    expect(chooser!.appearance).toBe("book");
  });

  it("writes nothing when the chosen card is already the current look", async () => {
    await render();
    await settle(() => chooser!.choose("default"));
    expect(store.has(appearancePreferenceKey)).toBe(false);
  });

  it("lets the arrow keys pick the other card and leaves modified keys alone", async () => {
    await render();
    await settle(() => expect(key("ArrowRight")).toHaveBeenCalledTimes(1));
    expect(chooser!.appearance).toBe("book");
    await settle(() => expect(key("ArrowRight", { metaKey: true })).not.toHaveBeenCalled());
    await settle(() => expect(key("ArrowLeft", { altKey: true })).not.toHaveBeenCalled());
    await settle(() => expect(key("Enter")).not.toHaveBeenCalled());
    expect(chooser!.appearance).toBe("book");
    expect(store.get(appearancePreferenceKey)).toBe("book");
  });

  it("lets the window arrange itself before the look is saved, and act right after", async () => {
    const order: string[] = [];
    const around: AppearanceSwitch = {
      before: () => order.push(`before:${store.has(appearancePreferenceKey)}`),
      after: () => order.push(`after:${store.get(appearancePreferenceKey)}`),
    };
    switchAppearance("book", around);
    expect(order).toEqual(["before:false", "after:book"]);
    // 经由卡片选也是同一个顺序。
    order.length = 0; store.clear();
    await render(around);
    await settle(() => chooser!.choose("book"));
    expect(order).toEqual(["before:false", "after:book"]);
  });
});

describe("the note that says where the notebook should come back to", () => {
  it("is left for a content page and read back from the history entry", () => {
    const state = bookReturnState("/sources?folder=2013");
    expect(state).toEqual({ bookReturn: { to: "/sources?folder=2013" } });
    expect(bookReturn(state)).toEqual({ to: "/sources?folder=2013" });
    expect(bookReturn({ bookReturn: { to: "/page/sources/a" }, other: 1 })).toEqual({ to: "/page/sources/a" });
  });

  it("is not left for the pages that are their own small window, and is not trusted from elsewhere", () => {
    for (const route of ["/capture", "/preferences", "/preferences?tab=ai", "/privacy", "/conversation", "/conversation/x"]) {
      expect(bookReturnState(route), route).toBeUndefined();
      expect(bookReturn({ bookReturn: { to: route } }), route).toBeUndefined();
    }
    for (const state of [null, undefined, {}, { bookReturn: {} }, { bookReturn: { to: 5 } }, { bookReturn: { to: "//elsewhere.example" } }, { bookReturn: { to: "sources" } }]) {
      expect(bookReturn(state)).toBeUndefined();
    }
  });
});
