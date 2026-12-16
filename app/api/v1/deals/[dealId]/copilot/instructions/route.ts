import { NextResponse } from "next/server";
import { copilotContext, copilotError, readJson } from "@/lib/copilot/api";
import { buildEvent, withCopilot } from "@/lib/copilot/events";
import { copilotStateOf, type CopilotInstructions } from "@/lib/copilot/types";
import { getDealStore } from "@/lib/mock-store";

interface InstructionsBody {
  text: string;
  maxWords: number | null;
}

export async function GET(_request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  return NextResponse.json({ instructions: copilotStateOf(context.deal).instructions });
}

/** Deal-level steering. Each save bumps the version recorded on later events. */
export async function PUT(request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const { actor } = context;

  const body = await readJson<InstructionsBody>(request);
  const text = (body.text ?? "").trim();
  if (text.length > 600) return copilotError("Keep instructions under 600 characters.", 400);

  let maxWords: number | null = null;
  if (body.maxWords !== null && body.maxWords !== undefined) {
    if (typeof body.maxWords !== "number" || !Number.isInteger(body.maxWords) || body.maxWords < 10 || body.maxWords > 400) {
      return copilotError("maxWords must be a whole number from 10 to 400, or null.", 400);
    }
    maxWords = body.maxWords;
  }

  const updated = await getDealStore().update(params.dealId, (current) => {
    const instructions: CopilotInstructions = {
      text,
      maxWords,
      version: copilotStateOf(current).instructions.version + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: actor.email,
    };
    const next = withCopilot(current, { instructions });
    return withCopilot(next, {}, buildEvent(next, actor, "INSTRUCTIONS", { text, maxWords }, { version: instructions.version }));
  });

  if (!updated) return copilotError(`Deal ${params.dealId} not found.`, 404);
  return NextResponse.json({ instructions: copilotStateOf(updated).instructions });
}
