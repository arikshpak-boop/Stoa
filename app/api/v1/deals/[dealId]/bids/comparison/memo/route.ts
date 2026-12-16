import { NextResponse } from "next/server";
import { copilotContext, copilotError, readJson } from "@/lib/copilot/api";
import { buildClientMemo, compareBids, type BidWeights } from "@/lib/copilot/bid-comparison";
import { buildEvent, withCopilot } from "@/lib/copilot/events";
import { getServerSession } from "@/lib/get-session";
import { getDealStore } from "@/lib/mock-store";

/** Drafts the client recommendation memo. A private draft: nothing is sent anywhere. */
export async function POST(request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const { actor, deal } = context;

  if (deal.bids.length === 0) return copilotError("There are no bids to write a memo about yet.", 409);

  const body = await readJson<{ weights: Partial<BidWeights> }>(request);
  const comparison = compareBids(deal, body.weights);
  const memo = buildClientMemo(deal, comparison, {
    preparedBy: actor.email,
    organizationName: getServerSession()?.organizationName ?? deal.organizationName,
    date: new Date().toISOString().slice(0, 10),
  });

  await getDealStore().update(deal.id, (current) =>
    withCopilot(
      current,
      {},
      buildEvent(current, actor, "BID_MEMO", { weights: comparison.weights }, { recommendedBidId: comparison.recommendedBidId, characters: memo.length }),
    ),
  );

  return NextResponse.json({ memo, comparison });
}
