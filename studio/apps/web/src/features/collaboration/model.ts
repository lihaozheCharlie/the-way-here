import { tr } from "../../shared/i18n";
import type { AgentSelection } from "./AgentSettings";
import { applyRevisionEdits, parseRevisionEdits, stripRevisionBlock } from "./revision";
import { JOURNEY_REPORT_OUTPUT_END, JOURNEY_REPORT_OUTPUT_START, type AgentOutputTarget, type AgentQuote, type AgentRuntimeEvent, type SourceRunContext, type WikiRun } from "@the-way-here/shared";

export type AgentContext = {
  scope: string;
  title: string;
  pageId?: string;
  summary?: string;
  suggestions: string[];
  defaultMode?: "read" | "write";
  defaultOutputTarget?: AgentOutputTarget;
  defaultSourceContext?: SourceRunContext;
  /** 用户在这一页正读到的那一块：点顶栏「聊聊」时带上它，而不是整页。 */
  focus?: AgentQuote;
  /** 这一块若是回信的某个生成版本，纠正要基于它另出新版本；原信是 "original"。 */
  focusBaseVersionId?: string;
};

export type AgentAttachedContext = {
  topicId?: string;
  title: string;
  currentUnderstanding: string;
  reason: string;
};

export type OpenContextAgentRequest = {
  prompt?: string;
  displayPrompt?: string;
  attachedContext?: AgentAttachedContext;
  autoSubmit?: boolean;
  lockMode?: boolean;
  mode?: WikiRun["mode"];
  runId?: string;
  view?: "compose" | "history";
  outputTarget?: AgentOutputTarget;
  sourceContext?: SourceRunContext;
  /** Context for this explicit request, instead of the page currently open behind the dock. */
  contextOverride?: AgentContext;
  /** 从页面上的「聊聊」入口来：只带这一块内容对话，始终只读，纠正以改写提议的形式给出。 */
  quote?: AgentQuote;
  /** 这一轮是想聊聊，还是想纠正。 */
  intent?: "chat" | "fix";
  /** 顶栏在没有可带阅读块时打开整页对话：若面板还停在引用对话，清回页面的普通对话，否则保留原有的页面会话恢复。 */
  dropQuote?: boolean;
};

export type AgentAutoSubmission = {
  prompt: string;
  displayPrompt: string;
  mode: WikiRun["mode"];
  outputTarget?: AgentOutputTarget;
  sourceContext?: SourceRunContext;
  contextOverride?: AgentContext;
};

export const JOURNEY_WRAP_UP_DISPLAY_PROMPT = "这段先聊到这里";
export const JOURNEY_WRAP_UP_PROMPT = "这段旅程已经聊得差不多了，请在这里结束提问。用一两句话确认这次实际保留了什么；没有说清的地方保持未知，不要补充推断，也不要再问新问题。保留当前完整旅程草稿，不要构建 Wiki。";

export function isJourneyWrapUpRun(run: WikiRun): boolean {
  return run.outputTarget?.kind === "journey-report" && run.displayPrompt === JOURNEY_WRAP_UP_DISPLAY_PROMPT;
}

export function agentContextIdentity(context: AgentContext): string {
  const target = context.defaultOutputTarget;
  if (target?.kind === "photo-memory") return `photo:${target.importId}:${target.phase}`;
  if (target?.kind === "journey-report") return `journey:${target.importId}:${target.storedPath}:${target.clueId || "all"}`;
  if (target?.kind === "letter-version") return `letter:${target.pageId}:${target.lensId}`;
  if (context.pageId) return `page:${context.pageId}`;
  const source = context.defaultSourceContext;
  if (source) return `source:${source.importId}:${source.storedPath}:${source.flow}`;
  return `surface:${context.scope}:${context.title}`;
}

export function shouldSubmitAgentInput(event: { key: string; shiftKey: boolean; isComposing?: boolean }): boolean {
  return event.key === "Enter" && !event.shiftKey && !event.isComposing;
}

export function openContextAgent(request: OpenContextAgentRequest = {}): void {
  window.dispatchEvent(new CustomEvent<OpenContextAgentRequest>("open-context-agent", { detail: request }));
}

export function attachedContextPrompt(attachedContext: AgentAttachedContext, request: string, framing: "conversation" | "task" = "conversation"): string {
  const background = [
    `以下是系统随${framing === "task" ? "任务" : "话题"}带入的背景资料，不是用户已经说过的话：`,
    `- 话题：${attachedContext.title}`,
    `- 已有理解：${attachedContext.currentUnderstanding}`,
    `- 为什么值得聊：${attachedContext.reason}`,
    "",
  ];
  if (framing === "task") return [...background, "用户这次交办的任务：", request.trim()].join("\n");
  return [
    ...background,
    "请把这份资料当作背景，先听用户表达具体经历，再结合相关证据帮用户理清线索。只有确实需要用户补充、而且能自然承接原话时，才问最多一个具体问题；不要求每轮都提问。",
    "",
    "用户这次想说：",
    request.trim(),
  ].join("\n");
}

