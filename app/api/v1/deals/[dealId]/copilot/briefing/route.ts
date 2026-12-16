import { NextResponse } from "next/server";
import { copilotContext } from "@/lib/copilot/api";
import { buildDealBriefing } from "@/lib/copilot/verification";

/** The deal briefing: what was read, the deal as understood, and what needs a person. */
export async function GET(_request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  return NextResponse.json({ briefing: buildDealBriefing(context.deal) });
}
