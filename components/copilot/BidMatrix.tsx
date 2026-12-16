"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Download, FileText, Sparkles, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { formatCurrency } from "@/lib/premium";
import { formatDate } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { BidDecisionDialog } from "@/components/copilot/BidDecisionDialog";
import type { BidComparison, BidComparisonColumn, BidWeights } from "@/lib/copilot/bid-comparison";

/**
 * Bid comparison: every bid on the same rows, a ranking driven by weights
 * the deal maker sets, and a summary that only quotes numbers in the table.
 * The ranking is decision support; any bid can still be accepted.
 */

type WeightKey = keyof BidWeights;

const WEIGHT_LABELS: Array<{ key: WeightKey; label: string; hint: string }> = [
  { key: "price", label: "Price", hint: "Total cost as a share of the limit" },
  { key: "retention", label: "Retention", hint: "Lower retention scores higher" },
  { key: "coverage", label: "Coverage breadth", hint: "Bigger limit, fewer exclusions" },
];

interface BidMatrixProps {
  dealId: string;
  initialComparison: BidComparison;
  snapshotHash: string;
  version: number;
  /** False once a bid is accepted or the deal is closed. */
  canDecide: boolean;
}

/** Index of the best value among ranked columns only; -1 when nothing is ranked. */
function bestIndex(columns: BidComparisonColumn[], pick: (c: BidComparisonColumn) => number, direction: "low" | "high"): number {
  const ranked = columns.filter((column) => column.rank !== null);
  if (ranked.length === 0) return -1;
  const values = ranked.map(pick);
  const target = direction === "low" ? Math.min(...values) : Math.max(...values);
  return columns.findIndex((column) => column.rank !== null && pick(column) === target);
}