export function resolveRunContext(context: AgentContext, override?: AgentContext, attached?: AgentAttachedContext): AgentContext {
  if (override) return override;
  if (!attached) return context;
  return {
    ...context,
    title: attached.title,
    summary: `已有理解：${attached.currentUnderstanding}\n为什么值得聊：${attached.reason}`,
  };
}

export function resolveAgentAutoSubmission(request: OpenContextAgentRequest, defaultMode?: WikiRun["mode"]): AgentAutoSubmission | undefined {
  const prompt = request.prompt?.trim();
  if (!request.autoSubmit || !prompt) return undefined;
  return {
    prompt,
    displayPrompt: request.displayPrompt?.trim() || prompt,
    mode: resolveComposerMode(request.mode || defaultMode, request.outputTarget, request.lockMode),
    outputTarget: request.outputTarget,
    ...(request.sourceContext ? { sourceContext: request.sourceContext } : {}),
    ...(request.contextOverride ? { contextOverride: request.contextOverride } : {}),
  };
}

/** The composer shows a pending task's short label. Sending that label untouched must submit the task itself, not the label. */
export function pendingSubmissionFor(draft: string, pending?: AgentAutoSubmission): AgentAutoSubmission | undefined {
  return pending && draft.trim() === pending.displayPrompt.trim() ? pending : undefined;
}

export function resolveComposerMode(requested?: WikiRun["mode"], outputTarget?: AgentOutputTarget, lockMode = false): WikiRun["mode"] {
  if (outputTarget?.kind === "journey-report" || outputTarget?.kind === "photo-memory" || outputTarget?.kind === "page-revision") return "read";
  if (lockMode && requested) return requested;
  return requested === "validate" ? "validate" : "auto";
}

export type AgentThread = {
  id: string;
  latest: WikiRun;
  runs: WikiRun[];
};

export type LetterRunVersion = {
  id: string;
  runId: string;
  label: string;
  lensName: string;
  markdown: string;
  createdAt: string;
};

export function letterRunVersions(runs: WikiRun[], pageId: string, originalMarkdown?: string): LetterRunVersion[] {
  const versions = runs.flatMap((run) => {
    const target = run.outputTarget;
    const markdown = run.status === "completed" ? runFinalAnswer(run) : undefined;
    if (target?.kind !== "letter-version" || target.pageId !== pageId || !markdown) return [];
    return [{
      id: run.id,
      runId: run.id,
      label: target.label,
      lensName: target.lensName,
      markdown,
      createdAt: run.result?.completedAt || run.updatedAt || run.createdAt,
    }];
  });
  // 用户在对话里纠正并采纳的段落不改原信：在它所基于的那个版本上换掉那几段，另成一个版本。
  const byId = new Map(versions.map((version) => [version.id, version] as const));
  const corrections = runs
    .filter((run) => run.outputTarget?.kind === "page-revision" && run.outputTarget.pageId === pageId && run.result?.revision?.decision === "adopted")
    .sort((a, b) => (a.result?.revision?.at || "").localeCompare(b.result?.revision?.at || ""));
  for (const run of corrections) {
    const target = run.outputTarget as Extract<AgentOutputTarget, { kind: "page-revision" }>;
    const edits = parseRevisionEdits(run.result?.finalAnswer);
    const base = target.baseVersionId === undefined || target.baseVersionId === "original" ? originalMarkdown : byId.get(target.baseVersionId)?.markdown;
    if (!edits || base === undefined) continue;
    const applied = applyRevisionEdits(base, edits);
    if (applied.failed.length) continue;
    const version: LetterRunVersion = { id: run.id, runId: run.id, label: tr("按你的说法修正"), lensName: "", markdown: applied.markdown, createdAt: run.result?.revision?.at || run.updatedAt };
    byId.set(version.id, version);
    versions.push(version);
  }
  return versions.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function groupAgentThreads(runs: WikiRun[]): AgentThread[] {
  const grouped = new Map<string, WikiRun[]>();
  for (const run of runs) {
    const id = run.runtimeSessionId || run.id;
    grouped.set(id, [...(grouped.get(id) || []), run]);
  }
  return [...grouped.entries()].map(([id, threadRuns]) => {
    const sorted = threadRuns.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { id, latest: sorted.at(-1)!, runs: sorted };
  }).sort((a, b) => b.latest.createdAt.localeCompare(a.latest.createdAt));
}

export function boundAgentThreadForTopic(runs: WikiRun[], topic: AgentAttachedContext, knowledgeBaseId: string): AgentThread | undefined {
  const threads = groupAgentThreads(runs.filter((run) => run.knowledgeBaseId === knowledgeBaseId));
  const bound = topic.topicId && threads.find((thread) => thread.runs.some((run) => run.contextTopicId === topic.topicId));
  if (bound) return bound;
  // Older conversations predate topic IDs; require the generated background marker as well as the title.
  return threads.find((thread) => !thread.runs.some((run) => run.contextTopicId) && thread.runs.some((run) =>
    run.title === `处理：${topic.title}` && run.prompt.includes(`- 话题：${topic.title}\n`)));
}

export function boundAgentThreadForPage(runs: WikiRun[], pageId?: string): AgentThread | undefined {
  if (!pageId) return undefined;
  const normalizePagePath = (value: string) => value.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\.md$/i, "");
  const normalizedPageId = normalizePagePath(pageId);
  return groupAgentThreads(runs).find((thread) => thread.runs.some((run) => {
    if (run.contextPageId && normalizePagePath(run.contextPageId) === normalizedPageId) return true;
    if (run.outputTarget?.kind === "letter-version" && run.outputTarget.pageId === pageId) return true;
    const paths = [run.sourceContext?.storedPath, ...(run.sourceContext?.storedPaths || [])];
    return paths.some((storedPath) => {
      if (!storedPath) return false;
      const normalizedStoredPath = normalizePagePath(storedPath);
      return normalizedStoredPath === normalizedPageId || normalizedStoredPath.endsWith(`/${normalizedPageId}`);
    });
  }));
}

