import type { DreamBranch, DreamDraft, DreamStoryBibleEntry } from "@the-way-here/life-views";
import type { DreamFinding, DreamGroundFact } from "@the-way-here/shared";
import type { buildDreamEvidence } from "@the-way-here/wiki-core";
import type { StoredDream } from "../../modules/dreams/dream-store.js";

export type Evidence = ReturnType<typeof buildDreamEvidence>;
export interface BranchAnalysis {
  draft: DreamDraft;
  verified: DreamFinding;
  checks: Record<string, DreamFinding>;
  stoppingFinding?: DreamFinding;
}
export type BranchResult = { branch: DreamBranch; analysis?: BranchAnalysis; error?: string };

export interface DreamInputs {
  protocolVersion?: 2;
  fingerprint: string;
  instructions: string;
  sourceIds: Record<string, string>;
  sourceDates?: Record<string, string>;
  postDecisionEvidence?: boolean;
  decisionDigest: string;
  reviewDigest: string;
  readerDigest: string;
}

export interface Context {
  state: StoredDream;
  decision: Evidence["decision"];
  review: Evidence["review"];
  inputs: DreamInputs;
  signal: AbortSignal;
  groundedFacts?: DreamGroundFact[];
  storyBible?: DreamStoryBibleEntry[];
}
