import { NextResponse } from "next/server";
import { copilotContext } from "@/lib/copilot/api";
import { compareBids } from "@/lib/copilot/bid-comparison";

function weight(value: string | null): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

/** The normalized bid matrix, ranking and summary for the given weights. */
export async function GET(request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;

  const query = new URL(request.url).searchParams;
  const comparison = compareBids(context.deal, {
    price: weight(query.get("price")),
    retention: weight(query.get("retention")),
    coverage: weight(query.get("coverage")),
  });
  return NextResponse.json({ comparison, snapshotHash: context.deal.snapshotHash, version: context.deal.version });
}
