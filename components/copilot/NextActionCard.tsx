import Link from "next/link";
import { ArrowRight, CheckCircle2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { NextAction } from "@/lib/copilot/next-action";

/** One next best action per deal: a single card, never a feed. */
export function NextActionCard({ action }: { action: NextAction }) {
  const idle = action.kind === "NONE";

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-accent/30 bg-white px-6 py-4">
      <div className="flex min-w-0 items-start gap-3">
        {idle ? (
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
        ) : (
          <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden="true" />
        )}
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Next best action</p>
          <p className="mt-0.5 text-sm font-semibold text-primary">{action.title}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{action.detail}</p>
        </div>
      </div>
      {action.href && action.cta && (
        <Button size="sm" asChild>
          <Link href={action.href}>
            {action.cta}
            <ArrowRight className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </Button>
      )}
    </div>
  );
}
