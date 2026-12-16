"use client";

import { Check, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { formatCurrency } from "@/lib/premium";
import { BidDecisionDialog, type BidDecisionTerms } from "@/components/copilot/BidDecisionDialog";
import type { Bid } from "@/lib/types";

const BID_STATUS_VARIANT: Record<Bid["bidStatus"], "muted" | "success" | "destructive"> = {
  Pending: "muted",
  Accepted: "success",
  Declined: "destructive",
};

interface BidsActionsTableProps {
  dealId: string;
  bids: Bid[];
  currency: string;
  snapshotHash: string;
  version: number;
}

function termsOf(bid: Bid): BidDecisionTerms {
  return {
    bidId: bid.id,
    carrierName: bid.carrierName,
    limitAmount: bid.limitAmount,
    limitPercentOfEv: bid.limitPercentOfEv,
    rateOnLinePercent: bid.rateOnLinePercent,
    grossPremium: bid.premiumTotal,
    underwritingFees: bid.underwritingFees,
    retentionAmount: bid.retentionAmount,
    retentionTrigger: bid.retentionTrigger,
    expenseCap: bid.expenseCap,
    policyExpiration: bid.policyExpiration,
    exclusionCount:
      (bid.requestedExclusions ?? []).length + (bid.libraryExclusions ?? []).length + (bid.customExclusions ?? []).length,
  };
}

/**
 * Accept and Decline open a review screen rather than acting on the click:
 * the deal maker sees the full terms and confirms once, and the decision is
 * written to the audit trail.
 */
export function BidsActionsTable({ dealId, bids, currency, snapshotHash, version }: BidsActionsTableProps) {
  const hasAcceptedBid = bids.some((bid) => bid.bidStatus === "Accepted");

  return (
    <div className="rounded-lg border border-border bg-white">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Carrier</TableHead>
            <TableHead>Limit</TableHead>
            <TableHead>Retention</TableHead>
            <TableHead>RoL</TableHead>
            <TableHead>Premium</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {bids.map((bid) => (
            <TableRow key={bid.id}>
              <TableCell className="font-medium text-primary">{bid.carrierName}</TableCell>
              <TableCell>
                {formatCurrency(bid.limitAmount, currency)}{" "}
                <span className="text-xs text-muted-foreground">({bid.limitPercentOfEv}% EV)</span>
              </TableCell>
              <TableCell>
                {formatCurrency(bid.retentionAmount, currency)}{" "}
                <span className="text-xs text-muted-foreground">({bid.retentionTrigger})</span>
              </TableCell>
              <TableCell>{bid.rateOnLinePercent}%</TableCell>
              <TableCell className="font-medium text-primary">{formatCurrency(bid.premiumTotal, currency)}</TableCell>
              <TableCell>
                <Badge variant={BID_STATUS_VARIANT[bid.bidStatus]}>{bid.bidStatus}</Badge>
              </TableCell>
              <TableCell className="text-right">
                {bid.bidStatus === "Pending" && !hasAcceptedBid && (
                  <div className="flex justify-end gap-2">
                    <BidDecisionDialog
                      dealId={dealId}
                      mode="DECLINE"
                      terms={termsOf(bid)}
                      currency={currency}
                      snapshotHash={snapshotHash}
                      version={version}
                      trigger={
                        <Button size="sm" variant="outline">
                          <X className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                          Decline
                        </Button>
                      }
                    />
                    <BidDecisionDialog
                      dealId={dealId}
                      mode="ACCEPT"
                      terms={termsOf(bid)}
                      currency={currency}
                      snapshotHash={snapshotHash}
                      version={version}
                      trigger={
                        <Button size="sm">
                          <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                          Accept
                        </Button>
                      }
                    />
                  </div>
                )}
              </TableCell>
            </TableRow>
          ))}
          {bids.length === 0 && (
            <TableRow>
              <TableCell colSpan={7} className="py-6 text-center text-sm text-muted-foreground">
                No bids submitted yet.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}
