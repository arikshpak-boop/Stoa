import { describe, expect, it } from "vitest";
import { buildDeal, type SeedSpec } from "../mock-store";
import { formatCurrency } from "../premium";
import { askDataRoom, buildPassages } from "./ask";
import { buildClientMemo, compareBids, matrixCellValues, normalizeWeights } from "./bid-comparison";
import { nextBestAction } from "./next-action";
import {
  carrierViewOfUwAnswers,
  confirmUwAnswers,
  ensureReferredOpenQuestions,
  prepareUwAnswers,
  summarizeUwPrep,
} from "./uw-prep";
import { applyFieldDecision, buildDealBriefing, confidenceBand, submissionBlockers, verificationQueue } from "./verification";

const BASE_SPEC: SeedSpec = {
  organizationName: "Meridian Capital Partners",
  target: { companyName: "Nimbus Cloud Systems, Inc.", jurisdiction: "Delaware, USA", sector: "SaaS / Technology" },
  financials: { enterpriseValue: 185_000_000, currency: "USD", targetDebt: 12_500_000, targetCash: 8_200_000 },
  legal: { governingLaw: "State of Delaware", disputeResolutionVenue: "AAA Arbitration, New York" },
  timeline: { signingDate: "2026-06-20", scheduledClosingDate: "2026-08-15" },
  status: "Submitted",
  documents: [
    { fileName: "SPA_Draft_v3.pdf", fileType: "pdf", sizeBytes: 4_200_000 },
    { fileName: "Financial_Model_FY25.xlsx", fileType: "xlsx", sizeBytes: 1_800_000 },
    { fileName: "Disclosure_Schedule.docx", fileType: "docx", sizeBytes: 620_000 },
  ],
  missingDisclosuresByWarranty: {
    "IP-01": ["Open-source license audit", "Patent assignment register"],
    "CONTR-01": ["Top-10 customer contract change-of-control clauses"],
  },
  bids: [
    { carrierName: "Euclid Transactional", limitAmount: 27_750_000, retentionAmount: 925_000, retentionTrigger: "Tipping", rateOnLinePercent: 2.8, underwritingFees: 45_000, expenseCap: 75_000, policyExpiration: "2033-08-15", bidStatus: "Pending", requestedExclusions: ["IP-01"], libraryExclusions: ["actual-knowledge"] },
    { carrierName: "Berkshire Hathaway (BHSI)", limitAmount: 18_500_000, retentionAmount: 740_000, retentionTrigger: "Erosion", rateOnLinePercent: 3.1, underwritingFees: 38_000, expenseCap: 60_000, policyExpiration: "2033-08-15", bidStatus: "Pending", requestedExclusions: ["IP-01", "CONTR-01"], libraryExclusions: ["actual-knowledge", "pfas"] },
  ],
};

const LOW_CONFIDENCE = {
  companyName: 0.99,
  jurisdiction: 0.95,
  sector: 0.9,
  enterpriseValue: 0.62,
  targetDebt: 0.55,
  targetCash: 0.45,
  governingLaw: 0.97,
  disputeResolutionVenue: 0.8,
  signingDate: 0.98,
  scheduledClosingDate: 0.7,
};

const deal = () => buildDeal(BASE_SPEC);
const lowConfidenceDeal = () => buildDeal({ ...BASE_SPEC, status: "Draft", bids: [], fieldConfidence: LOW_CONFIDENCE });

