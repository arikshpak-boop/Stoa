"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { FileSearch, FileUp, Loader2, Send, Settings2, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { AskResult, RefineAction } from "@/lib/copilot/ask";
import type { Citation, CopilotInstructions, CopilotScreen } from "@/lib/copilot/types";

/**
 * The copilot command bar: one entry point on every deal screen, opened by
 * click or Ctrl/Cmd+K. It knows which screen the user is on, answers only
 * with cited statements, and always offers a next step when it finds nothing.
 */

const SCREEN_LABELS: Record<CopilotScreen, string> = {
  overview: "Deal overview",
  documents: "Data room",
  risk: "Risk report",
  "underwriting-call": "Underwriting call",
  bids: "Bids",
};

const REFINE_LABELS: Array<{ action: RefineAction; label: string }> = [
  { action: "SHORTEN", label: "Shorten" },
  { action: "DETAIL", label: "More detail" },
  { action: "REGENERATE", label: "Regenerate" },
];

function locate(pathname: string): { dealId: string; screen: CopilotScreen } | null {
  const match = pathname.match(/^\/deals\/([^/]+)(?:\/([^/]+))?/);
  if (!match || match[1] === "new") return null;
  const segment = match[2];
  const screen: CopilotScreen =
    segment === "risk" || segment === "underwriting-call" || segment === "bids" ? segment : "overview";
  return { dealId: match[1]!, screen };
}

function citationLabel(citation: Citation): string {
  return citation.pageRef ? `${citation.documentName} · p.${citation.pageRef}` : citation.documentName;
}

function CitationChip({ citation }: { citation: Citation }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="inline-block">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-accent-border bg-accent-tint px-2.5 py-0.5 text-[11px] font-semibold text-accent transition-colors hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <FileSearch className="h-3 w-3" aria-hidden="true" />
        {citationLabel(citation)}
      </button>
      {open && (
        <span className="mt-1.5 block rounded-md border border-border bg-muted/60 p-2.5 text-xs leading-relaxed text-muted-foreground">
          <span className="block font-semibold text-primary">
            {citation.kind === "document" ? "Data room document" : "Platform report"} · snapshot {citation.snapshotVersion}
          </span>
          {citation.excerpt}
        </span>
      )}
    </span>
  );
}

