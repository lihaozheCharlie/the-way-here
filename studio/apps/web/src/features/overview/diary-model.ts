import type { AgentGlobalSettings, AgentRuntimeDescriptor } from "@the-way-here/shared";
import { api } from "../../api";

/** The server's first step for any run: the preferred runtime is up and offers at least one model. */
export function diaryModelReady(settings: AgentGlobalSettings, runtimes: AgentRuntimeDescriptor[]): boolean {
  const preferred = runtimes.find(runtime => runtime.id === settings.runtimeId);
  return Boolean(preferred?.available && preferred.models.length);
}

/** Asked before a diary run is sent. When the answer itself cannot be read, the run decides, as it did before. */
export async function diaryModelReadyNow(): Promise<boolean> {
  try {
    const settings = await api<AgentGlobalSettings>("/api/agent-settings");
    // 点名要选中的那一种的模型。目录本身不带模型列表（打开应用就要它，不能等谁联网）；
    // 第三方的列表在本机，Codex 的要它联网，只有选了 Codex 的人发任务时才等这一下。
    const runtimes = await api<AgentRuntimeDescriptor[]>(`/api/agent-runtimes?models=${settings.runtimeId}`);
    return diaryModelReady(settings, runtimes);
  } catch { return true; }
}
