import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isTerminalRunStatus, type WikiRun } from "@the-way-here/shared";
import { api } from "../../api";
import { tr } from "../../shared/i18n";
import { diaryModelReadyNow } from "./diary-model";

export type DiaryRunState = {
  runId: string;
  run?: WikiRun;
  /** 暂时读不到进度这类会自己好的问题。 */
  problem?: string;
  /** 整理完的那一篇，留到用户说「再记一笔」为止。 */
  finished?: WikiRun;
  failed?: WikiRun;
};

const EMPTY: DiaryRunState = { runId: "" };
const states = new Map<string, DiaryRunState>();
const listeners = new Set<() => void>();
const pollers = new Map<string, ReturnType<typeof setTimeout>>();

function read(knowledgeBaseId: string): DiaryRunState {
  return states.get(knowledgeBaseId) ?? EMPTY;
}

function publish(knowledgeBaseId: string, patch: Partial<DiaryRunState>) {
  states.set(knowledgeBaseId, { ...read(knowledgeBaseId), ...patch });
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function storedRun(knowledgeBaseId: string): string {
  try { return localStorage.getItem(`capture.${knowledgeBaseId}.run`) || localStorage.getItem(`today.capture.${knowledgeBaseId}.run`) || ""; } catch { return ""; }
}

function forgetRun(knowledgeBaseId: string) {
  try {
    localStorage.removeItem(`capture.${knowledgeBaseId}.run`);
    localStorage.removeItem(`today.capture.${knowledgeBaseId}.run`);
  } catch { /* Without storage the run is still tracked until the page reloads. */ }
}

function schedule(knowledgeBaseId: string) {
  clearTimeout(pollers.get(knowledgeBaseId));
  pollers.set(knowledgeBaseId, setTimeout(() => void poll(knowledgeBaseId), 1500));
}

async function poll(knowledgeBaseId: string) {
  pollers.delete(knowledgeBaseId);
  const runId = read(knowledgeBaseId).runId;
  if (!runId) return;
  try {
    const next = await api<WikiRun>(`/api/runs/${encodeURIComponent(runId)}`);
    if (read(knowledgeBaseId).runId !== runId) return;
    if (next.knowledgeBaseId !== knowledgeBaseId || next.outputTarget?.kind !== "life-record") throw new Error(tr("记录任务与当前知识库不一致"));
    if (isTerminalRunStatus(next.status)) {
      forgetRun(knowledgeBaseId);
      publish(knowledgeBaseId, next.status === "completed" && next.result?.outputPageId
        ? { runId: "", run: undefined, problem: undefined, finished: next, failed: undefined }
        : { runId: "", run: undefined, problem: undefined, failed: next });
      return;
    }
    publish(knowledgeBaseId, { run: next, problem: undefined });
  } catch (reason) {
    if (read(knowledgeBaseId).runId !== runId) return;
    const message = reason instanceof Error ? reason.message : tr("暂时无法获取进度，正在重试…");
    if (message.includes("任务不存在") || message.includes("不一致")) {
      forgetRun(knowledgeBaseId);
      publish(knowledgeBaseId, { runId: "", run: undefined, problem: undefined });
      return;
    }
    publish(knowledgeBaseId, { problem: message });
  }
  schedule(knowledgeBaseId);
}

export function resumeDiaryRun(knowledgeBaseId: string) {
  if (!knowledgeBaseId || pollers.has(knowledgeBaseId)) return;
  const stored = storedRun(knowledgeBaseId);
  if (stored && read(knowledgeBaseId).runId !== stored) publish(knowledgeBaseId, { runId: stored });
  if (read(knowledgeBaseId).runId) schedule(knowledgeBaseId);
}

export function useDiaryRunState(knowledgeBaseId: string): DiaryRunState {
  return useSyncExternalStore(subscribe, () => read(knowledgeBaseId), () => read(knowledgeBaseId));
}

export function diaryInProgress(state: DiaryRunState): boolean {
  return Boolean(state.runId) && (!state.run || !isTerminalRunStatus(state.run.status));
}

export function useDiaryRun(knowledgeBaseId: string, onFinished?: (run: WikiRun) => void) {
  const state = useDiaryRunState(knowledgeBaseId);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const finished = useRef(onFinished);
  useEffect(() => { finished.current = onFinished; });
  // 整理成功后原话已经进了日记，草稿才清空；没成功就留着。
  const seen = useRef<string | undefined>(undefined);
  const done = state.finished;
  useEffect(() => {
    if (!done || seen.current === done.id) return;
    seen.current = done.id;
    finished.current?.(done);
  }, [done]);

  /** 发出去了回 true。没有可用的模型时什么都不发，回 false。 */
  async function start(capture: { id: string; revision: number; text: string; folder: string; diaryDate: string; savedRevision?: number }): Promise<boolean> {
    setStarting(true); setError("");
    try {
      if (!(await diaryModelReadyNow())) return false;
      const next = await api<WikiRun>("/api/runs", { method: "POST", body: JSON.stringify({
        knowledgeBaseId, mode: "read", title: "整理当天日记", sourceModule: "此刻", prompt: "请将原话整理成当天的日记。", displayPrompt: capture.text,
        outputTarget: { kind: "life-record", label: "随手记", originalText: capture.text, diaryDate: capture.diaryDate, diaryTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, folder: capture.folder, captureId: capture.id, captureRevision: capture.savedRevision || capture.revision },
      }) });
      try { localStorage.setItem(`capture.${knowledgeBaseId}.run`, next.id); } catch { /* Without storage the run is still tracked until the page reloads. */ }
      publish(knowledgeBaseId, { runId: next.id, run: next, problem: undefined, finished: undefined, failed: undefined });
      schedule(knowledgeBaseId);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr("发送失败，原话已保留。"));
      throw reason;
    } finally {
      setStarting(false);
    }
  }

  function dismiss() { publish(knowledgeBaseId, { finished: undefined, failed: undefined, problem: undefined }); setError(""); }

  return {
    runId: state.runId,
    run: state.run ?? state.finished ?? state.failed,
    starting,
    error: error || state.problem || (state.failed ? state.failed.error || tr("整理未完成，原话已保留，可以再次发送。") : ""),
    setStarting,
    setError,
    start,
    dismiss,
  };
}
