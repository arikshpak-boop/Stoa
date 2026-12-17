"use client";

import { useState } from "react";
import { FileSearch, Loader2, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AskResult } from "@/lib/copilot/ask";

/**
 * A free-text question about the deal, answered in place. Uses the same
 * engine as the command bar: each statement shows its source, and when
 * nothing supports an answer it says so instead of writing one.
 */
export function DealQuestionBox({ dealId }: { dealId: string }) {
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [result, setResult] = useState<AskResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ask() {
    const trimmed = question.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    setAsked(trimmed);
    try {
      const response = await fetch(`/api/v1/deals/${dealId}/copilot/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: trimmed, screen: "underwriting-call" }),
      });
      const data = (await response.json()) as AskResult | { error: string };
      if (!response.ok || "error" in data) {
        setResult(null);
        setError("error" in data ? data.error : "The question could not be answered right now.");
        return;
      }
      setResult(data);
    } catch {
      setResult(null);
      setError("The assistant is unavailable right now. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="rounded-lg border border-accent/20 bg-accent/5 p-5">
      <label htmlFor="deal-question" className="flex items-center gap-2 text-sm font-semibold text-primary">
        <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
        Ask a question about this deal
      </label>
      <form
        className="mt-3 flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void ask();
        }}
      >
        <Input
          id="deal-question"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="e.g. Which disclosures are missing? What is the tax risk?"
          maxLength={500}
          className="bg-white"
        />
        <Button type="submit" disabled={loading || !question.trim()}>
          {loading ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="mr-1.5 h-4 w-4" aria-hidden="true" />
          )}
          Ask
        </Button>
      </form>

      <div aria-live="polite">
        {error && (
          <p className="mt-4 rounded-md border border-destructive/25 bg-destructive-tint p-3 text-sm text-destructive">{error}</p>
        )}

        {!loading && !error && result && asked && (
          <div className="mt-4 rounded-md border border-border bg-white p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{asked}</p>
            {result.status === "OK" ? (
              <ul className="mt-3 space-y-3">
                {result.statements.map((statement) => (
                  <li key={statement.passageId}>
                    <p className="text-sm leading-relaxed text-primary">{statement.text}</p>
                    {statement.citations[0] && (
                      <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                        <FileSearch className="h-3 w-3" aria-hidden="true" />
                        Source: {statement.citations[0].documentName}
                        {statement.citations[0].pageRef ? `, p.${statement.citations[0].pageRef}` : ""}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                Nothing in this deal&apos;s data supports an answer, so none was written. This would normally be answered
                by {result.suggestedDocumentType}.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
