import { NextResponse } from "next/server";
import { copilotContext, copilotError } from "@/lib/copilot/api";
import { buildEvent, withCopilot } from "@/lib/copilot/events";
import { ensureReferredOpenQuestions, prepareUwAnswers, summarizeUwPrep } from "@/lib/copilot/uw-prep";
import { getDealStore } from "@/lib/mock-store";

export async function GET(_request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const answers = prepareUwAnswers(context.deal);
  return NextResponse.json({ answers, summary: summarizeUwPrep(answers) });
}

/**
 * Re-run call prep. The first run happens when the submission is created or
 * released; this is the manual re-run after new documents or steering.
 */
export async function POST(_request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const { actor } = context;

  const updated = await getDealStore().update(params.dealId, (current) => {
    const ensured = ensureReferredOpenQuestions(current);
    const next = ensured?.deal ?? current;
    const summary = summarizeUwPrep(prepareUwAnswers(next));
    return withCopilot(
      next,
      {},
      buildEvent(next, actor, "UW_PREP", {}, { ...summary, openQuestionsCreated: ensured?.created.length ?? 0 }),
    );
  });

  if (!updated) return copilotError(`Deal ${params.dealId} not found.`, 404);
  const answers = prepareUwAnswers(updated);
  return NextResponse.json({ answers, summary: summarizeUwPrep(answers) });
}
