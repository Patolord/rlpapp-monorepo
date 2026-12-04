/**
 * finish_check: the exit of the last phase of a pass. The check does not end because the model
 * says so, nor because the review happened to run: it ends when this tool takes the closing,
 * which it does only when every gap of the review is gone or left with a reason a person can
 * check (closing.ts says which gaps a reason can settle). What it stores on the takeoff is what
 * the person reviewing the suggestions sees afterwards.
 */
import { str } from "./args";
import { canJustify, type Justification, settleReview } from "./closing";
import type { CoverageGap } from "./coverage";
import { reviewTakeoffNow } from "./reviewTool";
import { type AgentTool, json, ToolError } from "./toolTypes";
import { commitWithViews } from "./viewLog";
import { finishPass, nextStep, workflowStatus } from "./workflow";

/** The justifications of finish_check, checked one by one; none when left out. */
function justificationsOf(args: Record<string, unknown>): Justification[] {
  const raw = args.justifications;
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new ToolError('"justifications" must be a list.');
  return raw.map((entry, i) => {
    const e = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const gap = typeof e.gap === "string" ? e.gap.trim() : "";
    if (!gap) {
      throw new ToolError(
        `justifications[${i}] needs "gap": the key of the gap, as review_takeoff gives it.`,
      );
    }
    const reason = typeof e.reason === "string" ? e.reason.trim() : "";
    if (!reason) {
      throw new ToolError(
        `justifications[${i}] needs "reason": why the gap "${gap}" is left, in Portuguese.`,
      );
    }
    return { gap, reason };
  });
}

/** A gap still open, as the refusal lists it: its key, whether a reason can settle it, the gap. */
function openLine(gap: CoverageGap): string {
  const regions = gap.regions ? ` Regions: ${JSON.stringify(gap.regions)}` : "";
  const way = canJustify(gap.kind) ? "fix it or justify it" : "must be fixed";
  return `[${gap.key}] ${way}: ${gap.message}${regions}`;
}

export const finishCheck: AgentTool = {
  name: "finish_check",
  title: "Fechar a conferência",
  description:
    'Close the check and, with it, the pass: nothing else ends the checking phase. It runs the same review as review_takeoff on the takeoff as it is now, and takes the closing only when every gap that review lists is either gone or justified here. report is the final report in Portuguese, the one the estimator reads. justifications has one entry per gap you leave open on purpose: gap is its key, exactly as review_takeoff gives it, and reason is a short explanation in Portuguese that the estimator can check against the drawing ("A prancha não mostra a linha frigorígena desta evaporadora: sobe para o pavimento superior, fora desta folha"). Only what depends on the drawing or on a choice can be justified: equipment with no run near it, a line off the catalog, lines on no discipline tab, markings outside every location. The rest has to be fixed: a part of a page never seen at a readable zoom (look at it), anything about the inventory (mark what is missing, correct the count, or give the entry its note with update_inventory), a length on a page without a scale. The call is refused, listing what is still open, when a gap is neither fixed nor justified, when a justification names a gap the review does not list (do not justify what you fixed, and do not invent keys) and when it justifies what has to be fixed. Once it is accepted, the report and each reason are kept with the takeoff and the reasons are shown to the person who reviews your suggestions. Only for a pass (get_workflow says started: true) whose plan was approved.',
  inputSchema: {
    type: "object",
    properties: {
      report: {
        type: "string",
        description:
          "The final report, in Portuguese: per drawing and page what is marked, each scale and how it was verified, every off-catalog line and why, what the check corrected, and the doubts left for the user.",
      },
      justifications: {
        type: "array",
        description: "The gaps of the review left open on purpose, each with its reason.",
        items: {
          type: "object",
          properties: {
            gap: {
              type: "string",
              description: 'The key of the gap, as review_takeoff lists it ("off_catalog:1x2y3z").',
            },
            reason: {
              type: "string",
              description: "Why it is left, in Portuguese, in a line or two.",
            },
          },
          required: ["gap", "reason"],
        },
      },
    },
    required: ["report"],
  },
  readOnly: false,
  async run(args, ctx) {
    const report = str(args, "report");
    const justifications = justificationsOf(args);
    const reviewed = ctx.project();
    const status = workflowStatus(reviewed);
    if (!status) {
      throw new ToolError(
        "No pass is under way, so there is none to close (see get_workflow). After a small request, just report to the user.",
      );
    }
    if (status.phase === "reading" || status.phase === "planning") {
      throw new ToolError(
        `The pass has no approved plan yet, so there is nothing to check. ${nextStep(status)}`,
      );
    }
    const review = await reviewTakeoffNow(ctx);
    const verdict = settleReview(review.gaps, justifications);
    if (verdict.refused.length > 0 || verdict.open.length > 0) {
      const lines = [
        "The check cannot be closed yet.",
        ...(verdict.refused.length > 0
          ? [`Justifications refused:\n- ${verdict.refused.join("\n- ")}`]
          : []),
        ...(verdict.open.length > 0
          ? [`Still open (${verdict.open.length}):\n- ${verdict.open.map(openLine).join("\n- ")}`]
          : []),
        "Fix what is open, pass a justification (the key and a reason in Portuguese) for each gap you leave that can be justified, and call finish_check again.",
      ];
      throw new ToolError(lines.join("\n"));
    }
    const now = Date.now();
    // with the pictures the audit took, so a reload after the closing still knows what was read
    commitWithViews(ctx, (p) => {
      // the review held for the takeoff as it was: a change made meanwhile was not reviewed
      if (p !== reviewed) {
        throw new ToolError(
          "The takeoff changed while the check was being closed. Call finish_check again.",
        );
      }
      return finishPass(p, now, { report, justified: verdict.justified });
    });
    const closing = ctx.project().aiWorkflow?.closing;
    const left = closing?.justified.length ?? 0;
    ctx.notify(
      left > 0
        ? `IA: conferência fechada, com ${left} ${left === 1 ? "pendência justificada" : "pendências justificadas"}`
        : "IA: conferência fechada",
    );
    return json({
      finished: true,
      finished_at: new Date(now).toISOString(),
      report: closing?.report ?? report,
      justified: closing?.justified ?? [],
      pending_suggestions: review.pending_suggestions,
      note: "The pass is closed. End your turn now: give the user this same report as your message, in Portuguese.",
    });
  },
};
