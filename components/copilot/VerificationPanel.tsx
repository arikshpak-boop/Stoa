"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, FileText, Pencil, Send, Sparkles, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import type { DealBriefing, VerificationItem } from "@/lib/copilot/verification";
import type { FieldConfidenceBand, FieldDecisionAction, FieldKey } from "@/lib/copilot/types";
import type { DealStatus } from "@/lib/types";

/**
 * Deal briefing and guided verification. The workspace opens on what the
 * copilot understood and asks only for the exceptions; everything else is
 * one click. Every control here has a manual equivalent (Edit), so the
 * deal never depends on the copilot being right or being up.
 */

const BAND_LABEL: Record<FieldConfidenceBand, string> = {
  AUTO_ACCEPT: "High confidence",
  SOFT_ACCEPT: "Check",
  REVIEW_REQUIRED: "Review required",
  EXTRACTION_FAILED: "No reliable source",
};

const BAND_VARIANT: Record<FieldConfidenceBand, "success" | "warning" | "destructive"> = {
  AUTO_ACCEPT: "success",
  SOFT_ACCEPT: "warning",
  REVIEW_REQUIRED: "warning",
  EXTRACTION_FAILED: "destructive",
};

const DATE_FIELDS: readonly FieldKey[] = ["signingDate", "scheduledClosingDate"];

interface VerificationPanelProps {
  dealId: string;
  status: DealStatus;
  briefing: DealBriefing;
  queue: VerificationItem[];
  sectors: readonly string[];
}

