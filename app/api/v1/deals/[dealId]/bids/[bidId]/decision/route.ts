import { NextResponse } from "next/server";
import { copilotContext, copilotError, readJson } from "@/lib/copilot/api";
import { compareBids, type BidWeights } from "@/lib/copilot/bid-comparison";
import { buildEvent, withCopilot } from "@/lib/copilot/events";
import { getDealStore } from "@/lib/mock-store";

interface DecisionBody {
  decision: "ACCEPT" | "DECLINE";
  /** Must be true for ACCEPT: set only by the Confirm button on the review screen. */
  confirmed: boolean;
  /** The snapshot the user reviewed; a mismatch means the terms changed underneath them. */
  reviewedSnapshotHash: string;
  reason: string;
  weights: Partial<BidWeights>;
}

/**
 * Hard gate 2 of 2: accept or decline a bid. Acceptance needs an explicit
 * confirmation against the snapshot the user reviewed, and the audit event
 * stores the terms, the weights and the ranking that was on screen.
 */
export async function POST(request: Request, { params }: { params: { dealId: string; bidId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const { actor, deal } = context;

  const body = await readJson<DecisionBody>(request);
  if (body.decision !== "ACCEPT" && body.decision !== "DECLINE") {
    return copilotError("decision must be ACCEPT or DECLINE.", 400);
  }
  const decision = body.decision;

  const bid = deal.bids.find((candidate) => candidate.id === params.bidId);
  if (!bid) return copilotError(`Bid ${params.bidId} not found on this deal.`, 404);
  if (bid.bidStatus !== "Pending") return copilotError(`This bid is already ${bid.bidStatus.toLowerCase()}.`, 409);
  if (deal.bids.some((candidate) => candidate.bidStatus === "Accepted")) {
    return copilotError("Another bid has already been accepted on this deal.", 409);
  }

  if (decision === "ACCEPT") {
    if (body.confirmed !== true) return copilotError("Acceptance must be confirmed on the review screen.", 400);
    if (body.reviewedSnapshotHash !== deal.snapshotHash) {
      return copilotError("The submission changed since you reviewed these terms. Reload and review again.", 409);
    }
  }

  const comparison = compareBids(deal, body.weights);
  const store = getDealStore();
  const updated =
    decision === "ACCEPT"
      ? await store.acceptBid(deal.id, bid.id)
      : await store.updateBidStatus(deal.id, bid.id, "Declined");
  if (!updated) return copilotError(`Deal ${params.dealId} not found.`, 404);

  const audited = await store.update(deal.id, (current) =>
    withCopilot(
      current,
      {},
      buildEvent(
        current,
        actor,
        "BID_DECISION",
        { bidId: bid.id, decision, reason: body.reason?.trim() || null, weights: comparison.weights },
        {
          carrierName: bid.carrierName,
          terms: {
            limitAmount: bid.limitAmount,
            rateOnLinePercent: bid.rateOnLinePercent,
            premiumTotal: bid.premiumTotal,
            underwritingFees: bid.underwritingFees,
            retentionAmount: bid.retentionAmount,
            retentionTrigger: bid.retentionTrigger,
            expenseCap: bid.expenseCap,
            policyExpiration: bid.policyExpiration,
          },
          rankingShown: comparison.columns.map((column) => ({ carrierName: column.carrierName, rank: column.rank, score: column.scores.total })),
        },
      ),
    ),
  );

  return NextResponse.json({ deal: audited ?? updated });
}
