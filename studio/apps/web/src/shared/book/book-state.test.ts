import { afterEach, expect, test, vi } from "vitest";
import { bookStartsClosed, bookStateWriter, readBookState, rememberBookState } from "./book-state";

const key = "the-way-here.book-state";
afterEach(() => vi.unstubAllGlobals());

test("starts closed only on the cover of a first visit", () => {
  expect(bookStartsClosed("/", "")).toBe(true);
  expect(bookStartsClosed("/letters", "")).toBe(false);
});

test("returns to the state the reader last left it in, on any page", () => {
  expect(bookStartsClosed("/letters", "closed")).toBe(true);
  expect(bookStartsClosed("/", "open")).toBe(false);
});

test("remembers the last state for the session and ignores anything else", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (name: string) => store.get(name) ?? null, setItem: (name: string, value: string) => { store.set(name, value); } });
  expect(readBookState()).toBe("");
  rememberBookState("closed");
  expect(readBookState()).toBe("closed");
  rememberBookState("open");
  expect(readBookState()).toBe("open");
  store.set(key, "1");
  expect(readBookState()).toBe("");
});

test("keeps working when the browser blocks session storage", () => {
  vi.stubGlobal("sessionStorage", { getItem() { throw new Error("blocked"); } });
  expect(readBookState()).toBe("");
  expect(() => rememberBookState("open")).not.toThrow();
});

test("remembers only the opening and closing the reader did, not the state the page started in", () => {
  const fromCover = bookStateWriter(true);
  expect(fromCover(true)).toBeUndefined();
  expect(fromCover(false)).toBe("open");
  expect(fromCover(false)).toBeUndefined();
  expect(fromCover(true)).toBe("closed");
  const fromPage = bookStateWriter(false);
  expect(fromPage(false)).toBeUndefined();
  expect(fromPage(true)).toBe("closed");
});
