import { Sparkles } from "lucide-react";
import { ReleaseToCarriersButton } from "@/components/copilot/ReleaseToCarriersButton";
import type { DealBriefing } from "@/lib/copilot/verification";

/** Read-only summary of the deal as the copilot understood it. */
export function DealBriefingCard({ dealId, briefing, isDraft }: { dealId: string; briefing: DealBriefing; isDraft: boolean }) {
  return (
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
      {isDraft && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-accent/20 pt-4">
          <p className="text-xs text-muted-foreground">This deal is a draft. Carriers cannot see it until you release it.</p>
          <ReleaseToCarriersButton dealId={dealId} />
        </div>
      )}
    </div>
  );
}
