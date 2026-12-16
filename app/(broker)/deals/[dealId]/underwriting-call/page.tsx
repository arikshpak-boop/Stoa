import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, PhoneCall } from "lucide-react";
import { getDealStore } from "@/lib/mock-store";
import { UNDERWRITING_CATEGORIES } from "@/lib/underwriting";
import { ensureReferredOpenQuestions, prepareUwAnswers, summarizeUwPrep } from "@/lib/copilot/uw-prep";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { UwPrepPanel } from "@/components/copilot/UwPrepPanel";
import { OpenQuestionsPanel } from "@/components/underwriting/OpenQuestionsPanel";

export default async function BrokerUnderwritingCallPage({ params }: { params: { dealId: string } }) {
  // Prep is ready when the page opens: referred standard questions are raised
  // as open questions here for deals created before call prep existed.
  const store = getDealStore();
  const deal =
    (await store.update(params.dealId, (current) =>
      current.status === "Draft" ? undefined : ensureReferredOpenQuestions(current)?.deal,
    )) ?? (await store.get(params.dealId));

  if (!deal) {
    notFound();
  }

  const answers = prepareUwAnswers(deal);
  const questions = deal.underwritingQuestions ?? [];
  const pendingCount = questions.filter((q) => q.answer === null).length;

  return (
    <div className="mx-auto max-w-5xl px-8 py-10">
      <Button variant="ghost" size="sm" asChild className="mb-4 -ml-2">
        <Link href={`/deals/${deal.id}`}>
          <ArrowLeft className="mr-1.5 h-4 w-4" />
          Back to {deal.target.companyName}
        </Link>
      </Button>

      <div className="flex items-center gap-3">
        <PhoneCall className="h-5 w-5 text-accent" aria-hidden="true" />
        <h1 className="text-2xl font-semibold tracking-tight text-primary">Underwriting Call</h1>
        {pendingCount > 0 && <Badge variant="warning">{pendingCount} awaiting your answer</Badge>}
      </div>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        Carriers reviewing {deal.target.companyName} ask their remaining questions here. Verify each with your insured
        and reply on-platform — every answer is appended to the risk report and gives carriers the comfort to bid
        tighter premiums.
      </p>

      <div id="open-questions" className="mt-8 scroll-mt-6">
        <OpenQuestionsPanel dealId={deal.id} questions={questions} mode="broker" />
      </div>

      <div className="mt-10">
        <h2 className="text-lg font-semibold tracking-tight text-primary">The 25 standard questions</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          The copilot drafted an answer to each question from your submission package. Carriers see these as the AI
          briefing; an answer you confirm or edit is shown to them as verified by you. Open a category to read, edit
          and confirm.
        </p>
        <div className="mt-4">
          <UwPrepPanel
            dealId={deal.id}
            answers={answers}
            summary={summarizeUwPrep(answers)}
            categories={UNDERWRITING_CATEGORIES}
          />
        </div>
      </div>
    </div>
  );
}
