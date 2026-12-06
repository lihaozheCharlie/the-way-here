import type { AgentMessage, BeforeToolCallResult } from "@earendil-works/pi-agent-core";
import { isContextOverflow, type AssistantMessage } from "@earendil-works/pi-ai";

/**
 * Shares of the usable window, in the order the steps apply: from `pruneAt` older tool results are
 * left out of the request until it is down to `pruneTo`; from `summarizeAt` the earlier messages are
 * replaced by a summary the model writes; from `stopAt` the turn wraps up.
 */
export const contextGuardRatios = { pruneAt: 0.7, pruneTo: 0.45, summarizeAt: 0.8, stopAt: 0.85 } as const;
/** Upper limit on the recent messages kept as they are after a summary. */
const keptRecentTokens = 32_000;
const keptMessages = 6;
const smallestUsefulResult = 1_500;
const imageTokens = 1_200;
const promptOverheadTokens = 2_000;
const wideCharacters = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/g;

export type ContextNotice = { level: "info" | "warning"; message: string };
export type SummaryOutcome = { ok: true; summary: string } | { ok: false; aborted: boolean; message: string };
/** Writes the summary that replaces the summarised messages. */
export type ContextSummarizer = (messages: AgentMessage[], previousSummary: string | undefined, signal?: AbortSignal) => Promise<SummaryOutcome>;

/** One summary and where the messages it covers end in the transcript. */
interface Compaction {
  /** The first message the summary does not cover. */
  firstKept: AgentMessage;
  /** What the system and the user said before that message, kept word for word. */
  said: AgentMessage[];
  summary: string;
  message: AgentMessage;
}

/**
 * Keeps a Pi run from running out of context. The transcript is never touched: a dropped tool
 * result or a summary replaces messages in the request only, so the session keeps everything.
 *
 * Every decision is made in {@link PiContextGuard.request}, right before a model request, when
 * the size of what is about to go out is known.
 */
export class PiContextGuard {
  /** Tokens of the latest request: the provider's count once it has answered, an estimate before that. */
  tokens = 0;
  private readonly ceiling: number;
  private compaction?: Compaction;
  /** Tool results left out of the request. They stay out, so the provider's count of the last request still describes the next one. */
  private readonly dropped = new Set<AgentMessage>();
  /** Request size after the last summary. Another one is worth a model call only once the request has grown well past it. */
  private compactedAt = 0;
  private compactNext = false;
  private announcedDrop = false;
  private blind = false;
  private truncated = false;
  private wrapUpRequested = false;

  constructor(
    readonly contextWindow: number,
    maxTokens: number,
    private readonly summarize: ContextSummarizer,
    private readonly notify: (notice: ContextNotice) => void = () => undefined,
  ) {
    // Providers differ on whether the output limit has to fit beside the prompt; assume it does.
    this.ceiling = contextWindow > 0 ? Math.max(contextWindow - Math.min(Math.max(maxTokens, 0), contextWindow / 2), contextWindow / 2) : 0;
  }

  /** The messages to send instead of the transcript. It must not throw. */
  async request(transcript: AgentMessage[], signal?: AbortSignal): Promise<AgentMessage[]> {
    let messages = this.view(transcript);
    let tokens = estimateRequestTokens(messages, this.compaction?.message.timestamp);
    if (this.ceiling > 0 && (tokens >= this.ceiling * contextGuardRatios.pruneAt || this.dropped.size > 0)) [messages, tokens] = this.prune(messages, tokens);
    // Without a known window only the provider can say that the request is too large.
    if (!this.wrapUpRequested && (this.compactNext || this.ceiling > 0 && tokens >= Math.max(this.ceiling * contextGuardRatios.summarizeAt, this.compactedAt * 1.1))) {
      const compacted = await this.compact(transcript, tokens, signal);
      if (compacted) [messages, tokens] = compacted;
    }
    if (this.ceiling > 0 && !this.wrapUpRequested && tokens >= this.ceiling * contextGuardRatios.stopAt) this.askToWrapUp(tokens);
    this.tokens = tokens;
    return this.wrapUpRequested ? [...messages, wrapUpMessage(tokens, this.ceiling)] : messages;
  }

  /**
   * Runs when a reply is complete, before its tool calls execute. Returns "rejected" when the
   * provider refused the request for size; the run may then be continued once with a smaller
   * context.
   */
  review(reply: AgentMessage): "rejected" | undefined {
    if (reply.role !== "assistant" || !isContextOverflow(reply, this.contextWindow > 0 ? this.contextWindow : undefined)) return undefined;
    if (reply.stopReason === "error") return "rejected";
    // z.ai takes an oversized prompt without an error and answers from whatever fit.
    if (!this.truncated) {
      this.truncated = true;
      const input = reply.usage.input + reply.usage.cacheRead + reply.usage.cacheWrite;
      this.notify({ level: "warning", message: `模型服务端截断了上下文（输入约 ${input} token，窗口 ${this.contextWindow}），这条回复可能缺少前文。` });
    }
    // Its tool calls would run on a guess, so they are held back until the next request, which is compacted first.
    this.blind = true;
    this.compactNext = true;
    return undefined;
  }

