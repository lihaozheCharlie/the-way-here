import { type AgentRuntimeConfig, type AgentRuntimeDescriptor } from "./agents.js";

export const EXTERNAL_SOURCE_FOLDER = "外部来源";
/** The iCloud container the iPhone app reads. Under `Mobile Documents` its folder name replaces each dot with a tilde. */
export const IPHONE_ICLOUD_CONTAINER = "iCloud.com.thewayhere.shared";

export interface SourceConnection {
  id: string;
  name: string;
  path: string;
  autoBuild: boolean;
  aiWritable?: boolean;
}

export interface VaultConfig {
  sourceConnections?: SourceConnection[];
  /** Whether records the iPhone saves are built as they arrive. Absent means yes; only a deliberate choice is stored. */
  phoneCaptureAutoBuild?: boolean;
  version: number;
  name: string;
  knowledgeBaseId: string;
  knowledgeBases: Array<{
    id: string;
    name: string;
    description?: string;
  }>;
  adapter: string;
  /**
   * Content layer root. `paths.wiki` / `paths.sources` (and the derived
   * predictions directory) resolve against this root; when absent they
   * resolve against the workspace root. App resources such as
   * `paths.skills` always stay inside the workspace.
   */
  storage?: { contentRoot: string };
  paths: {
    wiki: string;
    sources: string;
    skills: string;
    tools: string;
    agentInstructions: string;
  };
  views: Record<string, boolean>;
  agents: AgentRuntimeConfig;
  validation: {
    commands: string[][];
  };
}

export interface VaultInfo {
  /** First known AI interaction, persisted per personal space. */
  companionshipStartedAt?: string;
  /** Ids of knowledge bases whose content lives outside the workspace, for example in
   * a synced folder that other devices open too. Their files are never deleted from here. */
  externalKnowledgeBases?: string[];
  /** Files of the open library that are not readable on this device yet, for example
   * because a synced folder is still downloading them. */
  unavailableFiles?: number;
  /** Copies a sync service left beside a file two devices changed. Reading is fine;
   * the person has to decide which copy to keep. */
  syncConflicts?: number;
  name: string;
  root: string;
  knowledgeBaseId: string;
  knowledgeBases: VaultConfig["knowledgeBases"];
  adapter: string;
  pageCount: number;
  sourceCount: number;
  lastIndexedAt: string;
  categories: Record<string, number>;
  agentAvailable: boolean;
  runtimes: AgentRuntimeDescriptor[];
}
