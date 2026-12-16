import { NextResponse } from "next/server";
import { copilotContext, copilotError, readJson } from "@/lib/copilot/api";
import { buildEvent, withCopilot } from "@/lib/copilot/events";
import { confirmUwAnswers, prepareUwAnswers } from "@/lib/copilot/uw-prep";
import { getDealStore } from "@/lib/mock-store";

/** Confirms a draft, optionally edited. Carriers then see it as verified by the deal maker. */
export async function POST(request: Request, { params }: { params: { dealId: string; questionNumber: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const { actor } = context;

  const questionNumber = Number(params.questionNumber);
  if (!Number.isInteger(questionNumber)) return copilotError("Question number must be a whole number.", 400);

  const body = await readJson<{ answer: string }>(request);
  if (body.answer !== undefined && body.answer.trim().length > 2000) {
    return copilotError("Keep the answer under 2,000 characters.", 400);
  }

  let failure: string | null = null;
  const updated = await getDealStore().update(params.dealId, (current) => {
    const result = confirmUwAnswers(current, [questionNumber], actor.email, body.answer);
    if (!result.ok) {
      failure = result.error;
      return undefined;
    }
    const confirmed = prepareUwAnswers(result.deal).find((a) => a.number === questionNumber);
    return withCopilot(
      result.deal,
      {},
      buildEvent(result.deal, actor, "UW_CONFIRM", { questionNumber, edited: confirmed?.edited ?? false }, { answer: confirmed?.answer ?? null, source: confirmed?.source ?? null }),
    );
  });

  if (failure) return copilotError(failure, 400);
  if (!updated) return copilotError(`Deal ${params.dealId} not found.`, 404);
  return NextResponse.json({ answer: prepareUwAnswers(updated).find((a) => a.number === questionNumber) });
}
