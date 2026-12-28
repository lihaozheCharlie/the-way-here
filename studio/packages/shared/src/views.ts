import { type PageCategory, type WikiLink, type PageSection, type WikiPageSummary, type WikiPage } from "./content.js";
import { type PersonPhoto } from "./photos.js";

export interface StateSignal {
  id: string;
  name: string;
  kind: string;
  judgment: string;
  observation: string;
  links: WikiLink[];
  score?: number;
  reason?: string;
}

export interface ConversationPrompt {
  /** Explicit author-provided direction tags; never inferred from question wording. */
  directions?: string[];
  id: string;
  title: string;
  question: string;
  currentUnderstanding: string;
  reason: string;
  unknown: string;
  observation?: string;
  links: WikiLink[];
  status: "active" | "paused" | "archived";
  weight: number;
}

export interface TodayView {
  currentStage?: WikiPageSummary;
  currentStages: Array<{
    page: WikiPageSummary;
    range: string;
    focus: string;
    lane: number;
  }>;
  latestLetter?: WikiPageSummary;
  latestEvent?: WikiPageSummary;
  stateSignals: StateSignal[];
  focusCandidates: StateSignal[];
  conversationPrompts: ConversationPrompt[];
  focusPages: WikiPageSummary[];
  recentPages: WikiPageSummary[];
  guidingQuestion?: string;
}

export interface FocusEvidenceEvent {
  date: string;
  label: string;
  excerpt: string;
  kind: "source" | "letter" | "event" | "wiki";
  page: WikiPageSummary;
}

export interface FocusWorkspaceView {
  signal: StateSignal;
  candidates: StateSignal[];
  related: Array<{
    category: PageCategory;
    label: string;
    pages: WikiPageSummary[];
  }>;
  evidenceTimeline: FocusEvidenceEvent[];
  graph: GraphData;
}

export interface TimelineItem {
  id: string;
  title: string;
  kind: "stage" | "event";
  start?: string;
  end?: string;
  excerpt: string;
}

export interface LifeStageView {
  page: WikiPageSummary;
  range: string;
  focus: string;
  lane: number;
  order: number;
  current: boolean;
  representative?: WikiPageSummary;
  relatedEvents: WikiPageSummary[];
  relatedPeople: WikiPageSummary[];
  relatedPlaces: WikiPageSummary[];
  relatedSystems: WikiPageSummary[];
  relatedLetters: WikiPageSummary[];
}

export interface LifeMapView {
  overview?: WikiPageSummary;
  stages: LifeStageView[];
  events: WikiPageSummary[];
}

export interface StructuredCard {
  id: string;
  title: string;
  excerpt: string;
  updatedAt?: string;
  sections: Array<{ heading: string; body: string }>;
}

export interface PersonGroup {
  name: string;
  people: PersonInsight[];
}

export interface PersonInsight extends WikiPageSummary {
  avatarUrl?: string;
  photos?: PersonPhoto[];
  mentionCount: number;
  lastMention?: string;
  relatedStages: WikiPageSummary[];
  relatedRoles: WikiPageSummary[];
  relatedSystems: WikiPageSummary[];
}

export interface RelationshipsView {
  roles: StructuredCard[];
  groups: PersonGroup[];
  totalPeople: number;
}

export interface SectionedPageView {
  page: WikiPage;
  sections: PageSection[];
}

export interface QuoteEntry {
  title: string;
  quote: string;
  source: string;
  identity: string;
  usage: string;
  confirmed: boolean;
}

export interface QuoteGroup {
  title: string;
  entries: QuoteEntry[];
}

export interface QuotesView {
  page: WikiPage;
  groups: QuoteGroup[];
}

export interface GraphData {
  focusId?: string;
  nodes: Array<{ id: string; title: string; category: PageCategory; degree?: number; distance?: number }>;
  links: Array<{ source: string; target: string }>;
}

/** 写这封信的主视角，读自信页元数据：id 是人物库里的人物，name 是不在人物库里的自定义名称。 */
export interface LetterLens {
  id?: string;
  name?: string;
}

export interface LetterViewItem {
  page: WikiPageSummary;
  letterDate: string;
  evidenceFrom?: string;
  evidenceTo?: string;
  evidenceSources?: string[];
  themes: WikiPageSummary[];
  lens?: LetterLens;
}

export interface LetterThread {
  id: string;
  title: string;
  category: PageCategory | "uncategorized";
  letters: string[];
  latestDate: string;
}

export interface LettersView {
  letters: LetterViewItem[];
  threads: LetterThread[];
  years: string[];
}

/** 总览路上每条理解属于哪一类；维度同时用于颜色筛选。 */
export type OverviewItemKind = "line" | "event" | "cycle" | "system" | "model" | "people" | "ask";
export type OverviewDimension = "line" | "cycle" | "system" | "model" | "people" | "ask";

/** 分量的组成部分，加起来再封顶 100。 */
export interface OverviewWeightParts {
  base: number;
  evidence: number;
  recent: number;
  span: number;
  links: number;
  importance: number;
}

export interface OverviewEvidenceRef {
  id?: string;
  title: string;
  date?: string;
  isSource: boolean;
}

export interface OverviewAsk {
  question: string;
  currentUnderstanding: string;
  reason: string;
  unknown: string;
}

export interface OverviewItem {
  id: string;
  pageId?: string;
  relativePath?: string;
  title: string;
  /** 路上的短标签；不改变页面标题。 */
  short: string;
  summary: string;
  /** 页面开头摘录，供演示库的英文覆盖与阅读侧页使用。 */
  excerpt?: string;
  kind: OverviewItemKind;
  dimension: OverviewDimension;
  stageId: string;
  /** 它一路涉及的阶段，按路的前后顺序。 */
  stageIds: string[];
  weight: number;
  weightParts: OverviewWeightParts;
  evidenceCount: number;
  evidence: OverviewEvidenceRef[];
  relatedIds: string[];
  start?: string;
  end?: string;
  latestDate?: string;
  ask?: OverviewAsk;
}

export interface OverviewStage {
  id: string;
  pageId?: string;
  relativePath?: string;
  title: string;
  short: string;
  range: string;
  summary: string;
  excerpt?: string;
  current: boolean;
  lane: number;
  order: number;
}

export interface KnowledgeOverviewView {
  stages: OverviewStage[];
  items: OverviewItem[];
  meta: { pageCount: number; sourceCount: number };
}
