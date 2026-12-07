/** Re-read server state after missed events; SSE does not replay past updates.
 * Triggers inside one 300 ms window share a single refresh at the end of that window, so a steady stream cannot postpone refreshes. */
export function subscribeLiveRevision(refresh: () => void): () => void {
  const events = new EventSource("/api/events");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => { timer ??= setTimeout(() => { timer = undefined; refresh(); }, 300); };
  for (const event of ["open", "index", "run", "approval", "file", "import", "agent-settings", "prediction", "dream", "library"]) {
    events.addEventListener(event, schedule);
  }
  const onVisible = () => { if (document.visibilityState === "visible") schedule(); };
  window.addEventListener("focus", schedule);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    clearTimeout(timer);
    events.close();
    window.removeEventListener("focus", schedule);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
