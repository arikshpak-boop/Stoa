import { NextResponse } from "next/server";
import { copilotContext, copilotError } from "@/lib/copilot/api";
import { buildEvent, withCopilot } from "@/lib/copilot/events";
import { confirmUwAnswers, prepareUwAnswers } from "@/lib/copilot/uw-prep";
import { getDealStore } from "@/lib/mock-store";
import { UNDERWRITING_CATEGORIES, type UnderwritingCategory } from "@/lib/underwriting";

/** Confirm every draft in one category. Each answer still gets its own audit event. */
export async function POST(_request: Request, { params }: { params: { dealId: string; category: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const { actor } = context;

  const category = decodeURIComponent(params.category) as UnderwritingCategory;
  if (!UNDERWRITING_CATEGORIES.includes(category)) return copilotError(`Unknown category: ${category}`, 400);

  let failure: string | null = null;
  let confirmedNumbers: number[] = [];
  const updated = await getDealStore().update(params.dealId, (current) => {
    const drafts = prepareUwAnswers(current)
      .filter((a) => a.category === category && a.status === "AI_DRAFT")
      .map((a) => a.number);
    if (drafts.length === 0) {
      failure = "No drafts are waiting in this category.";
      return undefined;
    }
    const result = confirmUwAnswers(current, drafts, actor.email);
    if (!result.ok) {
      failure = result.error;
      return undefined;
    }
    confirmedNumbers = result.confirmed;
    const answers = prepareUwAnswers(result.deal);
    return result.confirmed.reduce((deal, questionNumber) => {
      const confirmed = answers.find((a) => a.number === questionNumber);
      return withCopilot(
        deal,
        {},
        buildEvent(deal, actor, "UW_CONFIRM", { questionNumber, category, edited: false }, { answer: confirmed?.answer ?? null, source: confirmed?.source ?? null }),
      );
    }, result.deal);
  });

  if (failure) return copilotError(failure, 400);
  if (!updated) return copilotError(`Deal ${params.dealId} not found.`, 404);
  return NextResponse.json({ confirmed: confirmedNumbers, answers: prepareUwAnswers(updated) });
}