  /** A request the provider refused for size: the next one is compacted first, whatever the estimate says. */
  retryAfterOverflow(): void {
    this.compactNext = true;
  }

  async beforeTool(): Promise<BeforeToolCallResult | undefined> {
    if (this.wrapUpRequested) return { block: true, reason: "本轮上下文已到模型上限，正在收尾，不再执行工具；请直接说明已完成和未完成的部分。", terminate: true };
    if (!this.blind) return undefined;
    return { block: true, reason: "这条回复是在服务端截断上下文之后生成的，工具没有执行。下一次请求会先压缩上下文，请根据摘要重新判断后再调用。" };
  }

  /** The line added as a last commentary when the guard, not the model, ended the turn. */
  ending(): string | undefined {
    return this.wrapUpRequested ? "〔系统〕本轮上下文已到模型上限，到这里结束。已写入的内容都已保存；未完成的部分请在新任务里继续。" : undefined;
  }

  /** Puts an overflow failure in terms the user can act on; other failures pass through unchanged. */
  explain(error: string | undefined): string | undefined {
    if (!error || !isContextOverflow({ stopReason: "error", errorMessage: error } as unknown as AssistantMessage)) return error;
    return `上下文超出模型上限${this.contextWindow > 0 ? `（窗口 ${this.contextWindow} token）` : ""}：${error}。已写入的内容都已保存；未完成的部分请在新任务里继续。`;
  }

  /** The transcript, or the summary in place of the messages it covers. */
  private view(transcript: AgentMessage[]): AgentMessage[] {
    if (!this.compaction) return transcript;
    const cut = transcript.indexOf(this.compaction.firstKept);
    if (cut < 0) {
      this.compaction = undefined;
      return transcript;
    }
    return [...this.compaction.said, this.compaction.message, ...transcript.slice(cut)];
  }

  private prune(messages: AgentMessage[], tokens: number): [AgentMessage[], number] {
    const request = messages.map(message => this.dropped.has(message) && message.role === "toolResult" ? withoutResult(message) : message);
    let dropped = 0;
    for (let index = 0; index < messages.length - keptMessages && tokens > this.ceiling * contextGuardRatios.pruneTo; index += 1) {
      const message = messages[index]!;
      if (this.dropped.has(message) || message.role !== "toolResult" || message.isError || resultCharacters(message) < smallestUsefulResult) continue;
      this.dropped.add(message);
      request[index] = withoutResult(message);
      tokens -= upperBoundMessageTokens(message);
      dropped += 1;
    }
    if (dropped && !this.announcedDrop) {
      this.announcedDrop = true;
      this.notify({ level: "info", message: `上下文已到可用上限的七成（可用约 ${Math.round(this.ceiling)} token），从本次请求起不再发送较早的工具结果，模型需要时会重新读取。` });
    }
    return [request.some((message, index) => message !== messages[index]) ? request : messages, tokens];
  }

  private async compact(transcript: AgentMessage[], tokens: number, signal?: AbortSignal): Promise<[AgentMessage[], number] | undefined> {
    const forced = this.compactNext;
    this.compactNext = false;
    // A quarter of what the window can take at the very most, so a small window still has room to continue.
    const cut = retentionCut(transcript, Math.min(keptRecentTokens, Math.floor(this.ceiling / 4)));
    // Only what was added since the last summary goes to the model; the summary it already wrote is passed along.
    const summarisedBefore = this.compaction ? transcript.indexOf(this.compaction.firstKept) : 0;
    if (cut > 0 && cut > summarisedBefore) {
      this.notify({ level: "info", message: `上下文${forced ? "已被服务端判定为过大" : "已到可用上限的八成"}（约 ${Math.round(tokens)} token），只清理工具结果已经不够，正在让模型把之前的过程写成摘要，写完后接着做；这一步要多一次模型请求。` });
      const outcome = await this.summarize(transcript.slice(summarisedBefore < 0 ? 0 : summarisedBefore, cut), this.compaction?.summary, signal);
      if (outcome.ok) {
        const summary = outcome.summary;
        this.compaction = { firstKept: transcript[cut]!, said: transcript.slice(0, cut).filter(message => message.role === "system" || message.role === "user"), summary, message: summaryMessage(summary) };
        this.blind = false;
        const messages = this.view(transcript);
        const after = estimateRequestTokens(messages, this.compaction.message.timestamp);
        this.compactedAt = after;
        this.notify({ level: "info", message: `上下文已压缩：之前 ${cut} 条消息换成了一份摘要，系统提示、用户原话和最近 ${transcript.length - cut} 条消息原样保留（约 ${Math.round(tokens)} → ${Math.round(after)} token）。` });
        return [messages, after];
      }
      if (!outcome.aborted) this.notify({ level: "warning", message: `摘要没有生成（${outcome.message}）。` });
    }
    // The provider has already refused this much; sending it again would only fail the same way.
    if (forced) this.askToWrapUp(tokens);
    return undefined;
  }

