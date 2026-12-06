import type { DreamPlan, DreamReview } from "@the-way-here/life-views";
import type { DreamCitation, DreamFinding, DreamReport } from "@the-way-here/shared";
import { dreamGroundPageId, dreamStoryBiblePageId } from "@the-way-here/wiki-core";
import type { BranchResult, Context } from "./dream-types.js";

export const unavailableReview: DreamFinding = { text: "入梦点之后缺少可核对的记录。", verdict: "unknown", evidence: [] };

export function buildDreamReport(context: Context, plan: DreamPlan, results: BranchResult[], review: DreamReview): DreamReport {
  const hasPostEvidence = context.inputs.postDecisionEvidence !== false;
  const dated = (citation: DreamCitation): DreamCitation => ({ ...citation, date: context.inputs.sourceDates?.[citation.pageId] });
  const checked = (finding: DreamFinding): DreamFinding => ({ ...finding, evidence: finding.evidence.map(dated) });
  const source = (citation: DreamCitation): DreamCitation[] => {
    if (citation.pageId === dreamGroundPageId && context.groundedFacts) {
      return context.groundedFacts[citation.line - 1]?.evidence.map(dated) ?? [];
    }
    // The story bible is a setting the plan chose, not source evidence.
    if (citation.pageId === dreamStoryBiblePageId) return [];
    return [dated({ ...citation, pageId: context.inputs.sourceIds[citation.pageId] ?? citation.pageId })];
  };
  const verified = hasPostEvidence && review.reviews.some(branch => branch.claims.some(claim => claim.verdict !== "unknown"));
  const outcomes = results.flatMap(({ analysis }) => analysis?.draft.outcome ? [analysis.draft.outcome] : []);
  return {
    decision: plan.decision, summary: review.summary || outcomes.join("\n\n"),
    verification: verified ? "reviewed" : "unreviewed",
    actualPath: hasPostEvidence ? checked(review.actualPath) : unavailableReview,
    actualTimeline: hasPostEvidence ? review.actualTimeline?.map(entry => ({ ...entry, finding: checked(entry.finding) })) : undefined,
    comparison: verified ? review.comparison : undefined, unchanged: verified ? review.unchanged : undefined,
    changed: verified ? review.changed : undefined, takeaways: verified ? review.takeaways : undefined,
    backtest: hasPostEvidence ? review.backtest?.map(item => ({ ...item, review: checked(item.review) })) : undefined,
    groundedFacts: context.groundedFacts, branchLimitReason: plan.branchLimitReason,
    branches: results.map(({ branch, analysis, error }) => {
      const claims = review.reviews.find(item => item.branchId === branch.id)?.claims;
      return {
        id: branch.id, title: branch.title, intervention: branch.intervention,
        status: claims?.length ? "reviewed" : "incomplete",
        timeline: claims ? analysis!.draft.timeline.map((entry, i) => ({
          ...entry, basis: entry.basis.flatMap(source), review: hasPostEvidence ? checked(claims[i]!) : unavailableReview,
        })) : [],
        stoppingFinding: analysis?.stoppingFinding && {
          ...analysis.stoppingFinding, evidence: analysis.stoppingFinding.evidence.flatMap(source),
        },
        gaps: analysis?.draft.gaps ?? [error || "分支缺少经过验证的依据"],
      };
    }),
  };
}
