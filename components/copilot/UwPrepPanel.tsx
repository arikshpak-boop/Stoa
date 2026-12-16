"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, FileSearch, Pencil, RefreshCw, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { PreparedUwAnswer, UwAnswerStatus, UwPrepSummary } from "@/lib/copilot/uw-prep";

/**
 * Underwriting call prep for the deal maker. Drafts are ready when the page
 * opens. Carriers see drafts as the AI briefing; confirming or editing one
 * marks it as verified by the deal maker.
 */

const STATUS_LABEL: Record<UwAnswerStatus, string> = {
  AI_DRAFT: "AI draft",
  VERIFIED: "Verified",
  REFER: "Refer to deal maker",
  ANSWERED: "Answered by you",
};

const STATUS_VARIANT: Record<UwAnswerStatus, "accent" | "success" | "warning"> = {
  AI_DRAFT: "accent",
  VERIFIED: "success",
  REFER: "warning",
  ANSWERED: "success",
};

interface UwPrepPanelProps {
  dealId: string;
  answers: PreparedUwAnswer[];
  summary: UwPrepSummary;
  categories: readonly string[];
}

export function UwPrepPanel({ dealId, answers, summary, categories }: UwPrepPanelProps) {
  const router = useRouter();
  const [isRefreshing, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [opened, setOpened] = useState<Record<string, boolean>>({});

  const working = busy !== null || isRefreshing;

  async function post(label: string, path: string, body?: unknown) {
    setBusy(label);
    setError(null);
    try {
      const response = await fetch(`/api/v1/deals/${dealId}/uw-call/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? "The change could not be saved.");
      }
      setEditing(null);
      startTransition(() => router.refresh());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong. Try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-accent/20 bg-accent/5 px-6 py-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
          <span className="flex items-center gap-2 font-semibold text-primary">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            Call prep
          </span>
          <span className="text-muted-foreground">
            <span className="font-semibold text-primary">{summary.verified + summary.answered}</span> of {summary.total} verified by you
          </span>
          <span className="text-muted-foreground">
            <span className="font-semibold text-accent">{summary.drafts}</span> drafts to confirm
          </span>
          <span className="text-muted-foreground">
            <span className="font-semibold text-warning">{summary.referred}</span> need your answer
          </span>
        </div>
        <Button size="sm" variant="neutral" disabled={working} onClick={() => post("prep", "prep")}>
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          Re-run prep
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-destructive/25 bg-destructive-tint p-3 text-sm text-destructive">
          {error}
        </p>
      )}

      {categories.map((category) => {
        const items = answers.filter((answer) => answer.category === category);
        if (items.length === 0) return null;
        const drafts = items.filter((answer) => answer.status === "AI_DRAFT");
        const isOpen = opened[category] ?? false;

        return (
          <details
            key={category}
            className="rounded-lg border border-border bg-white"
            onToggle={(event) => {
              const open = (event.currentTarget as HTMLDetailsElement).open;
              setOpened((current) => ({ ...current, [category]: open }));
            }}
          >
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-6 py-4">
              <span className="text-sm font-semibold text-primary">
                {category}
                <span className="ml-2 font-normal text-muted-foreground">
                  {items.length} question{items.length === 1 ? "" : "s"}
                  {drafts.length > 0 && ` · ${drafts.length} draft${drafts.length === 1 ? "" : "s"} to confirm`}
                </span>
              </span>
            </summary>

            <div className="border-t border-border px-6 py-4">
              {drafts.length > 0 && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted/60 px-4 py-3">
                  <p className="text-xs text-muted-foreground">
                    Read the drafts below, then confirm them together. Each answer is logged separately.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={working || !isOpen}
                    onClick={() => post(`category:${category}`, `categories/${encodeURIComponent(category)}/confirm`)}
                  >
                    <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                    Confirm {drafts.length} draft{drafts.length === 1 ? "" : "s"}
                  </Button>
                </div>
              )}

              <ul className="divide-y divide-border">
                {items.map((item) => (
                  <li key={item.number} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="text-sm font-medium text-primary">
                        <span className="mr-2 font-mono text-xs text-muted-foreground">Q{item.number}</span>
                        {item.question}
                      </p>
                      <Badge variant={STATUS_VARIANT[item.status]}>{STATUS_LABEL[item.status]}</Badge>
                    </div>
                    <p className="mt-1 text-xs italic text-muted-foreground">{item.purpose}</p>

                    {editing === item.number ? (
                      <div className="mt-3 space-y-2">
                        <Textarea
                          rows={4}
                          value={editText}
                          onChange={(event) => setEditText(event.target.value)}
                          aria-label={`Answer to question ${item.number}`}
                        />
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            disabled={working || !editText.trim()}
                            onClick={() => post(`q:${item.number}`, `questions/${item.number}/confirm`, { answer: editText })}
                          >
                            Confirm edited answer
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.answer}</p>
                    )}

                    <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground/80">
                      <FileSearch className="h-3 w-3" aria-hidden="true" />
                      Source: {item.source}
                      {item.status === "VERIFIED" && item.confirmedBy && (
                        <span>
                          {" "}
                          · {item.edited ? "edited and confirmed" : "confirmed"} by {item.confirmedBy}
                        </span>
                      )}
                    </p>

                    {editing !== item.number && (item.status === "AI_DRAFT" || item.status === "VERIFIED") && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {item.status === "AI_DRAFT" && (
                          <Button
                            size="sm"
                            disabled={working}
                            onClick={() => post(`q:${item.number}`, `questions/${item.number}/confirm`)}
                          >
                            <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                            Confirm
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="neutral"
                          disabled={working}
                          onClick={() => {
                            setEditing(item.number);
                            setEditText(item.answer);
                          }}
                        >
                          <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                          Edit
                        </Button>
                      </div>
                    )}

                    {item.status === "REFER" && (
                      <p className="mt-3 text-xs text-muted-foreground">
                        An open question was raised for you.{" "}
                        <a href="#open-questions" className="font-semibold text-accent hover:underline">
                          Answer it in Open Questions
                        </a>{" "}
                        or upload the supporting document and re-run prep.
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </details>
        );
      })}
    </div>
  );
}
