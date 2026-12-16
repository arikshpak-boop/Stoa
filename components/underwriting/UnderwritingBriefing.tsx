import { FileSearch, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { UNDERWRITING_CATEGORIES } from "@/lib/underwriting";
import type { CarrierUwAnswer } from "@/lib/copilot/uw-prep";

const STATUS_LABEL: Record<CarrierUwAnswer["status"], string> = {
  VERIFIED: "Verified by deal maker",
  ANSWERED: "Answered by deal maker",
  AWAITING_DEAL_MAKER: "Awaiting deal maker",
};

/**
 * The carrier's view of the 25 standard questions. A carrier only ever sees
 * an answer the deal maker has confirmed or written; drafts the platform
 * prepared but nobody has confirmed are shown as awaiting, without text.
 */
export function UnderwritingBriefing({ items }: { items: CarrierUwAnswer[] }) {
  const visibleCount = items.filter((item) => item.status !== "AWAITING_DEAL_MAKER").length;

  return (
    <div className="space-y-6">
      <Card className="border-accent/20 bg-accent/5">
        <CardContent className="flex flex-wrap items-center gap-x-8 gap-y-2 py-4 text-sm">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-accent" aria-hidden="true" />
            <span className="font-semibold text-primary">Underwriting Briefing</span>
          </div>
          <span className="text-muted-foreground">
            <span className="font-medium text-primary">{visibleCount}</span> of {items.length} standard questions
            confirmed by the deal maker
          </span>
          {items.length - visibleCount > 0 && (
            <span className="text-muted-foreground">
              <span className="font-medium text-warning">{items.length - visibleCount}</span> awaiting the deal maker
            </span>
          )}
        </CardContent>
      </Card>

      {UNDERWRITING_CATEGORIES.map((category) => {
        const categoryItems = items.filter((item) => item.category === category);
        if (categoryItems.length === 0) return null;

        return (
          <Card key={category}>
            <CardHeader>
              <CardTitle>{category}</CardTitle>
              <CardDescription>
                {categoryItems.length} question{categoryItems.length === 1 ? "" : "s"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-0 divide-y divide-border">
              {categoryItems.map((item) => (
                <div key={item.number} className="py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="text-sm font-medium text-primary">
                      <span className="mr-2 font-mono text-xs text-muted-foreground">Q{item.number}</span>
                      {item.question}
                    </p>
                    <Badge variant={item.status === "AWAITING_DEAL_MAKER" ? "warning" : "success"}>
                      {STATUS_LABEL[item.status]}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs italic text-muted-foreground">{item.purpose}</p>
                  {item.answer !== null ? (
                    <>
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.answer}</p>
                      <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground/80">
                        <FileSearch className="h-3 w-3" aria-hidden="true" />
                        Source: {item.source}
                      </p>
                    </>
                  ) : (
                    <p className="mt-2 text-sm text-muted-foreground">
                      The deal maker has not confirmed an answer yet. Raise it as an open question below if you need it
                      to price the risk.
                    </p>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
