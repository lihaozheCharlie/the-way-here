import { useCallback, useMemo, useState } from "react";
import type { SourceImportBatch, TodayView, WikiRun } from "@the-way-here/shared";
import { readPreference, writePreference } from "../../shared/preference-storage";
import { useApi } from "../../shared/use-api";
import { talkingQuestions, type TalkingQuestion } from "./talking-questions";
import type { OpenContextAgentRequest } from "../collaboration/model";
import { tr } from "../../shared/i18n";

export type TopicStatus = "built" | "paused" | "closed";

export type TalkTopic = { id: string; title: string; question?: TalkingQuestion; latest?: WikiRun; turns: WikiRun[]; status?: TopicStatus };

/** 每个话题聊过的轮次：同一话题号下的对话，不算事后建议和「收入 Wiki」的构建。 */
export function topicTurns(runs: WikiRun[] | undefined, libraryId: string | null | undefined): Map<string, WikiRun[]> {
  const turns = new Map<string, WikiRun[]>();
  for (const run of runs ?? []) {
    if (libraryId && run.knowledgeBaseId !== libraryId) continue;
    if (!run.contextTopicId || run.suggestionForRunId || run.conversationBuildRunIds) continue;
    turns.set(run.contextTopicId, [...(turns.get(run.contextTopicId) ?? []), run]);
  }
  return turns;
}

function topicStatus(id: string, turns: Map<string, WikiRun[]>, built: Set<string>, closedIds: string[]): TopicStatus | undefined {
  const mine = turns.get(id);
  if (mine?.length) return mine.every((turn) => built.has(turn.id)) ? "built" : "paused";
  return closedIds.includes(id) ? "closed" : undefined;
}

/** 「值得聊聊」要用的全部材料：眼下的问题、每个话题聊了几轮、聊过或收起过的话题。 */
export function useTalkTopics(revision: number, libraryId: string | null | undefined) {
  const { data: today, loading, error } = useApi<TodayView>("/api/views/today", revision);
  const { data: batches } = useApi<SourceImportBatch[]>("/api/imports", revision);
  const { data: runs } = useApi<WikiRun[]>("/api/runs", revision);
  const storageKey = `the-way-here.closed-topics.${libraryId ?? "default"}`;
  const [closedByLibrary, setClosedByLibrary] = useState<Record<string, string[]>>({});
  const closedIds = useMemo(() => {
    if (closedByLibrary[storageKey]) return closedByLibrary[storageKey]!;
    try {
      const stored = JSON.parse(readPreference(storageKey) || "[]");
      return Array.isArray(stored) ? stored : [];
    } catch { return []; }
  }, [storageKey, closedByLibrary]);
  const saveClosed = useCallback((ids: string[]) => {
    setClosedByLibrary((current) => ({ ...current, [storageKey]: ids }));
    writePreference(storageKey, JSON.stringify(ids));
  }, [storageKey]);

  const questions = useMemo(() => (today ? talkingQuestions(today, batches?.find((batch) => batch.journey)?.journey) : []), [today, batches]);
  const turns = useMemo(() => topicTurns(runs, libraryId), [runs, libraryId]);
  const { open, history } = useMemo(() => {
    const built = new Set((runs ?? []).filter((run) => run.status === "completed").flatMap((run) => run.conversationBuildRunIds ?? []));
    const known = new Map(questions.map((question) => [question.id, question] as const));
    const past = [...new Set([...turns.keys(), ...closedIds])].map((id): TalkTopic => {
      const mine = turns.get(id) ?? [];
      const original = mine.at(-1);
      const question = known.get(id);
      return { id, question, turns: mine, latest: mine[0], status: topicStatus(id, turns, built, closedIds), title: question?.question ?? original?.title.replace(/^处理：/, "") ?? id };
    }).filter((topic) => topic.question || topic.latest);
    return {
      open: questions.filter((question) => !closedIds.includes(question.id)).map((question): TalkTopic => ({ id: question.id, question, title: question.question, turns: turns.get(question.id) ?? [], latest: turns.get(question.id)?.[0], status: topicStatus(question.id, turns, built, closedIds) })),
      history: past,
    };
  }, [questions, turns, closedIds, runs]);

  return {
    questions, open, history, loading, error,
    isClosed: (id: string) => closedIds.includes(id),
    close: (id: string) => saveClosed(closedIds.includes(id) ? closedIds : [...closedIds, id]),
    reopen: (id: string) => saveClosed(closedIds.filter((item) => item !== id)),
  };
}

/** 按用户说的方向拟出来的开放问题。不靠模型，只是几个固定的问法；刷新页面也还能接上，所以留在这个标签页里。 */
export type GeneratedTopic = { id: string; direction: string; question: string };

const generatedKey = (libraryId: string | null) => `the-way-here.generated-topics.${libraryId ?? "default"}`;

const directionQuestions = [
  (topic: string) => tr("如果要跟一个完全不了解「${topic}」的人讲清楚，你会先说哪一件具体的事？", { topic }),
  (topic: string) => tr("关于「${topic}」，有没有一个细节，你一直没有和身边人说过？", { topic }),
  (topic: string) => tr("现在回头看「${topic}」，你会想对当时的自己说什么？", { topic }),
  (topic: string) => tr("「${topic}」里有没有一个人，你至今还想再联系一次？", { topic }),
  (topic: string) => tr("如果只能留下一段和「${topic}」有关的记忆，你会选哪一段？", { topic }),
];

export function generateTopics(libraryId: string | null, direction: string, count = 4): GeneratedTopic[] {
  const topics = directionQuestions.slice(0, count).map((make, id): GeneratedTopic => ({ id: `direction-${Date.now().toString(36)}-${id}`, direction, question: make(direction) }));
  const kept = [...topics, ...readGeneratedTopics(libraryId)].slice(0, 24);
  try { sessionStorage.setItem(generatedKey(libraryId), JSON.stringify(kept)); } catch { /* Without storage the topic lives as long as the tab's history state. */ }
  return topics;
}

export function readGeneratedTopics(libraryId: string | null): GeneratedTopic[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(generatedKey(libraryId)) || "[]");
    return Array.isArray(value) ? value.filter((item): item is GeneratedTopic => typeof item?.id === "string" && typeof item.direction === "string" && typeof item.question === "string") : [];
  } catch { return []; }
}

/** 从一个拟出来的问题开始聊：只读，不让它改任何东西。 */
export function generatedRequest(topic: GeneratedTopic): OpenContextAgentRequest {
  return {
    prompt: `我想聊聊「${topic.direction}」。请先从这个问题开始问我：${topic.question}。不要预设我有过什么经历。`,
    displayPrompt: `从「${topic.direction}」开始聊`,
    mode: "read",
    lockMode: true,
    autoSubmit: true,
  };
}
