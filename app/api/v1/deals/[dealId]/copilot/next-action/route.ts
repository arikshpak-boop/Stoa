import { NextResponse } from "next/server";
import { copilotContext } from "@/lib/copilot/api";
import { nextBestAction } from "@/lib/copilot/next-action";

export async function GET(_request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  return NextResponse.json({ nextAction: nextBestAction(context.deal) });
}
