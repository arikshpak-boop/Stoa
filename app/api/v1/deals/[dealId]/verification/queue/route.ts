import { NextResponse } from "next/server";
import { copilotContext } from "@/lib/copilot/api";
import { buildDealBriefing, verificationQueue } from "@/lib/copilot/verification";

/** Extracted fields in review order, each with its confidence band, citation and any decision. */
export async function GET(_request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;

  const queue = verificationQueue(context.deal);
  return NextResponse.json({
    status: context.deal.status,
    briefing: buildDealBriefing(context.deal),
    queue,
    canRelease: queue.every((item) => !item.blocking),
  });
}
