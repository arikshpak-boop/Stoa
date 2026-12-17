import { NextResponse } from "next/server";
import { copilotContext, copilotError } from "@/lib/copilot/api";
import { buildEvent, withCopilot } from "@/lib/copilot/events";
import { getDealStore } from "@/lib/mock-store";

/** Releases a draft submission to carriers. An explicit deal maker action, recorded in the audit trail. */
export async function POST(_request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const { actor, deal } = context;

  if (deal.status !== "Draft") {
    return copilotError("This deal has already been released to carriers.", 409);
  }

  const updated = await getDealStore().update(deal.id, (current) => {
    const released = { ...current, status: "Submitted" as const };
    return withCopilot(
      released,
      {},
      buildEvent(released, actor, "VERIFICATION_SUBMIT", {}, { released: true, version: released.version }),
    );
  });

  return NextResponse.json({ deal: updated });
}
