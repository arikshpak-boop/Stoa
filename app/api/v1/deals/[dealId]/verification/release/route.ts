import { NextResponse } from "next/server";
import { copilotContext, copilotError } from "@/lib/copilot/api";
import { buildEvent, withCopilot } from "@/lib/copilot/events";
import { ensureReferredOpenQuestions } from "@/lib/copilot/uw-prep";
import { submissionBlockers } from "@/lib/copilot/verification";
import { getDealStore } from "@/lib/mock-store";

/**
 * Hard gate 1 of 2: release a draft submission to carriers. Refused while
 * any field is unresolved; the refusal itself is recorded.
 */
export async function POST(_request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const { actor, deal } = context;
  const store = getDealStore();

  const blockers = submissionBlockers(deal);
  if (blockers.length > 0) {
    const fields = blockers.map((item) => item.label);
    await store.update(deal.id, (current) =>
      withCopilot(current, {}, buildEvent(current, actor, "VERIFICATION_SUBMIT", {}, { blockedBy: fields }, "BLOCKED")),
    );
    return copilotError(`Resolve these fields before releasing to carriers: ${fields.join(", ")}.`, 409);
  }

  if (deal.status !== "Draft") {
    return copilotError("This deal has already been released to carriers.", 409);
  }

  const updated = await store.update(deal.id, (current) => {
    const released = { ...current, status: "Submitted" as const };
    // Release is the moment the snapshot goes live, so call prep runs here.
    const prepared = ensureReferredOpenQuestions(released)?.deal ?? released;
    return withCopilot(
      prepared,
      {},
      buildEvent(prepared, actor, "VERIFICATION_SUBMIT", {}, { released: true, version: prepared.version }),
    );
  });

  return NextResponse.json({ deal: updated });
}
