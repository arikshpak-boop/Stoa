import type { Deal } from "../types";
import { COPILOT_ASKER_PREFIX, prepareUwAnswers, summarizeUwPrep } from "./uw-prep";

/**
 * The single most useful thing to do on a deal right now. One card, not a
 * feed: the first rule that matches wins.
 */

export interface NextAction {
  kind: "RELEASE" | "ANSWER_CARRIER" | "ANSWER_REFERRED" | "CONFIRM_DRAFTS" | "REVIEW_BIDS" | "CHASE_BIDS" | "NONE";
  title: string;
  detail: string;
  href: string | null;
  cta: string | null;
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

export function nextBestAction(deal: Deal): NextAction {
  const base = `/deals/${deal.id}`;

  if (deal.status === "Closed") {
    return { kind: "NONE", title: "Nothing needs you on this deal", detail: "The deal is closed.", href: null, cta: null };
  }

  if (deal.status === "Draft") {
    return {
      kind: "RELEASE",
      title: "Ready to release to carriers",
      detail: "This deal is a draft. Release the submission to the carriers on your distribution list.",
      href: `${base}#verification`,
      cta: "Open briefing",
    };
  }

  const openQuestions = (deal.underwritingQuestions ?? []).filter((q) => q.answer === null);
  const fromCarriers = openQuestions.filter((q) => !q.askedBy.startsWith(COPILOT_ASKER_PREFIX));
  if (fromCarriers.length > 0) {
    return {
      kind: "ANSWER_CARRIER",
      title: `${plural(fromCarriers.length, "carrier question")} awaiting your answer`,
      detail: `Asked by ${Array.from(new Set(fromCarriers.map((q) => q.askedBy))).join(", ")}. Carriers price tighter once these are answered.`,
      href: `${base}/underwriting-call`,
      cta: "Answer questions",
    };
  }

  const summary = summarizeUwPrep(prepareUwAnswers(deal));
  if (summary.referred > 0) {
    return {
      kind: "ANSWER_REFERRED",
      title: `${plural(summary.referred, "standard question")} could not be answered from the data room`,
      detail: "Answer them or upload the supporting documents before carriers ask.",
      href: `${base}/underwriting-call`,
      cta: "Open call prep",
    };
  }

  if (summary.drafts > 0) {
    return {
      kind: "CONFIRM_DRAFTS",
      title: `${plural(summary.drafts, "draft answer")} waiting for your confirmation`,
      detail: "Carriers see them as the AI briefing until you confirm or edit them.",
      href: `${base}/underwriting-call`,
      cta: "Review drafts",
    };
  }

  const pendingBids = deal.bids.filter((bid) => bid.bidStatus === "Pending");
  if (pendingBids.length > 0) {
    return {
      kind: "REVIEW_BIDS",
      title: `${plural(pendingBids.length, "bid")} ready to compare`,
      detail: `From ${pendingBids.map((bid) => bid.carrierName).join(", ")}.`,
      href: `${base}/bids`,
      cta: "Compare bids",
    };
  }

  return {
    kind: "CHASE_BIDS",
    title: "No bids yet",
    detail: "The submission is with carriers. Ask the panel for bids if it has been quiet.",
    href: `${base}/bids`,
    cta: "Open bids",
  };
}