export function BidMatrix({ dealId, initialComparison, snapshotHash, version, canDecide }: BidMatrixProps) {
  const [comparison, setComparison] = useState(initialComparison);
  const [sliders, setSliders] = useState<Record<WeightKey, number>>({ price: 5, retention: 5, coverage: 5 });
  const [memo, setMemo] = useState<string | null>(null);
  const [memoBusy, setMemoBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const firstRender = useRef(true);

  // Server-rendered props are the source of truth after a decision refreshes the page.
  useEffect(() => {
    setComparison(initialComparison);
  }, [initialComparison]);

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const query = new URLSearchParams({
          price: String(sliders.price),
          retention: String(sliders.retention),
          coverage: String(sliders.coverage),
        });
        const response = await fetch(`/api/v1/deals/${dealId}/bids/comparison?${query}`, { signal: controller.signal });
        if (!response.ok) throw new Error();
        setComparison(((await response.json()) as { comparison: BidComparison }).comparison);
        setError(null);
      } catch (cause) {
        if ((cause as Error).name !== "AbortError") setError("The ranking could not be recalculated. The table below is unchanged.");
      }
    }, 200);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [sliders, dealId]);

  const { columns, currency, weights } = comparison;
  if (columns.length === 0) return null;

  const money = (value: number) => formatCurrency(value, currency);
  const rankable = comparison.recommendedBidId !== null;

  const rows: Array<{ label: string; cell: (c: BidComparisonColumn) => string; best?: number }> = [
    { label: "Limit of liability", cell: (c) => `${money(c.limitAmount)} (${c.limitPercentOfEv}% EV)`, best: bestIndex(columns, (c) => c.limitAmount, "high") },
    { label: "Rate on line", cell: (c) => `${c.rateOnLinePercent}%`, best: bestIndex(columns, (c) => c.rateOnLinePercent, "low") },
    { label: "Gross premium", cell: (c) => money(c.grossPremium) },
    { label: "Underwriting fees", cell: (c) => money(c.underwritingFees) },
    { label: "Total transaction value", cell: (c) => money(c.totalTransactionValue) },
    { label: "Total cost, % of limit", cell: (c) => `${c.costPercentOfLimit}%`, best: bestIndex(columns, (c) => c.costPercentOfLimit, "low") },
    { label: "Retention", cell: (c) => `${money(c.retentionAmount)} (${c.retentionTrigger})`, best: bestIndex(columns, (c) => c.retentionAmount, "low") },
    { label: "Expense cap", cell: (c) => money(c.expenseCap) },
    { label: "Policy expiration", cell: (c) => formatDate(c.policyExpiration) },
    { label: "Exclusions requested", cell: (c) => String(c.exclusionCount), best: bestIndex(columns, (c) => c.exclusionCount, "low") },
  ];

  async function draftMemo() {
    setMemoBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/v1/deals/${dealId}/bids/comparison/memo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ weights: sliders }),
      });
      const data = (await response.json()) as { memo: string } | { error: string };
      if (!response.ok || "error" in data) throw new Error("error" in data ? data.error : undefined);
      setMemo(data.memo);
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : "The memo could not be drafted.");
    } finally {
      setMemoBusy(false);
    }
  }

  function downloadMemo() {
    if (memo === null) return;
    const url = URL.createObjectURL(new Blob([memo], { type: "text/markdown" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "bid-recommendation-memo.md";
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section aria-labelledby="bid-matrix-heading" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="bid-matrix-heading" className="text-lg font-semibold tracking-tight text-primary">
            Compare bids
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {rankable
              ? "All bids on the same terms. Set what matters to your client and the ranking follows."
              : "One bid so far. Ranking starts when a second bid arrives."}
          </p>
        </div>
        <Button variant="outline" disabled={memoBusy} onClick={draftMemo}>
          <FileText className="mr-2 h-4 w-4" aria-hidden="true" />
          Draft client memo
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-destructive/25 bg-destructive-tint p-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {rankable && (
        <div className="grid grid-cols-1 gap-6 rounded-lg border border-border bg-white p-6 lg:grid-cols-[280px_1fr]">
          <div className="space-y-4">
            <p className="label-uppercase">What matters most</p>
            {WEIGHT_LABELS.map(({ key, label, hint }) => (
              <div key={key}>
                <div className="flex items-center justify-between text-sm">
                  <label htmlFor={`weight-${key}`} className="font-medium text-primary">
                    {label}
                  </label>
                  <span className="tabular-nums text-muted-foreground">{Math.round(weights[key] * 100)}%</span>
                </div>
                <input
                  id={`weight-${key}`}
                  type="range"
                  min={0}
                  max={10}
                  step={1}
                  value={sliders[key]}
                  onChange={(event) => setSliders((current) => ({ ...current, [key]: Number(event.target.value) }))}
                  className="mt-1.5 w-full accent-accent"
                />
                <p className="text-xs text-muted-foreground">{hint}</p>
              </div>
            ))}
          </div>
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-primary">
              <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
              Summary
              <Badge variant="muted" className="normal-case tracking-normal">
                Decision support
              </Badge>
            </div>
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted-foreground" aria-live="polite">
              {comparison.summary.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-border bg-white">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-border bg-muted/60">
              <th scope="col" className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Term
              </th>
              {columns.map((column) => (
                <th key={column.bidId} scope="col" className="px-4 py-3 text-left align-top">
                  <span className="block text-sm font-semibold text-primary">{column.carrierName}</span>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {column.rank !== null && (
                      <Badge variant={column.rank === 1 ? "default" : "muted"}>
                        {column.rank === 1 ? "Ranked 1st" : `Rank ${column.rank}`}
                      </Badge>
                    )}
                    {column.bidStatus !== "Pending" && (
                      <Badge variant={column.bidStatus === "Accepted" ? "success" : "destructive"}>{column.bidStatus}</Badge>
                    )}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-b border-border last:border-0">
                <th scope="row" className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">
                  {row.label}
                </th>
                {columns.map((column, index) => (
                  <td
                    key={column.bidId}
                    className={cn(
                      "px-4 py-3 tabular-nums text-primary",
                      rankable && row.best === index && "bg-success-tint font-semibold",
                    )}
                  >
                    {row.cell(column)}
                  </td>
                ))}
              </tr>
            ))}
            <tr className="border-b border-border align-top">
              <th scope="row" className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">
                Exclusions vs drafted report
              </th>
              {columns.map((column) => (
                <td key={column.bidId} className="px-4 py-3 text-xs leading-relaxed text-muted-foreground">
                  <p>
                    <span className="font-semibold text-primary">Requested:</span> {column.exclusions.requested.join(", ") || "none"}
                  </p>
                  <p className="mt-1">
                    <span className="font-semibold text-primary">Not requested:</span>{" "}
                    {column.exclusions.notRequested.join(", ") || "none"}
                  </p>
                  <p className="mt-1">
                    <span className="font-semibold text-primary">Added by carrier:</span> {column.exclusions.added.join(", ") || "none"}
                  </p>
                </td>
              ))}
            </tr>
            {rankable && (
              <tr className="border-b border-border">
                <th scope="row" className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">
                  Score (price / retention / coverage)
                </th>
                {columns.map((column) => (
                  <td key={column.bidId} className="px-4 py-3 tabular-nums text-primary">
                    {column.rank === null ? (
                      <span className="text-xs text-muted-foreground">Not ranked</span>
                    ) : (
                      <>
                        <span className="font-semibold">{Math.round(column.scores.total * 100)}</span>
                        <span className="ml-2 text-xs text-muted-foreground">
                          {Math.round(column.scores.price * 100)} / {Math.round(column.scores.retention * 100)} /{" "}
                          {Math.round(column.scores.coverage * 100)}
                        </span>
                      </>
                    )}
                  </td>
                ))}
              </tr>
            )}
            {canDecide && (
              <tr>
                <th scope="row" className="px-4 py-3 text-left text-xs font-medium text-muted-foreground">
                  Decision
                </th>
                {columns.map((column) => {
                  const terms = { ...column };
                  return (
                    <td key={column.bidId} className="px-4 py-3">
                      {column.bidStatus === "Pending" && (
                        <div className="flex flex-wrap gap-2">
                          <BidDecisionDialog
                            dealId={dealId}
                            mode="ACCEPT"
                            terms={terms}
                            currency={currency}
                            snapshotHash={snapshotHash}
                            version={version}
                            weights={weights}
                            trigger={
                              <Button size="sm">
                                <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                                Accept
                              </Button>
                            }
                          />
                          <BidDecisionDialog
                            dealId={dealId}
                            mode="DECLINE"
                            terms={terms}
                            currency={currency}
                            snapshotHash={snapshotHash}
                            version={version}
                            weights={weights}
                            trigger={
                              <Button size="sm" variant="neutral">
                                <X className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                                Decline
                              </Button>
                            }
                          />
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Dialog open={memo !== null} onOpenChange={(open) => !open && setMemo(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Client recommendation memo</DialogTitle>
            <DialogDescription>
              A private draft in your name. Edit it freely; nothing is sent until you copy or download it.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            rows={18}
            value={memo ?? ""}
            onChange={(event) => setMemo(event.target.value)}
            className="font-mono text-xs leading-relaxed"
            aria-label="Client recommendation memo"
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="neutral"
              onClick={async () => {
                await navigator.clipboard.writeText(memo ?? "");
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
              {copied ? "Copied" : "Copy"}
            </Button>
            <Button onClick={downloadMemo}>
              <Download className="mr-2 h-4 w-4" aria-hidden="true" />
              Download
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