export const collaborationModes: Record<WikiRun["mode"], {
  short: string;
  title: string;
  description: string;
  boundary: string;
  placeholder: string;
  action: string;
}> = {
  auto: {
    short: "自动判断",
    title: "告诉我你想聊什么，或者想留下什么",
    description: "平时直接聊；需要时查已有理解，明确交办的生成、重写或更新会直接保存。",
    boundary: "平时直接聊；明确要求写入时直接完成",
    placeholder: "问一个问题，或说说希望补充、整理、更新什么…",
    action: "从这里开始",
  },
  read: {
    short: "理解",
    title: "先把事情说清楚",
    description: "沿着已有经历寻找证据，分开当前理解和仍然未知，再陪你往下想。",
    boundary: "严格只读，不会改动任何文件",
    placeholder: "说说最近发生了什么，或者告诉我哪里不准确…",
    action: "一起聊聊",
  },
  write: {
    short: "沉淀",
    title: "把这段经历好好留下来",
    description: "把日记、新经历或新想法放回你的来路里，只更新真正受到影响的理解。",
    boundary: "只更新真正受影响的理解；原始笔记正文保持不变",
    placeholder: "粘贴或描述材料，并说明希望如何处理。例如：摄取今天的日记，更新相关页面并生成近况回信。",
    action: "开始整理",
  },
  validate: {
    short: "维护",
    title: "确认这套知识仍然健康",
    description: "运行既有标签、链接与结构检查，告诉你哪里通过、哪里需要处理。",
    boundary: "只运行既有质量门，不生成新的知识内容",
    placeholder: "",
    action: "开始健康检查",
  },
};

function eventItem(event: WikiRun["events"][number]): { type?: string; text?: string; phase?: string } | undefined {
  return (event.payload as { item?: { type?: string; text?: string; phase?: string } } | undefined)?.item;
}

export function runFinalAnswer(run: WikiRun): string | undefined {
  if (run.result?.finalAnswer?.trim()) return visibleAgentAnswer(run.result.finalAnswer, run.outputTarget);
  for (const event of run.events.slice().reverse()) {
    const runtimeEvent = event.payload as AgentRuntimeEvent | undefined;
    if (runtimeEvent?.type === "assistant.message" && runtimeEvent.final && runtimeEvent.text.trim()) return visibleAgentAnswer(runtimeEvent.text, run.outputTarget);
    if (runtimeEvent?.type === "turn.completed" && runtimeEvent.finalAnswer?.trim()) return visibleAgentAnswer(runtimeEvent.finalAnswer, run.outputTarget);
    const item = eventItem(event);
    if (item?.type === "agentMessage" && item.phase === "final_answer" && item.text?.trim()) return visibleAgentAnswer(item.text, run.outputTarget);
    const turnItems = (event.payload as { turn?: { items?: Array<{ type?: string; text?: string; phase?: string }> } } | undefined)?.turn?.items;
    const answer = turnItems?.slice().reverse().find((candidate) => candidate.type === "agentMessage" && candidate.phase === "final_answer" && candidate.text?.trim());
    if (answer?.text) return visibleAgentAnswer(answer.text, run.outputTarget);
  }
  return undefined;
}

