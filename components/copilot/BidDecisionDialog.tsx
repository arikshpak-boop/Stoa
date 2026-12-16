"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatCurrency } from "@/lib/premium";
import { formatDate } from "@/lib/utils";
import type { BidWeights } from "@/lib/copilot/bid-comparison";
import type { Bid } from "@/lib/types";

/**
 * The review screen in front of accepting or declining a bid. It shows
 * every term and the snapshot the terms belong to; nothing changes until
 * the single Confirm button is pressed.
 */

export interface BidDecisionTerms {
  bidId: string;
  carrierName: string;
  limitAmount: number;
  limitPercentOfEv: number;
  rateOnLinePercent: number;
  grossPremium: number;
  underwritingFees: number;
  retentionAmount: number;
  retentionTrigger: Bid["retentionTrigger"];
  expenseCap: number;
  policyExpiration: string;
  exclusionCount: number;
}

interface BidDecisionDialogProps {
  dealId: string;
  mode: "ACCEPT" | "DECLINE";
  terms: BidDecisionTerms;
  currency: string;
  snapshotHash: string;
  version: number;
  weights?: BidWeights;
  trigger: React.ReactNode;
}

export function BidDecisionDialog({ dealId, mode, terms, currency, snapshotHash, version, weights, trigger }: BidDecisionDialogProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const money = (value: number) => formatCurrency(value, currency);
  const rows: Array<[string, string]> = [
    ["Limit of liability", `${money(terms.limitAmount)} (${terms.limitPercentOfEv}% of EV)`],
    ["Rate on line", `${terms.rateOnLinePercent}%`],
    ["Gross premium", money(terms.grossPremium)],
    ["Underwriting fees", money(terms.underwritingFees)],
    ["Total transaction value", money(terms.grossPremium + terms.underwritingFees)],
    ["Retention", `${money(terms.retentionAmount)} (${terms.retentionTrigger})`],
    ["Expense cap", money(terms.expenseCap)],
    ["Policy expiration", formatDate(terms.policyExpiration)],
    ["Exclusions requested", String(terms.exclusionCount)],
  ];

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/deals/${dealId}/bids/${terms.bidId}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: mode,
          confirmed: true,
          reviewedSnapshotHash: snapshotHash,
          reason: reason.trim() || undefined,
          weights,
        }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? "The decision could not be saved.");
      }
      setOpen(false);
      startTransition(() => router.refresh());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {mode === "ACCEPT" ? "Review and accept" : "Decline"}: {terms.carrierName}
          </DialogTitle>
          <DialogDescription>
            {mode === "ACCEPT"
              ? "Accepting closes the deal, declines the other pending bids and routes this carrier to policy activation. This cannot be undone here."
              : "Declining removes this bid from consideration. The other bids are not affected."}
          </DialogDescription>
        </DialogHeader>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-md border border-border bg-muted/40 p-4">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 text-sm font-semibold tabular-nums text-primary">{value}</dd>
            </div>
          ))}
        </dl>

        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span className="break-all">
            Submission v{version} · {snapshotHash}
          </span>
        </p>

        {mode === "DECLINE" && (
          <Input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Reason (optional, kept in the audit trail)"
            aria-label="Reason for declining"
          />
        )}

        {error && (
          <p role="alert" className="rounded-md border border-destructive/25 bg-destructive-tint p-3 text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="neutral" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant={mode === "ACCEPT" ? "default" : "destructive"} onClick={confirm} disabled={busy}>
            {mode === "ACCEPT" ? `Confirm: accept ${terms.carrierName}` : "Confirm decline"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