describe("field verification (WI-802)", () => {
  it("maps confidence to the spec's bands and fails any field without a citable source", () => {
    expect(confidenceBand(0.95, true)).toBe("AUTO_ACCEPT");
    expect(confidenceBand(0.8, true)).toBe("SOFT_ACCEPT");
    expect(confidenceBand(0.6, true)).toBe("REVIEW_REQUIRED");
    expect(confidenceBand(0.4, true)).toBe("EXTRACTION_FAILED");
    expect(confidenceBand(0.99, false)).toBe("EXTRACTION_FAILED");
  });

  it("orders the queue worst first and blocks release on unresolved low-confidence fields", () => {
    const queue = verificationQueue(lowConfidenceDeal());
    expect(queue[0]!.band).toBe("EXTRACTION_FAILED");
    expect(queue[0]!.fieldKey).toBe("targetCash");
    expect(queue.every((item) => item.citation !== null)).toBe(true);

    const blockers = submissionBlockers(lowConfidenceDeal()).map((item) => item.fieldKey).sort();
    expect(blockers).toEqual(["enterpriseValue", "scheduledClosingDate", "targetCash", "targetDebt"]);
  });

  it("treats a field sourced from an unrecognized document as failed, whatever its confidence", () => {
    const spec: SeedSpec = { ...BASE_SPEC, documents: [{ fileName: "Hotel_Invoice_March.pdf", fileType: "pdf", sizeBytes: 1000 }] };
    const queue = verificationQueue(buildDeal(spec));
    expect(queue.every((item) => item.band === "EXTRACTION_FAILED" && item.citation === null)).toBe(true);
  });

  it("unblocks a field when a person confirms it", () => {
    const result = applyFieldDecision(lowConfidenceDeal(), "targetDebt", { action: "CONFIRM", decidedBy: "a@b.com" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(submissionBlockers(result.deal).map((item) => item.fieldKey)).not.toContain("targetDebt");
  });

  it("keeps the original value, requires a reason, and cuts a new snapshot version on edit", () => {
    const original = lowConfidenceDeal();
    expect(applyFieldDecision(original, "enterpriseValue", { action: "EDIT", value: 200_000_000, decidedBy: "a@b.com" }).ok).toBe(false);

    const result = applyFieldDecision(original, "enterpriseValue", {
      action: "EDIT",
      value: "$200,000,000",
      reason: "Completion accounts figure",
      decidedBy: "a@b.com",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.decision.resolution).toBe("HUMAN_OVERRIDE");
    expect(result.decision.originalValue).toBe(185_000_000);
    expect(result.deal.financials.enterpriseValue).toBe(200_000_000);
    expect(result.deal.version).toBe(original.version + 1);
    expect(result.deal.snapshotHash).not.toBe(original.snapshotHash);
  });

  it("keeps a rejected field blocking until a value is entered", () => {
    const rejected = applyFieldDecision(deal(), "companyName", { action: "REJECT", decidedBy: "a@b.com" });
    expect(rejected.ok).toBe(true);
    if (!rejected.ok) return;
    expect(submissionBlockers(rejected.deal).map((item) => item.fieldKey)).toEqual(["companyName"]);
    expect(applyFieldDecision(rejected.deal, "companyName", { action: "CONFIRM", decidedBy: "a@b.com" }).ok).toBe(false);
  });

  it("briefs the deal and lists only the fields that need a person", () => {
    const briefing = buildDealBriefing(lowConfidenceDeal());
    expect(briefing.documentsRead).toBe(3);
    expect(briefing.blockingCount).toBe(4);
    expect(briefing.lines.length).toBeGreaterThanOrEqual(5);
    expect(buildDealBriefing(deal()).blockingCount).toBe(0);
  });
});

describe("ask the data room (WI-803)", () => {
  it("answers from the deal with a citation on every statement", () => {
    const result = askDataRoom(deal(), "What is the enterprise value?");
    expect(result.status).toBe("OK");
    expect(result.statements[0]!.text).toContain(formatCurrency(185_000_000, "USD"));
    expect(result.statements.every((s) => s.citations.length > 0)).toBe(true);
    expect(result.statements[0]!.citations[0]!.documentName).toBe("SPA_Draft_v3.pdf");
  });

  it("returns NO_SOURCE with no generated text when nothing relevant is found", () => {
    const result = askDataRoom(deal(), "What is the pension deficit?");
    expect(result.status).toBe("NO_SOURCE");
    expect(result.statements).toEqual([]);
    expect(result.suggestedDocumentType).toContain("pension");
  });

  it("never builds a passage from a field whose source failed the classification gate", () => {
    const spec: SeedSpec = { ...BASE_SPEC, documents: [{ fileName: "Hotel_Invoice_March.pdf", fileType: "pdf", sizeBytes: 1000 }] };
    const passages = buildPassages(buildDeal(spec));
    expect(passages.some((p) => p.id.startsWith("field:"))).toBe(false);
    expect(askDataRoom(buildDeal(spec), "What is the enterprise value?").status).toBe("NO_SOURCE");
  });

  it("explains a flagged warranty from the risk matrix", () => {
    const result = askDataRoom(deal(), "Why is IP ownership flagged?", { screen: "risk" });
    expect(result.status).toBe("OK");
    expect(result.statements[0]!.text).toContain("Open-source license audit");
    // A precise question is not padded with other flagged warranties.
    expect(result.statements.some((s) => s.text.includes("Material Contracts"))).toBe(false);
  });

  it("shortens and expands on refine, and honours a word limit", () => {
    const question = "Which disclosures are missing?";
    const normal = askDataRoom(deal(), question);
    expect(askDataRoom(deal(), question, { refine: "SHORTEN" }).statements).toHaveLength(1);
    expect(askDataRoom(deal(), question, { refine: "DETAIL" }).statements.length).toBeGreaterThanOrEqual(normal.statements.length);

    const limited = askDataRoom(deal(), question, {
      instructions: { text: "", maxWords: 10, version: 2, updatedAt: null, updatedBy: null },
    });
    expect(limited.statements).toHaveLength(1);
    expect(limited.instructionsVersion).toBe(2);
  });
});

describe("underwriting call prep (WI-804)", () => {
  it("never marks an engine answer VERIFIED on its own", () => {
    const answers = prepareUwAnswers(deal());
    expect(answers).toHaveLength(25);
    expect(answers.some((a) => a.status === "VERIFIED")).toBe(false);
    expect(summarizeUwPrep(answers).drafts).toBeGreaterThan(0);
  });

  it("shows carriers every answer, labelled by who stands behind it", () => {
    const view = carrierViewOfUwAnswers(prepareUwAnswers(deal()));
    expect(view).toHaveLength(25);
    expect(view.every((a) => a.answer.length > 0)).toBe(true);
    expect(view.every((a) => a.status === "AI_BRIEFING" || a.status === "REFER")).toBe(true);
  });

  it("raises one open question per referred question, once", () => {
    const original = deal();
    const referred = prepareUwAnswers(original).filter((a) => a.status === "REFER").length;
    expect(referred).toBeGreaterThan(0);

    const first = ensureReferredOpenQuestions(original);
    expect(first?.created).toHaveLength(referred);
    expect(first!.created.every((q) => q.briefingQuestionNumber !== undefined && q.answer === null)).toBe(true);
    expect(ensureReferredOpenQuestions(first!.deal)).toBeUndefined();
  });

  it("makes a confirmed draft visible to carriers and records who confirmed it", () => {
    const original = deal();
    const draft = prepareUwAnswers(original).find((a) => a.status === "AI_DRAFT")!;
    const result = confirmUwAnswers(original, [draft.number], "a@b.com", "Edited answer.");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const confirmed = prepareUwAnswers(result.deal).find((a) => a.number === draft.number)!;
    expect(confirmed.status).toBe("VERIFIED");
    expect(confirmed.answer).toBe("Edited answer.");
    expect(confirmed.edited).toBe(true);
    expect(confirmed.confirmedBy).toBe("a@b.com");

    const carrier = carrierViewOfUwAnswers(prepareUwAnswers(result.deal)).find((a) => a.number === draft.number)!;
    expect(carrier.answer).toBe("Edited answer.");
    expect(carrier.status).toBe("VERIFIED");
  });

  it("refuses to confirm a referred question and skips them in a category confirm", () => {
    const original = deal();
    const answers = prepareUwAnswers(original);
    const referred = answers.find((a) => a.status === "REFER")!;
    expect(confirmUwAnswers(original, [referred.number], "a@b.com").ok).toBe(false);

    const category = answers.filter((a) => a.category === referred.category).map((a) => a.number);
    const result = confirmUwAnswers(original, category, "a@b.com");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.confirmed).not.toContain(referred.number);
  });

  it("shows the deal maker's answer once the linked open question is answered", () => {
    const withQuestions = ensureReferredOpenQuestions(deal())!.deal;
    const target = withQuestions.underwritingQuestions!.find((q) => q.briefingQuestionNumber !== undefined)!;
    const answered = {
      ...withQuestions,
      underwritingQuestions: withQuestions.underwritingQuestions!.map((q) =>
        q.id === target.id ? { ...q, answer: "Confirmed with the CFO.", answeredAt: new Date().toISOString() } : q,
      ),
    };
    const item = prepareUwAnswers(answered).find((a) => a.number === target.briefingQuestionNumber)!;
    expect(item.status).toBe("ANSWERED");
    expect(item.answer).toBe("Confirmed with the CFO.");
  });
});

describe("bid comparison (WI-805, WI-808)", () => {
  it("computes total transaction value as gross premium plus fees", () => {
    const comparison = compareBids(deal());
    for (const column of comparison.columns) {
      expect(column.totalTransactionValue).toBeCloseTo(column.grossPremium + column.underwritingFees, 2);
    }
  });

  it("ranks deterministically and follows the weights", () => {
    const priceOnly = compareBids(deal(), { price: 1, retention: 0, coverage: 0 });
    const retentionOnly = compareBids(deal(), { price: 0, retention: 1, coverage: 0 });
    const byId = (c: ReturnType<typeof compareBids>) => c.columns.find((col) => col.bidId === c.recommendedBidId)!.carrierName;

    expect(byId(priceOnly)).toBe("Euclid Transactional");
    expect(byId(retentionOnly)).toBe("Berkshire Hathaway (BHSI)");
    expect(compareBids(deal(), { price: 1, retention: 0, coverage: 0 }).columns.map((c) => c.scores)).toEqual(
      priceOnly.columns.map((c) => c.scores),
    );
  });

  it("normalizes weights and falls back to equal thirds", () => {
    expect(normalizeWeights({ price: 2, retention: 1, coverage: 1 }).price).toBeCloseTo(0.5);
    expect(normalizeWeights({ price: 0, retention: 0, coverage: 0 }).coverage).toBeCloseTo(1 / 3);
  });

  it("does not rank a single bid", () => {
    const single = buildDeal({ ...BASE_SPEC, bids: [BASE_SPEC.bids[0]!] });
    const comparison = compareBids(single);
    expect(comparison.recommendedBidId).toBeNull();
    expect(comparison.summary).toEqual([]);
    expect(comparison.columns[0]!.rank).toBeNull();
  });

  it("keeps a declined bid in the matrix but out of the ranking", () => {
    const spec: SeedSpec = {
      ...BASE_SPEC,
      bids: [
        ...BASE_SPEC.bids,
        { ...BASE_SPEC.bids[1]!, carrierName: "Mosaic Insurance", rateOnLinePercent: 1.0, bidStatus: "Declined" },
      ],
    };
    const comparison = compareBids(buildDeal(spec), { price: 1, retention: 0, coverage: 0 });
    const declined = comparison.columns.find((c) => c.carrierName === "Mosaic Insurance")!;
    expect(comparison.columns).toHaveLength(3);
    expect(declined.rank).toBeNull();
    expect(comparison.columns.find((c) => c.bidId === comparison.recommendedBidId)!.carrierName).toBe("Euclid Transactional");
    expect(comparison.summary.join(" ")).not.toContain("Mosaic");
  });

  it("only quotes numbers that appear in the matrix", () => {
    const comparison = compareBids(deal());
    const allowed = new Set(matrixCellValues(comparison));
    const quoted = comparison.summary.join(" ").match(/\$[\d,]+|\d+(?:\.\d+)?%/g) ?? [];
    const weightPercents = new Set(["33%", "34%"]);
    expect(quoted.length).toBeGreaterThan(0);
    for (const value of quoted) {
      expect(allowed.has(value) || weightPercents.has(value)).toBe(true);
    }
  });

  it("separates requested, not requested and carrier-added exclusions", () => {
    const column = compareBids(deal()).columns.find((c) => c.carrierName === "Euclid Transactional")!;
    expect(column.exclusions.requested).toEqual(["IP Ownership (IP-01)"]);
    expect(column.exclusions.added).toHaveLength(1);
    expect(column.exclusionCount).toBe(2);
  });

  it("drafts a client memo that names the recommended carrier and its terms", () => {
    const original = deal();
    const comparison = compareBids(original);
    const top = comparison.columns.find((c) => c.bidId === comparison.recommendedBidId)!;
    const memo = buildClientMemo(original, comparison, { preparedBy: "a@b.com", organizationName: "Meridian", date: "2026-12-16" });
    expect(memo).toContain(`We recommend proceeding with ${top.carrierName}`);
    expect(memo).toContain(formatCurrency(top.totalTransactionValue, "USD"));
    expect(memo).toContain("decision support");
  });
});

describe("next best action (WI-809)", () => {
  it("puts unresolved fields first on a draft deal, then release", () => {
    const draft = lowConfidenceDeal();
    expect(nextBestAction(draft).kind).toBe("VERIFY_FIELDS");

    let resolved = draft;
    for (const blocker of submissionBlockers(draft)) {
      const result = applyFieldDecision(resolved, blocker.fieldKey, { action: "CONFIRM", decidedBy: "a@b.com" });
      if (result.ok) resolved = result.deal;
    }
    expect(nextBestAction(resolved).kind).toBe("RELEASE");
  });

  it("prioritizes a carrier's question over the deal maker's own prep", () => {
    const withCarrierQuestion = buildDeal({
      ...BASE_SPEC,
      underwritingQuestions: [{ question: "Any pending litigation?", askedBy: "Euclid Transactional", answer: null }],
    });
    expect(nextBestAction(withCarrierQuestion).kind).toBe("ANSWER_CARRIER");
    expect(nextBestAction(deal()).kind).toBe("ANSWER_REFERRED");
  });

  it("has nothing to do on a closed deal", () => {
    expect(nextBestAction(buildDeal({ ...BASE_SPEC, status: "Closed" })).kind).toBe("NONE");
  });
});
