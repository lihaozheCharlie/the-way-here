import { type VaultConfig } from "./config.js";
import { type SourceRunContext } from "./sources.js";
import { type AgentRuntimeId, type AgentReasoningEffort, type ApprovalRequest } from "./agents.js";

export type RunStatus =
  | "preparing"
  | "running"
  | "waiting-approval"
  | "validating"
  | "completed"
  | "failed"
  | "interrupted";

/** Terminal states release write locks and stop active-conversation controls. */
export function isTerminalRunStatus(status: RunStatus): boolean {
  return status === "completed" || status === "failed" || status === "interrupted";
}

export interface RunEvent {
  id: string;
  at: string;
  kind: string;
  method?: string;
  message?: string;
  payload?: unknown;
}

export interface RunFileChange {
  path: string;
  kind: "added" | "modified" | "deleted";
  diff?: string;
}

export interface AgentRunResult {
  finalAnswer?: string;
  completedAt?: string;
  /** Server-owned save intent, retained across crash recovery. */
  outputSaveStartedAt?: string;
  outputSavedAt?: string;
  outputPageId?: string;
  /** 用户对这一轮改写提议的决定；只出现在带 page-revision 目标的对话上。 */
  revision?: { decision: "adopted" | "kept" | "undone"; at: string };
}

export interface LetterVersionOutputTarget {
  kind: "letter-version";
  pageId: string;
  lensId: string;
  lensName: string;
  label: string;
}

export interface JourneyReportOutputTarget {
  kind: "journey-report";
  importId: string;
  storedPath: string;
  label: string;
  clueId?: string;
  expectedContentHash?: string;
}

export interface PhotoMemoryOutputTarget {
  kind: "photo-memory";
  importId: string;
  storedPath: string;
  label: string;
  phase: "enrich" | "draft";
  /** Omitted for a whole-batch story; retained for older single-photo runs. */
  photoId?: string;
  expectedRevision?: number;
}

export interface CaptureOutputTarget {
  captureId?: string;
  captureRevision?: number;
  folder?: string;
  /** Server-owned destination and file revision, frozen before generation. */
  storedPath?: string;
  expectedFileHash?: string;
  kind: "life-record";
  label: string;
  originalText: string;
  /** Record date. New capture drafts use the final save instant in diaryTimeZone. */
  diaryDate?: string;
  diaryTimeZone?: string;
  /** Server-owned; never accepted as a client destination override. */
  diaryDatePolicy?: "saved-at";
  /** Server-owned identity candidates and relationship evidence, frozen with the run. Never accepted from clients. */
  entityLinks?: Array<{ pageId: string; title: string; matchedNames: string[]; relationshipContext?: string; titleIsAmbiguous?: boolean }>;
}

/** 对话只提出改写提议，不写入任何文件；用户采纳后由界面决定落到哪里。 */
export interface PageRevisionOutputTarget {
  kind: "page-revision";
  pageId: string;
  label: string;
  /** 近况回信：纠正所基于的版本（"original" 或生成该版本的对话 ID）。原信不被改写，采纳后成为新版本。 */
  baseVersionId?: string;
}

export type AgentOutputTarget = LetterVersionOutputTarget | JourneyReportOutputTarget | PhotoMemoryOutputTarget | CaptureOutputTarget | PageRevisionOutputTarget;

export type AgentQuoteSegmentKind = "take" | "stage" | "rule" | "paragraph" | "section";

/** 用户点「聊聊」时正在读的那一块里可以单独聚焦的一句或一段。 */
export interface AgentQuoteSegment {
  key: string;
  kind: AgentQuoteSegmentKind;
  label: string;
  text: string;
  /** 这一句所在的页面与整块不同时写在这里，比如主线的做法取自它牵着的线索。 */
  pageId?: string;
}

/** 用户点「聊聊」时正在读的那一块：只带这一块的内容，不带整页。 */
export interface AgentQuote {
  kind: "line" | "letter" | "person";
  /** 这一块内容所在的页面。 */
  pageId: string;
  crumb: string;
  title: string;
  /** 整块内容，作为对话的背景资料。 */
  content: string;
  excerpt: string;
  segments: AgentQuoteSegment[];
  /** 进入对话时聚焦的那一句；没有就是整块。 */
  focusKey?: string;
}

export interface WikiRun {
  id: string;
  /** Ephemeral current assistant segment for reconnecting clients; never persisted. */
  liveDraft?: { messageId: string; text: string };
  knowledgeBaseId: string;
  configSnapshot: VaultConfig;
  title: string;
  prompt: string;
  displayPrompt?: string;
  runtimeId?: AgentRuntimeId;
  runtimeSessionId?: string;
  runtimeTurnId?: string;
  provider?: string;
  model?: string;
  effort?: AgentReasoningEffort;
  /** Product section where this Agent task was started, for completion notifications. */
  sourceModule?: string;
  outputTarget?: AgentOutputTarget;
  sourceContext?: SourceRunContext;
  contextPageId?: string;
  contextTopicId?: string;
  /** 这段对话带着在读的那一块内容；同一会话的后续轮次沿用第一轮的。 */
  contextQuote?: AgentQuote;
  recoveredFromLegacyWorkspace?: boolean;
  mode: "auto" | "read" | "write" | "validate";
  /** Internal read-only pass made after an automatic conversation reply. */
  suggestionForRunId?: string;
  conversationBuildRunIds?: string[];
  wikiSuggestion?: { summary: string; page?: string };
  chatOnly?: boolean;
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
  result?: AgentRunResult;
  error?: string;
  events: RunEvent[];
  approvals: ApprovalRequest[];
  changes: RunFileChange[];
  validation?: Array<{
    command: string[];
    exitCode: number | null;
    output: string;
  }>;
}

export interface DeletedAgentConversation {
  threadId: string;
  deletedRunIds: string[];
}

/** Automatic conversations may execute user-requested edits; managed outputs stay read-only. */
export function canWriteRun(run: Pick<WikiRun, "mode" | "outputTarget">): boolean {
  return run.mode === "write" || (run.mode === "auto" && !run.outputTarget);
}
