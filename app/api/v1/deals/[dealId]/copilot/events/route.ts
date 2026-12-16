import { NextResponse } from "next/server";
import { copilotContext } from "@/lib/copilot/api";
import { copilotStateOf } from "@/lib/copilot/types";

/** The copilot audit trail for a deal, newest first. */
export async function GET(request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;

  const type = new URL(request.url).searchParams.get("type");
  const events = [...copilotStateOf(context.deal).events]
    .reverse()
    .filter((event) => !type || event.type === type);
  return NextResponse.json({ count: events.length, events });
}
