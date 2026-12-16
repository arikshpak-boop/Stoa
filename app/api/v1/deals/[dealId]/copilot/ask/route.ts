import { NextResponse } from "next/server";
import { askDataRoom, suggestedQuestions, type RefineAction } from "@/lib/copilot/ask";
import { copilotContext, copilotError, readJson } from "@/lib/copilot/api";
import { buildEvent, withCopilot } from "@/lib/copilot/events";
import type { CopilotScreen } from "@/lib/copilot/types";
import { getDealStore } from "@/lib/mock-store";

interface AskBody {
  question: string;
  screen: CopilotScreen;
  refine: RefineAction;
}

const SCREENS: readonly CopilotScreen[] = ["overview", "documents", "risk", "underwriting-call", "bids"];
const REFINES: readonly RefineAction[] = ["SHORTEN", "DETAIL", "REGENERATE"];

function screenOf(value: unknown): CopilotScreen {
  return SCREENS.includes(value as CopilotScreen) ? (value as CopilotScreen) : "overview";
}

/** Suggested questions for the screen the user is on. */
export async function GET(request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const screen = screenOf(new URL(request.url).searchParams.get("screen"));
  return NextResponse.json({ screen, suggestions: suggestedQuestions(context.deal, screen) });
}

/**
 * Ask the data room. Returns cited statements, or NO_SOURCE with no
 * generated text. A `refine` value re-runs an earlier question and is
 * logged as its own event, so the earlier output stays in the trail.
 */
export async function POST(request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const { actor, deal } = context;

  const body = await readJson<AskBody>(request);
  const question = body.question?.trim();
  if (!question) return copilotError("'question' is required.", 400);
  if (question.length > 500) return copilotError("Keep the question under 500 characters.", 400);

  const screen = screenOf(body.screen);
  const refine = REFINES.includes(body.refine as RefineAction) ? (body.refine as RefineAction) : undefined;
  const result = askDataRoom(deal, question, { screen, refine });

  let eventId: string | null = null;
  await getDealStore().update(deal.id, (current) => {
    const event = buildEvent(
      current,
      actor,
      refine ? "REFINE" : "ASK",
      { question, screen, refine: refine ?? null },
      {
        statements: result.statements.map((s) => ({ passageId: s.passageId, text: s.text })),
        retrievedPassageIds: result.retrievedPassageIds,
        suggestedDocumentType: result.suggestedDocumentType,
      },
      result.status,
    );
    eventId = event.eventId;
    return withCopilot(current, {}, event);
  });

  return NextResponse.json({ ...result, eventId });
}
