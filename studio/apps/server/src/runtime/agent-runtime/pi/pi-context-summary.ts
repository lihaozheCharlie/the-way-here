import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { contentText, getSupportedThinkingLevels, retryAssistantCall, type Api, type Model, type Models } from "@earendil-works/pi-ai";
import type { ContextSummarizer } from "./pi-context-guard.js";

const excerptCharacters = 2_000;
const summaryRetry = { enabled: true, maxRetries: 2, baseDelayMs: 2_000, maxAgentDelayMs: 10_000 };
const systemPrompt = "You are a context summarization assistant. Your task is to read the earlier part of a conversation between a user and an AI assistant, then produce a structured summary following the exact format specified.\n\nDo NOT continue the conversation. Do NOT respond to any questions in the conversation. ONLY output the structured summary.";
const instructions = `Create a structured context checkpoint summary that another LLM will use to continue the work.

Use this EXACT format:

## Goal
[What the user is trying to accomplish. Several items if the work covers different tasks.]

## Constraints & Preferences
- [Constraints, preferences and requirements the user stated]
- [Or "(none)" if none were stated]

## Progress
### Done
- [x] [Completed work, with the files it touched]

### In Progress
- [ ] [Work started but not finished]

### Blocked
- [What prevents progress, if anything]

## Key Decisions
- **[Decision]**: [Brief rationale]

## Next Steps
1. [Ordered list of what should happen next]

## Critical Context
- [Data, examples and references needed to continue]
- [Or "(none)" if not applicable]

Keep each section concise. Preserve exact file paths, function names, and error messages.
When a <previous-summary> is given, carry forward everything in it that still holds and add what happened after it.

Additional focus: 这是一次知识库任务的中途摘要。逐项写清：已经写入或修改了哪些文件（完整相对路径）以及各改了什么；计划里还没做的部分；run_quality_gate 每次运行的结果；被推迟的项和原因。用户的原话原样保留，不要改写。`;

/** Asks the model for the checkpoint that replaces the summarised messages. */
export function createContextSummarizer(models: Pick<Models, "completeSimple">, model: Model<Api>): ContextSummarizer {
  // A side request: the lowest thinking level the model has keeps it quick.
  const reasoning = getSupportedThinkingLevels(model).find(level => level !== "off");
  return async (messages, previousSummary, signal) => {
    let response;
    try {
      // The summary stands on its own, so there is nothing to write to the prompt cache.
      response = await retryAssistantCall(() => models.completeSimple(model, {
        systemPrompt,
        messages: [{ role: "user", content: [{ type: "text", text: summaryPrompt(messages, previousSummary) }], timestamp: Date.now() }],
      }, { signal, cacheRetention: "none", ...(reasoning ? { reasoning } : {}) }), summaryRetry, signal);
    } catch (error) {
      return { ok: false, aborted: false, message: error instanceof Error ? error.message : String(error) };
    }
    if (response.stopReason === "aborted") return { ok: false, aborted: true, message: response.errorMessage || "已取消" };
    if (response.stopReason === "error") return { ok: false, aborted: false, message: response.errorMessage || "模型请求失败" };
    // Output cut at the limit leaves half a summary; pi's own compaction refuses those too.
    if (response.stopReason === "length") return { ok: false, aborted: false, message: "摘要写到输出上限，被截断" };
    if (response.content.some(part => part.type === "toolCall")) return { ok: false, aborted: false, message: "模型没有只写摘要" };
    const summary = contentText(response.content).trim();
    return summary ? { ok: true, summary } : { ok: false, aborted: false, message: "模型返回了空摘要" };
  };
}

function summaryPrompt(messages: readonly AgentMessage[], previousSummary?: string): string {
  return `${previousSummary ? `<previous-summary>\n${previousSummary}\n</previous-summary>\n\n` : ""}<conversation>\n${serializeForSummary(messages)}\n</conversation>\n\n${instructions}`;
}

/**
 * The conversation as plain text for the summary request. Thinking is left out and tool results
 * are cut to an excerpt, as pi's own compaction does; long tool arguments are mostly file contents
 * going past a second time, so they are cut as well.
 */
export function serializeForSummary(messages: readonly AgentMessage[]): string {
  const parts: string[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      const text = contentText(message.content);
      if (text) parts.push(`[User]: ${text}`);
    } else if (message.role === "assistant") {
      const text = contentText(message.content);
      const calls = message.content.flatMap(part => part.type === "toolCall" ? [`${part.name}(${Object.entries(part.arguments).map(([key, value]) => `${key}=${shorten(value)}`).join(", ")})`] : []);
      if (text) parts.push(`[Assistant]: ${text}`);
      if (calls.length) parts.push(`[Assistant tool calls]: ${calls.join("; ")}`);
    } else if (message.role === "toolResult") {
      const text = contentText(message.content);
      if (text) parts.push(`[Tool result${message.isError ? " (error)" : ""}]: ${excerpt(text)}`);
    }
  }
  return parts.join("\n\n");
}

function shorten(value: unknown): string {
  if (typeof value === "string") return excerptCut(value) < value.length ? `${JSON.stringify(value.slice(0, excerptCut(value)))}…〔后面还有 ${value.length - excerptCut(value)} 字符，已省略〕` : JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(shorten).join(", ")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).map(([key, entry]) => `${JSON.stringify(key)}: ${shorten(entry)}`).join(", ")}}`;
  return JSON.stringify(value) ?? String(value);
}

/** Where an excerpt of this text may end without splitting a surrogate pair. */
function excerptCut(text: string): number {
  const last = text.charCodeAt(excerptCharacters - 1);
  return last >= 0xd800 && last <= 0xdbff ? excerptCharacters - 1 : excerptCharacters;
}

function excerpt(text: string): string {
  const cut = excerptCut(text);
  return cut < text.length ? `${text.slice(0, cut)}…〔后面还有 ${text.length - cut} 字符，已省略〕` : text;
}
