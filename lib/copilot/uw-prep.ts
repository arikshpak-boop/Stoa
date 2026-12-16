import { randomUUID } from "crypto";
import { generateUnderwritingBriefing, type UnderwritingCategory } from "../underwriting";
import type { Deal, UnderwritingOpenQuestion } from "../types";
import { documentCitation, platformCitation } from "./citations";
import { copilotStateOf, type Citation, type CopilotInstructions, type UwConfirmation } from "./types";

/**
 * Underwriting call prep. The 25 standard answers the briefing engine
 * produces are drafts until a person confirms them:
 *
 *   AI_DRAFT   drafted by the engine; carriers see it labelled "AI briefing"
 *   VERIFIED   confirmed or edited by the deal maker; carriers see it as verified
 *   REFER      no supportable answer; an open question is raised
 *   ANSWERED   the deal maker answered that open question
 *
 * The engine alone can never produce VERIFIED.
 */

export type UwAnswerStatus = "AI_DRAFT" | "VERIFIED" | "REFER" | "ANSWERED";

export const COPILOT_ASKER_PREFIX = "Stoa Copilot";

export interface PreparedUwAnswer {
  number: number;
  category: UnderwritingCategory;
  question: string;
  purpose: string;
  /** What the engine drafted (or its reason for referring the question). */
  draftAnswer: string;
  /** What is in force: the confirmed text, the deal maker's answer, or the draft. */
  answer: string;
  source: string;
  citation: Citation | null;
  status: UwAnswerStatus;
  edited: boolean;
  confirmedBy: string | null;
  confirmedAt: string | null;
  openQuestionId: string | null;
}

function limitWords(text: string, maxWords: number | null): string {
  if (!maxWords) return text;
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return text;
  return `${words.slice(0, maxWords).join(" ")}…`;
}

export function prepareUwAnswers(deal: Deal, instructions?: CopilotInstructions): PreparedUwAnswer[] {
  const state = copilotStateOf(deal);
  const steering = instructions ?? state.instructions;
  const openQuestions = deal.underwritingQuestions ?? [];

  return generateUnderwritingBriefing(deal).map((item): PreparedUwAnswer => {
    const linked = openQuestions.find((q) => q.briefingQuestionNumber === item.number) ?? null;

    if (item.status === "Refer to Deal Maker") {
      const answered = linked !== null && linked.answer !== null;
      return {
        number: item.number,
        category: item.category,
        question: item.question,
        purpose: item.purpose,
        draftAnswer: item.answer,
        answer: answered ? linked!.answer! : item.answer,
        source: answered ? "Deal maker response" : item.source,
        citation: answered ? platformCitation(deal, "Underwriting Call: Deal Maker Response", linked!.answer!) : null,
        status: answered ? "ANSWERED" : "REFER",
        edited: false,
        confirmedBy: null,
        confirmedAt: answered ? linked!.answeredAt : null,
        openQuestionId: linked?.id ?? null,
      };
    }

    const citation =
      documentCitation(deal, item.source, undefined, item.answer) ?? platformCitation(deal, item.source, item.answer);
    const confirmation: UwConfirmation | undefined = state.uwConfirmations[String(item.number)];
    // A confirmation stands only while the draft still cites the same source.
    const stillValid = confirmation !== undefined && confirmation.sourceAtConfirmation === item.source;
    const draftAnswer = limitWords(item.answer, steering.maxWords);

    return {
      number: item.number,
      category: item.category,
      question: item.question,
      purpose: item.purpose,
      draftAnswer,
      answer: stillValid ? confirmation!.answer : draftAnswer,
      source: item.source,
      citation,
      status: stillValid ? "VERIFIED" : "AI_DRAFT",
      edited: stillValid ? confirmation!.edited : false,
      confirmedBy: stillValid ? confirmation!.confirmedBy : null,
      confirmedAt: stillValid ? confirmation!.confirmedAt : null,
      openQuestionId: null,
    };
  });
}