export function VerificationPanel({ dealId, status, briefing, queue, sectors }: VerificationPanelProps) {
  const router = useRouter();
  const [isRefreshing, startTransition] = useTransition();
  const [busyField, setBusyField] = useState<string | null>(null);
  const [editing, setEditing] = useState<FieldKey | null>(null);
  const [editValue, setEditValue] = useState("");
  const [editReason, setEditReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [readyOpened, setReadyOpened] = useState(false);

  const attention = queue.filter((item) => item.blocking);
  const ready = queue.filter((item) => !item.resolved && !item.blocking && item.band === "AUTO_ACCEPT");
  const check = queue.filter((item) => !item.resolved && !item.blocking && item.band === "SOFT_ACCEPT");
  const resolved = queue.filter((item) => item.resolved);
  const canRelease = attention.length === 0;
  const busy = busyField !== null || isRefreshing;

  async function decide(fieldKey: FieldKey, action: FieldDecisionAction, extra: { value?: string; reason?: string } = {}) {
    const response = await fetch(`/api/v1/deals/${dealId}/fields/${fieldKey}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...extra }),
    });
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? "The decision could not be saved.");
    }
  }

  async function run(label: string, work: () => Promise<void>) {
    setBusyField(label);
    setError(null);
    try {
      await work();
      setEditing(null);
      startTransition(() => router.refresh());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong. Try again.");
    } finally {
      setBusyField(null);
    }
  }

  function startEdit(item: VerificationItem) {
    setEditing(item.fieldKey);
    setEditValue(item.decision?.resolution === "REJECTED" ? "" : String(item.value));
    setEditReason("");
    setError(null);
  }

  async function release() {
    await run("release", async () => {
      const response = await fetch(`/api/v1/deals/${dealId}/verification/release`, { method: "POST" });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? "The deal could not be released.");
      }
    });
  }

  function renderEditor(item: VerificationItem) {
    const inputId = `edit-${item.fieldKey}`;
    return (
      <form
        className="mt-3 space-y-2 rounded-md border border-border bg-muted/40 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void run(item.fieldKey, () => decide(item.fieldKey, "EDIT", { value: editValue, reason: editReason }));
        }}
      >
        <label htmlFor={inputId} className="text-xs font-semibold text-muted-foreground">
          Correct value for {item.label}
        </label>
        {item.fieldKey === "sector" ? (
          <select
            id={inputId}
            value={editValue}
            onChange={(event) => setEditValue(event.target.value)}
            className="block h-10 w-full rounded-md border border-border bg-white px-3 text-sm text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {sectors.map((sector) => (
              <option key={sector} value={sector}>
                {sector}
              </option>
            ))}
          </select>
        ) : (
          <Input
            id={inputId}
            type={DATE_FIELDS.includes(item.fieldKey) ? "date" : "text"}
            value={editValue}
            onChange={(event) => setEditValue(event.target.value)}
            className="h-10"
          />
        )}
        <Input
          value={editReason}
          onChange={(event) => setEditReason(event.target.value)}
          placeholder="Reason for the change (kept in the audit trail)"
          aria-label="Reason for the change"
          className="h-10"
        />
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={busy || !editValue.trim() || !editReason.trim()}>
            Save correction
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  function renderItem(item: VerificationItem, options: { showConfirm: boolean; showReject: boolean }) {
    const rejected = item.decision?.resolution === "REJECTED";
    return (
      <li key={item.fieldKey} className="py-4 first:pt-0 last:pb-0">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{item.label}</p>
            <p className="mt-0.5 text-sm font-semibold text-primary">{rejected ? "Rejected: value needed" : item.displayValue}</p>
            <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
              <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
              {item.citation
                ? `${item.citation.documentName} · p.${item.citation.pageRef}`
                : "No source in a recognized data room document"}
            </p>
            {item.decision && item.resolved && (
              <p className="mt-1 text-xs text-muted-foreground">
                {item.decision.resolution === "HUMAN_OVERRIDE"
                  ? `Corrected by ${item.decision.decidedBy} (was ${String(item.decision.originalValue)}). Reason: ${item.decision.reason}`
                  : `Confirmed by ${item.decision.decidedBy}`}
              </p>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Badge variant={item.resolved ? "success" : BAND_VARIANT[item.band]}>
              {item.resolved ? "Resolved" : `${BAND_LABEL[item.band]} · ${Math.round(item.confidence * 100)}%`}
            </Badge>
            {options.showConfirm && !rejected && (
              <Button size="sm" disabled={busy} onClick={() => run(item.fieldKey, () => decide(item.fieldKey, "CONFIRM"))}>
                <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Confirm
              </Button>
            )}
            <Button size="sm" variant="neutral" disabled={busy} onClick={() => startEdit(item)}>
              <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              {rejected ? "Enter value" : "Edit"}
            </Button>
            {options.showReject && !rejected && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => run(item.fieldKey, () => decide(item.fieldKey, "REJECT"))}
              >
                <X className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                Reject
              </Button>
            )}
          </div>
        </div>
        {editing === item.fieldKey && renderEditor(item)}
      </li>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-accent/20 bg-accent/5 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-primary">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            Deal briefing
          </p>
          <p className="text-xs text-muted-foreground">
            Read {briefing.documentsRead} document{briefing.documentsRead === 1 ? "" : "s"}
            {briefing.documentsExcluded > 0 && `, set aside ${briefing.documentsExcluded} unrecognized`}
          </p>
        </div>
        <ul className="mt-4 space-y-1.5 text-sm leading-relaxed text-primary">
          {briefing.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="mt-5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              {briefing.resolvedCount} of {briefing.totalFields} fields resolved
            </span>
            <span className={attention.length > 0 ? "font-semibold text-warning" : "font-semibold text-success"}>
              {attention.length > 0
                ? `${attention.length} need${attention.length === 1 ? "s" : ""} you`
                : "Nothing is blocking release"}
            </span>
          </div>
          <Progress className="mt-2" value={(briefing.resolvedCount / briefing.totalFields) * 100} />
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-destructive/25 bg-destructive-tint p-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {attention.length > 0 && (
        <section className="rounded-lg border border-warning/30 bg-white p-6">
          <h3 className="text-sm font-semibold text-primary">Needs your review ({attention.length})</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            Confirm against the source, correct the value, or reject it. These block release to carriers.
          </p>
          <ul className="mt-4 divide-y divide-border">
            {attention.map((item) => renderItem(item, { showConfirm: true, showReject: true }))}
          </ul>
        </section>
      )}

      {check.length > 0 && (
        <section className="rounded-lg border border-border bg-white p-6">
          <h3 className="text-sm font-semibold text-primary">Worth a look ({check.length})</h3>
          <p className="mt-1 text-xs text-muted-foreground">Usable as extracted, but below the high-confidence line.</p>
          <ul className="mt-4 divide-y divide-border">
            {check.map((item) => renderItem(item, { showConfirm: true, showReject: true }))}
          </ul>
        </section>
      )}

      {ready.length > 0 && (
        <details
          className="rounded-lg border border-border bg-white p-6"
          onToggle={(event) => {
            if ((event.currentTarget as HTMLDetailsElement).open) setReadyOpened(true);
          }}
        >
          <summary className="cursor-pointer text-sm font-semibold text-primary">
            Ready to confirm ({ready.length}) <span className="font-normal text-muted-foreground">· high confidence, open to review</span>
          </summary>
          <ul className="mt-4 divide-y divide-border">
            {ready.map((item) => renderItem(item, { showConfirm: true, showReject: false }))}
          </ul>
          <div className="mt-4">
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !readyOpened}
              onClick={() =>
                run("bulk", async () => {
                  for (const item of ready) await decide(item.fieldKey, "CONFIRM");
                })
              }
            >
              <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
              Confirm all {ready.length}
            </Button>
          </div>
        </details>
      )}

      {resolved.length > 0 && (
        <details className="rounded-lg border border-border bg-white p-6">
          <summary className="cursor-pointer text-sm font-semibold text-primary">Resolved ({resolved.length})</summary>
          <ul className="mt-4 divide-y divide-border">
            {resolved.map((item) => renderItem(item, { showConfirm: false, showReject: false }))}
          </ul>
        </details>
      )}

      {status === "Draft" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-white p-6">
          <div>
            <p className="text-sm font-semibold text-primary">Release to carriers</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {canRelease
                ? "Every field is resolved. Carriers on your distribution list will see the submission."
                : "This deal is a draft. Carriers cannot see it until the fields above are resolved."}
            </p>
          </div>
          <Button disabled={busy || !canRelease} onClick={release}>
            <Send className="mr-2 h-4 w-4" aria-hidden="true" />
            Release to carriers
          </Button>
        </div>
      )}
    </div>
  );
}
