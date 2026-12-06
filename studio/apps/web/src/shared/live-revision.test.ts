import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { subscribeLiveRevision } from "./live-revision";

let stream: EventTarget & { close: ReturnType<typeof vi.fn> };
let window: EventTarget;
let document: EventTarget & { visibilityState: string };
let refresh: ReturnType<typeof vi.fn>;
let dispose: () => void;
const fire = (target: EventTarget, type: string) => target.dispatchEvent(new Event(type));

beforeEach(() => {
  vi.useFakeTimers();
  stream = Object.assign(new EventTarget(), { close: vi.fn() });
  vi.stubGlobal("EventSource", vi.fn(function () { return stream; }));
  window = new EventTarget();
  document = Object.assign(new EventTarget(), { visibilityState: "hidden" });
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  refresh = vi.fn();
  dispose = subscribeLiveRevision(refresh);
});
afterEach(() => {
  dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("refreshes once at the end of the window for a burst of triggers inside it", () => {
  fire(stream, "run");
  fire(stream, "file");
  fire(window, "focus");
  fire(document, "visibilitychange");
  vi.advanceTimersByTime(299);
  expect(refresh).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(refresh).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(1000);
  expect(refresh).toHaveBeenCalledOnce();
});

it("refreshes once per trigger when the gaps are longer than the window", () => {
  fire(stream, "open");
  expect(refresh).not.toHaveBeenCalled();
  vi.advanceTimersByTime(300);
  expect(refresh).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(300);
  fire(stream, "import");
  vi.advanceTimersByTime(300);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("refreshes on reconnect and on returning to a visible page, not while hidden", () => {
  fire(stream, "open");
  fire(document, "visibilitychange");
  vi.advanceTimersByTime(300);
  expect(refresh).toHaveBeenCalledOnce();
  document.visibilityState = "visible";
  fire(document, "visibilitychange");
  vi.advanceTimersByTime(300);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it("keeps refreshing while events keep arriving", () => {
  for (let index = 0; index < 10; index++) {
    fire(stream, "file");
    vi.advanceTimersByTime(100);
  }
  expect(refresh.mock.calls.length).toBeGreaterThanOrEqual(3);
  expect(refresh.mock.calls.length).toBeLessThanOrEqual(4);
});

it("stops refreshing after dispose, including a refresh still waiting", () => {
  fire(stream, "import");
  dispose();
  vi.advanceTimersByTime(1000);
  fire(window, "focus");
  document.visibilityState = "visible";
  fire(document, "visibilitychange");
  vi.advanceTimersByTime(1000);
  expect(refresh).not.toHaveBeenCalled();
  expect(stream.close).toHaveBeenCalledOnce();
});