  private askToWrapUp(tokens: number): void {
    this.wrapUpRequested = true;
    this.notify({ level: "warning", message: `上下文已到模型上限附近${usable(tokens, this.ceiling)}，继续清理或压缩也降不下来，本轮在模型说明进度后结束。` });
  }
}

/**
 * Where the messages kept after a summary start: the latest user or assistant message that leaves
 * about `keepTokens` after it, so tool results never lose the call they answer. 0 when there is
 * nothing to summarise.
 */
export function retentionCut(messages: readonly AgentMessage[], keepTokens: number): number {
  const boundaries = messages.flatMap((message, index) => index > 0 && message.role !== "toolResult" && message.role !== "system" ? [index] : []);
  let accumulated = 0;
  let threshold = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    accumulated += upperBoundMessageTokens(messages[index]!);
    if (accumulated >= keepTokens) {
      threshold = index;
      break;
    }
  }
  if (threshold < 0 || boundaries.length === 0) return 0;
  const [first, second] = boundaries.filter(index => index >= threshold) as [number?, number?];
  // Trailing tool results that reach the budget by themselves keep the call they answer.
  if (first === undefined) return boundaries.at(-1)!;
  // One huge message at the cut would keep the request large: start after it instead.
  if (second !== undefined && messages.slice(first).reduce((total, message) => total + upperBoundMessageTokens(message), 0) > keepTokens * 2) return second;
  return first;
}

/**
 * The provider's own count for everything up to the last reply, then an upper bound for what came
 * after it. Counting characters alone runs about half the real count on Chinese-heavy content.
 */
export function estimateRequestTokens(messages: readonly AgentMessage[], summarizedAt = Number.NEGATIVE_INFINITY): number {
  let reported = -1;
  let reportedTokens = 0;
  for (const [index, message] of messages.entries()) {
    // A reply from before a summary describes a context that is no longer sent.
    if (message.role !== "assistant" || message.timestamp < summarizedAt || message.stopReason === "aborted" || message.stopReason === "error") continue;
    const tokens = tokensReported(message);
    if (tokens > 0) {
      reported = index;
      reportedTokens = tokens;
    }
  }
  const trailing = messages.slice(reported + 1).reduce((total, message) => total + upperBoundMessageTokens(message), 0);
  return (reported < 0 ? promptOverheadTokens : reportedTokens) + trailing;
}

function tokensReported(message: AssistantMessage): number {
  return message.usage.totalTokens || message.usage.input + message.usage.output + message.usage.cacheRead + message.usage.cacheWrite;
}

/** Never under what the provider counts for this text: a CJK character is about a token, the rest about a third. */
export function upperBoundTokens(text: string): number {
  const wide = text.match(wideCharacters)?.length ?? 0;
  return Math.ceil(wide + (text.length - wide) / 3);
}

export function upperBoundMessageTokens(message: AgentMessage): number {
  switch (message.role) {
    case "assistant": {
      let text = "";
      let images = 0;
      for (const part of message.content) {
        if (part.type === "text") text += part.text;
        else if (part.type === "thinking") text += part.thinking;
        else if (part.type === "toolCall") text += JSON.stringify(part.arguments);
        else images += 1;
      }
      return upperBoundTokens(text) + images * imageTokens;
    }
    case "system": {
      let text = typeof message.content === "string" ? message.content : message.content.map(part => part.text).join("");
      if (message.sections) text += Object.values(message.sections).join("");
      if (message.toolsAdded) text += JSON.stringify(message.toolsAdded);
      return upperBoundTokens(text);
    }
    default:
      return typeof message.content === "string" ? upperBoundTokens(message.content) : message.content.reduce((total, part) => total + (part.type === "text" ? upperBoundTokens(part.text) : imageTokens), 0);
  }
}

function summaryMessage(summary: string): AgentMessage {
  return {
    role: "user",
    content: [{ type: "text", text: `〔系统〕更早的过程已压缩成下面的摘要，摘要之后是原样保留的最近消息。\n\n<summary>\n${summary}\n</summary>` }],
    timestamp: Date.now(),
  };
}

function wrapUpMessage(tokens: number, ceiling: number): AgentMessage {
  return {
    role: "user",
    content: `〔系统〕本轮上下文已接近模型上限${usable(tokens, ceiling)}。请不要再调用工具，直接说明三件事：已经完成并写入了什么，还剩什么没做，下一步从哪里继续。已写入的内容都已保存。`,
    timestamp: Date.now(),
  };
}

function usable(tokens: number, ceiling: number): string {
  return ceiling > 0 ? `（约 ${Math.round(tokens)} / 可用 ${Math.round(ceiling)} token）` : `（约 ${Math.round(tokens)} token）`;
}

function resultCharacters(message: Extract<AgentMessage, { role: "toolResult" }>): number {
  return message.content.reduce((total, part) => total + (part.type === "text" ? part.text.length : 0), 0);
}

function withoutResult(message: Extract<AgentMessage, { role: "toolResult" }>): AgentMessage {
  const note = `〔系统：上下文接近模型上限，这条 ${message.toolName} 的结果（${resultCharacters(message)} 字符）不再提供；需要时请重新调用。〕`;
  return { ...message, content: [{ type: "text", text: note }] };
}
