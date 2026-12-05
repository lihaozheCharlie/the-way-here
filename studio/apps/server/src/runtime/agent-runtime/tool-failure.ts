/**
 * Why a tool call failed, short enough for the run detail. Reads both result
 * shapes the runtimes produce: Pi's `{ content: [{ text }] }` and the dynamic
 * tool `{ success, contentItems: [{ text }] }` answered to Codex.
 */
export function toolFailureText(result: unknown): string | undefined {
  const source = result as { content?: unknown; contentItems?: unknown } | null | undefined;
  const parts = Array.isArray(source?.content)
    ? source.content
    : Array.isArray(source?.contentItems) ? source.contentItems : [];
  const text = parts.map(part => (part as { text?: unknown }).text).filter((part): part is string => typeof part === "string").join("\n");
  return text.replace(/\s+/g, " ").trim().slice(0, 600) || undefined;
}
