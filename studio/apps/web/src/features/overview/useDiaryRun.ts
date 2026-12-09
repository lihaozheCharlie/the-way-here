import { isTerminalRunStatus, type WikiRun } from "@the-way-here/shared";
import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { tr } from "../../shared/i18n";

function storedRun(key: string, legacyKey: string): string {
  try { return localStorage.getItem(`${key}.run`) || localStorage.getItem(`${legacyKey}.run`) || ""; } catch { return ""; }
}

function forgetRun(key: string, legacyKey: string) {
  try { localStorage.removeItem(`${key}.run`); localStorage.removeItem(`${legacyKey}.run`); } catch { /* The page still tracks the run for this session. */ }
}

/** 整理完的那一篇留到用户说「再记一笔」为止，中途翻去别的页再回来还能看到结果。 */
const finishedRuns = new Map<string, WikiRun>();

/** 「整理成日记」的后台任务：发起、轮询到结束。任务号留在本机，换页或刷新后还能接着看。 */
export function useDiaryRun(knowledgeBaseId: string, key: string, legacyKey: string, onFinished?: (run: WikiRun) => void) {
  const [runId, setRunId] = useState(() => storedRun(key, legacyKey));
  const [run, setRun] = useState<WikiRun | undefined>(() => finishedRuns.get(knowledgeBaseId));
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const finished = useRef(onFinished);
  useEffect(() => { finished.current = onFinished; });

  useEffect(() => {
    if (!runId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await api<WikiRun>(`/api/runs/${encodeURIComponent(runId)}`);
        if (!active) return;
        if (next.knowledgeBaseId !== knowledgeBaseId || next.outputTarget?.kind !== "life-record") throw new Error(tr("记录任务与当前知识库不一致"));
        setRun(next); setError("");
        if (isTerminalRunStatus(next.status)) {
          forgetRun(key, legacyKey);
          setRunId("");
          if (next.status === "completed" && next.result?.outputPageId) {
            finishedRuns.set(knowledgeBaseId, next);
            finished.current?.(next);
          } else setError(next.error || tr("整理未完成，原话已保留，可以再次发送。"));
          return;
        }
      } catch (reason) {
        if (active) {
          const message = reason instanceof Error ? reason.message : tr("暂时无法获取进度，正在重试…");
          setError(message);
          if (message.includes("任务不存在") || message.includes("不一致")) { forgetRun(key, legacyKey); setRunId(""); return; }
        }
      }
      if (active) timer = setTimeout(() => void refresh(), 1500);
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [runId, key, legacyKey, knowledgeBaseId]);

  async function start(capture: { id: string; revision: number; text: string; folder: string; diaryDate: string; savedRevision?: number }) {
    const next = await api<WikiRun>("/api/runs", { method: "POST", body: JSON.stringify({
      knowledgeBaseId, mode: "read", title: "整理当天日记", sourceModule: "此刻", prompt: "请将原话整理成当天的日记。", displayPrompt: capture.text,
      outputTarget: { kind: "life-record", label: "随手记", originalText: capture.text, diaryDate: capture.diaryDate, diaryTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, folder: capture.folder, captureId: capture.id, captureRevision: capture.savedRevision || capture.revision },
    }) });
    finishedRuns.delete(knowledgeBaseId);
    try { localStorage.setItem(`${key}.run`, next.id); } catch { /* Without storage the run is still tracked until the page reloads. */ }
    setRunId(next.id); setRun(next); setError("");
    return next;
  }

  /** 看完结果之后放下它。 */
  function dismiss() { finishedRuns.delete(knowledgeBaseId); setRun(undefined); setError(""); }

  return { runId, run, starting, error, setStarting, setError, start, dismiss };
}