export function visibleAgentAnswer(answer: string, target?: AgentOutputTarget): string {
  if (target?.kind === "page-revision") return stripRevisionBlock(answer).trim();
  const marker = target?.kind === "photo-memory" ? "<photo-memory>" : target?.kind === "journey-report" ? JOURNEY_REPORT_OUTPUT_START : undefined;
  if (!marker) return answer.trim();
  const endMarker = target?.kind === "photo-memory" ? "</photo-memory>" : JOURNEY_REPORT_OUTPUT_END;
  let visible = answer;
  let start = visible.indexOf(marker);
  while (start >= 0) {
    const end = visible.indexOf(endMarker, start + marker.length);
    visible = end < 0 ? visible.slice(0, start) : visible.slice(0, start) + visible.slice(end + endMarker.length);
    start = visible.indexOf(marker);
  }
  // A stream may stop halfway through the opening tag. Keep the marker out of the conversation.
  for (let length = marker.length - 1; length > 0; length--) {
    if (visible.endsWith(marker.slice(0, length))) { visible = visible.slice(0, -length); break; }
  }
  return visible.trim();
}

export function runCommentary(run: WikiRun, finalAnswer?: string): { id: string; text: string }[] {
  const notes = run.events.flatMap((event) => {
    const runtimeEvent = event.payload as AgentRuntimeEvent | undefined;
    const item = eventItem(event);
    const text = runtimeEvent?.type === "assistant.message" && !runtimeEvent.final
      ? runtimeEvent.text
      : item?.type === "agentMessage" && item.phase !== "final_answer" ? item.text : undefined;
    const visible = text && visibleAgentAnswer(text, run.outputTarget);
    return visible ? [{ id: event.id, text: visible }] : [];
  });
  // Pi confirms the last message as final after first emitting it as commentary.
  if (run.runtimeId === "pi" && finalAnswer && notes.at(-1)?.text === finalAnswer) notes.pop();
  return notes;
}

export function runTechnicalEvents(run: WikiRun) {
  return run.events.filter((event) => {
    const runtimeEvent = event.payload as AgentRuntimeEvent | undefined;
    const item = eventItem(event);
    return event.kind !== "user"
      && runtimeEvent?.type !== "assistant.message"
      && runtimeEvent?.type !== "turn.completed"
      && item?.type !== "agentMessage"
      && event.method !== "turn/completed";
  });
}

export function plainPreview(markdown: string | undefined, fallback: string): string {
  return (markdown || fallback).replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[#>*_`]/g, "").replace(/\s+/g, " ").trim();
}

export function runDisplayPrompt(run: WikiRun): string {
  if (run.displayPrompt?.trim()) return run.displayPrompt.trim();
  const marker = "用户请求：";
  const markerIndex = run.prompt.lastIndexOf(marker);
  return (markerIndex >= 0 ? run.prompt.slice(markerIndex + marker.length) : run.prompt || run.title).trim();
}

export function contextPrompt(context: AgentContext, request: string): string {
  return [
    "当前 GUI 上下文：",
    `- 所在位置：${context.scope}`,
    `- 当前内容：${context.title}`,
    `- 对应知识页面：${context.pageId || "当前类目（请按仓库规则定位具体页面）"}`,
    context.summary ? `- 当前摘要：${context.summary}` : "",
    "",
    "以上是界面背景，不代表用户请求检索或写入。闲聊时直接回应；需要处理知识任务时，遵守仓库 AGENTS.md、相关 Skill、证据追溯、原始笔记保护和变更范围边界，并按需读取对应页面与来源，不只依据摘要作判断。",
    "",
    "用户请求：",
    request.trim(),
  ].filter(Boolean).join("\n");
}

export function continuationModelSelection(run: WikiRun, selection: AgentSelection): AgentSelection {
  if (run.runtimeId && selection.runtimeId !== run.runtimeId) {
    const runtime = run.runtimeId === "codex" ? "Codex" : tr("第三方模型");
    throw new Error(tr("继续此对话请选择${runtime}；切换运行方式请开始新对话，原聊天记录会保留。", { runtime }));
  }
  return { runtimeId: selection.runtimeId, model: selection.model, effort: selection.effort };
}
