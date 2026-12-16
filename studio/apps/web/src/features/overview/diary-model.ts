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
    const [settings, runtimes] = await Promise.all([api<AgentGlobalSettings>("/api/agent-settings"), api<AgentRuntimeDescriptor[]>("/api/agent-runtimes")]);
    return diaryModelReady(settings, runtimes);
  } catch { return true; }
}