export function CommandBar() {
  const pathname = usePathname();
  const location = locate(pathname);
  const inputRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [result, setResult] = useState<AskResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [instructions, setInstructions] = useState<CopilotInstructions | null>(null);
  const [steeringOpen, setSteeringOpen] = useState(false);
  const [steeringText, setSteeringText] = useState("");
  const [steeringMaxWords, setSteeringMaxWords] = useState("");
  const [steeringSaved, setSteeringSaved] = useState(false);
  const [sellerRequested, setSellerRequested] = useState(false);

  const dealId = location?.dealId ?? null;
  const screen = location?.screen ?? "overview";

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        if (!dealId) return;
        event.preventDefault();
        setOpen((value) => !value);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dealId]);

  // Suggestions and steering follow the deal and the screen the user is on.
  useEffect(() => {
    if (!open || !dealId) return;
    let cancelled = false;
    (async () => {
      try {
        const [suggestionResponse, instructionResponse] = await Promise.all([
          fetch(`/api/v1/deals/${dealId}/copilot/ask?screen=${screen}`),
          fetch(`/api/v1/deals/${dealId}/copilot/instructions`),
        ]);
        if (cancelled) return;
        if (suggestionResponse.ok) {
          setSuggestions(((await suggestionResponse.json()) as { suggestions: string[] }).suggestions);
        }
        if (instructionResponse.ok) {
          const data = (await instructionResponse.json()) as { instructions: CopilotInstructions };
          setInstructions(data.instructions);
          setSteeringText(data.instructions.text);
          setSteeringMaxWords(data.instructions.maxWords ? String(data.instructions.maxWords) : "");
        }
      } catch {
        // The bar still works for free-text questions without suggestions.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, dealId, screen]);

  // A different deal starts a clean conversation.
  useEffect(() => {
    setResult(null);
    setAsked(null);
    setQuestion("");
    setError(null);
  }, [dealId]);

  const ask = useCallback(
    async (text: string, refine?: RefineAction) => {
      const trimmed = text.trim();
      if (!trimmed || !dealId) return;
      setLoading(true);
      setError(null);
      setSellerRequested(false);
      setAsked(trimmed);
      try {
        const response = await fetch(`/api/v1/deals/${dealId}/copilot/ask`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: trimmed, screen, refine }),
        });
        const data = (await response.json()) as AskResult | { error: string };
        if (!response.ok || "error" in data) {
          setResult(null);
          setError("error" in data ? data.error : "The copilot could not answer. You can still work on the deal by hand.");
          return;
        }
        setResult(data);
      } catch {
        setResult(null);
        setError("The copilot is unavailable right now. Nothing on the deal is blocked: every step can be done by hand.");
      } finally {
        setLoading(false);
      }
    },
    [dealId, screen],
  );

  async function saveSteering() {
    if (!dealId) return;
    setSteeringSaved(false);
    setError(null);
    const maxWords = steeringMaxWords.trim() === "" ? null : Number(steeringMaxWords);
    const response = await fetch(`/api/v1/deals/${dealId}/copilot/instructions`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: steeringText, maxWords }),
    });
    const data = (await response.json()) as { instructions: CopilotInstructions } | { error: string };
    if (!response.ok || "error" in data) {
      setError("error" in data ? data.error : "Could not save the instructions.");
      return;
    }
    setInstructions(data.instructions);
    setSteeringSaved(true);
  }

  async function requestFromSeller() {
    if (!dealId || !result?.suggestedDocumentType || !asked) return;
    const response = await fetch(`/api/v1/deals/${dealId}/copilot/seller-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentType: result.suggestedDocumentType, question: asked }),
    });
    if (response.ok) setSellerRequested(true);
    else setError("Could not record the request. Try again.");
  }

  if (!location) return null;

  const hasSteering = !!instructions && (instructions.text.length > 0 || instructions.maxWords !== null);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Trigger asChild>
        <button
          type="button"
          className="fixed bottom-6 right-6 z-40 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground shadow-lg transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          Ask Copilot
          <kbd className="rounded border border-white/30 px-1.5 py-0.5 font-sans text-[10px] font-medium opacity-80">Ctrl K</kbd>
        </button>
      </DialogPrimitive.Trigger>

      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-primary/30" />
        <DialogPrimitive.Content
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
          }}
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-border bg-white shadow-xl focus:outline-none"
        >
          <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
            <div>
              <DialogPrimitive.Title className="flex items-center gap-2 text-base font-semibold text-primary">
                <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
                Stoa Copilot
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="mt-0.5 text-xs text-muted-foreground">
                Context: {SCREEN_LABELS[screen]}. Answers come only from this deal, with a source on every statement.
              </DialogPrimitive.Description>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setSteeringOpen((value) => !value)}
                aria-expanded={steeringOpen}
                aria-label="Steering instructions"
                className={cn(
                  "rounded-md p-2 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  hasSteering ? "text-accent" : "text-muted-foreground",
                )}
              >
                <Settings2 className="h-4 w-4" />
              </button>
              <DialogPrimitive.Close
                aria-label="Close copilot"
                className="rounded-md p-2 text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="h-4 w-4" />
              </DialogPrimitive.Close>
            </div>
          </div>

          {steeringOpen && (
            <div className="space-y-3 border-b border-border bg-muted/40 px-5 py-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Steering for this deal</p>
              <Textarea
                rows={2}
                value={steeringText}
                onChange={(event) => setSteeringText(event.target.value)}
                placeholder="e.g. Focus on tax and employment. Keep answers factual."
                aria-label="Instructions for the copilot on this deal"
              />
              <div className="flex items-center gap-3">
                <label htmlFor="copilot-max-words" className="text-xs text-muted-foreground">
                  Max words per answer
                </label>
                <Input
                  id="copilot-max-words"
                  inputMode="numeric"
                  value={steeringMaxWords}
                  onChange={(event) => setSteeringMaxWords(event.target.value.replace(/[^0-9]/g, ""))}
                  placeholder="No limit"
                  className="h-9 w-28"
                />
                <Button size="sm" variant="outline" onClick={saveSteering}>
                  Save
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {steeringSaved
                  ? `Saved as version ${instructions?.version}. It applies to new answers and to draft underwriting answers.`
                  : "Applies to answers here and to draft underwriting answers. Confirmed answers are never changed."}
              </p>
            </div>
          )}

          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
            {!asked && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Suggested for this screen</p>
                <ul className="mt-3 space-y-2">
                  {suggestions.map((suggestion) => (
                    <li key={suggestion}>
                      <button
                        type="button"
                        onClick={() => {
                          setQuestion(suggestion);
                          void ask(suggestion);
                        }}
                        className="w-full rounded-md border border-border px-3 py-2.5 text-left text-sm text-primary transition-colors hover:border-accent/40 hover:bg-accent-tint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {suggestion}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {asked && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">You asked</p>
                <p className="mt-1 text-sm font-medium text-primary">{asked}</p>
              </div>
            )}

            <div aria-live="polite">
              {loading && (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Searching the data room and the platform reports…
                </p>
              )}

              {!loading && error && (
                <p className="rounded-md border border-destructive/25 bg-destructive-tint p-3 text-sm text-destructive">{error}</p>
              )}

              {!loading && result?.status === "OK" && (
                <div className="space-y-4">
                  <ul className="space-y-4">
                    {result.statements.map((statement) => (
                      <li key={statement.passageId} className="border-l-2 border-accent/40 pl-3">
                        <p className="text-sm leading-relaxed text-primary">{statement.text}</p>
                        {statement.citations.map((citation, index) => (
                          <CitationChip key={`${statement.passageId}-${index}`} citation={citation} />
                        ))}
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">
                    Searched {result.documentsSearched} data room document{result.documentsSearched === 1 ? "" : "s"} and
                    the platform reports.
                    {result.instructionsVersion > 0 && ` Steering version ${result.instructionsVersion} applied.`}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {REFINE_LABELS.map(({ action, label }) => (
                      <Button key={action} size="sm" variant="neutral" onClick={() => asked && ask(asked, action)}>
                        {label}
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              {!loading && result?.status === "NO_SOURCE" && (
                <div className="rounded-md border border-warning/25 bg-warning-tint p-4">
                  <p className="text-sm font-semibold text-primary">No source found in this data room</p>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                    Nothing in the {result.documentsSearched} analyzed document
                    {result.documentsSearched === 1 ? "" : "s"} or the platform reports supports an answer, so the
                    copilot has not written one. This would normally be answered by {result.suggestedDocumentType}.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={sellerRequested} onClick={requestFromSeller}>
                      {sellerRequested ? "Request recorded" : "Request from seller"}
                    </Button>
                    <Button size="sm" variant="neutral" asChild>
                      <Link href={`/deals/${location.dealId}#documents`} onClick={() => setOpen(false)}>
                        <FileUp className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                        Upload document
                      </Link>
                    </Button>
                  </div>
                  {sellerRequested && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Logged on the deal as a document request. Sending it to the seller is still your step.
                    </p>
                  )}
                </div>
              )}
            </div>

            {asked && !loading && (
              <button
                type="button"
                onClick={() => {
                  setAsked(null);
                  setResult(null);
                  setError(null);
                  setQuestion("");
                  inputRef.current?.focus();
                }}
                className="text-xs font-semibold text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Ask something else
              </button>
            )}
          </div>

          <form
            className="flex items-center gap-2 border-t border-border px-5 py-4"
            onSubmit={(event) => {
              event.preventDefault();
              void ask(question);
            }}
          >
            <Input
              ref={inputRef}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Ask about this deal"
              aria-label="Ask the copilot about this deal"
              maxLength={500}
            />
            <Button type="submit" size="icon" disabled={loading || !question.trim()} aria-label="Ask">
              <Send className="h-4 w-4" />
            </Button>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