export interface UwPrepSummary {
  total: number;
  drafts: number;
  verified: number;
  referred: number;
  answered: number;
}

export function summarizeUwPrep(answers: PreparedUwAnswer[]): UwPrepSummary {
  const count = (status: UwAnswerStatus) => answers.filter((a) => a.status === status).length;
  return {
    total: answers.length,
    drafts: count("AI_DRAFT"),
    verified: count("VERIFIED"),
    referred: count("REFER"),
    answered: count("ANSWERED"),
  };
}

/**
 * Raises one open question per referred standard question. Idempotent:
 * returns undefined when every referred question already has one.
 */
export function ensureReferredOpenQuestions(deal: Deal): { deal: Deal; created: UnderwritingOpenQuestion[] } | undefined {
  const existing = deal.underwritingQuestions ?? [];
  const now = new Date().toISOString();

  const created = generateUnderwritingBriefing(deal)
    .filter((item) => item.status === "Refer to Deal Maker")
    .filter((item) => !existing.some((q) => q.briefingQuestionNumber === item.number))
    .map(
      (item): UnderwritingOpenQuestion => ({
        id: randomUUID(),
        dealId: deal.id,
        question: item.question,
        askedBy: `${COPILOT_ASKER_PREFIX} (standard question Q${item.number})`,
        askedAt: now,
        answer: null,
        answeredAt: null,
        briefingQuestionNumber: item.number,
      }),
    );

  if (created.length === 0) return undefined;
  return { deal: { ...deal, underwritingQuestions: [...existing, ...created], updatedAt: now }, created };
}

export type UwConfirmResult = { ok: true; deal: Deal; confirmed: number[] } | { ok: false; error: string };

/** Confirms drafts as VERIFIED. `editedAnswer` applies only to a single question. */
export function confirmUwAnswers(
  deal: Deal,
  questionNumbers: number[],
  confirmedBy: string,
  editedAnswer?: string,
): UwConfirmResult {
  const prepared = prepareUwAnswers(deal);
  const state = copilotStateOf(deal);
  const confirmations = { ...state.uwConfirmations };
  const confirmedAt = new Date().toISOString();
  const confirmed: number[] = [];

  for (const number of questionNumbers) {
    const item = prepared.find((answer) => answer.number === number);
    if (!item) return { ok: false, error: `Question ${number} does not exist.` };
    if (item.status === "REFER" || item.status === "ANSWERED") {
      if (questionNumbers.length === 1) {
        return { ok: false, error: "This question has no draft to confirm. Answer it in Open Questions." };
      }
      continue;
    }

    const edited = editedAnswer?.trim();
    const answer = questionNumbers.length === 1 && edited ? edited : item.answer;
    confirmations[String(number)] = {
      questionNumber: number,
      answer,
      edited: answer !== item.draftAnswer,
      sourceAtConfirmation: item.source,
      confirmedBy,
      confirmedAt,
    };
    confirmed.push(number);
  }

  return { ok: true, deal: { ...deal, copilot: { ...state, uwConfirmations: confirmations } }, confirmed };
}

/**
 * What a carrier sees. Every answer is shown; the status tells the carrier
 * whether a person stands behind it. An AI briefing answer is the engine's
 * draft from the submission package, not yet confirmed by the deal maker.
 */
export type CarrierUwStatus = "VERIFIED" | "ANSWERED" | "AI_BRIEFING" | "REFER";

export interface CarrierUwAnswer {
  number: number;
  category: UnderwritingCategory;
  question: string;
  purpose: string;
  answer: string;
  source: string;
  status: CarrierUwStatus;
}

export function carrierViewOfUwAnswers(answers: PreparedUwAnswer[]): CarrierUwAnswer[] {
  return answers.map((item) => ({
    number: item.number,
    category: item.category,
    question: item.question,
    purpose: item.purpose,
    answer: item.answer,
    source: item.source,
    status: item.status === "AI_DRAFT" ? "AI_BRIEFING" : item.status,
  }));
}
