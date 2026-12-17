import { describe, expect, it } from "vitest";
import { buildDeal, withoutAutoRaisedQuestions, type SeedSpec } from "../mock-store";
import { formatCurrency } from "../premium";
import { askDataRoom, buildPassages } from "./ask";
import { compareBids, matrixCellValues, normalizeWeights } from "./bid-comparison";
import { nextBestAction } from "./next-action";
import { buildDealBriefing } from "./verification";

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

const deal = () => buildDeal(BASE_SPEC);

describe("deal briefing (WI-802)", () => {
  it("summarizes the deal and counts the documents it read", () => {
    const briefing = buildDealBriefing(deal());
    expect(briefing.documentsRead).toBe(3);
    expect(briefing.documentsExcluded).toBe(0);
    expect(briefing.lines.length).toBeGreaterThanOrEqual(5);
    expect(briefing.lines.join(" ")).toContain("Nimbus Cloud Systems, Inc.");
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

  it("honours a word limit set in the steering instructions", () => {
    const limited = askDataRoom(deal(), "Which disclosures are missing?", {
      instructions: { text: "", maxWords: 10, version: 2, updatedAt: null, updatedBy: null },
    });
    expect(limited.statements).toHaveLength(1);
    expect(limited.instructionsVersion).toBe(2);
  });
});

describe("bid comparison (WI-805)", () => {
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
});

describe("next best action (WI-809)", () => {
  it("offers release on a draft deal", () => {
    expect(nextBestAction(buildDeal({ ...BASE_SPEC, status: "Draft", bids: [] })).kind).toBe("RELEASE");
  });

  it("puts a carrier's open question ahead of comparing bids", () => {
    const withCarrierQuestion = buildDeal({
      ...BASE_SPEC,
      underwritingQuestions: [{ question: "Any pending litigation?", askedBy: "Euclid Transactional", answer: null }],
    });
    expect(nextBestAction(withCarrierQuestion).kind).toBe("ANSWER_CARRIER");
    expect(nextBestAction(deal()).kind).toBe("REVIEW_BIDS");
  });

  it("has nothing to do on a closed deal", () => {
    expect(nextBestAction(buildDeal({ ...BASE_SPEC, status: "Closed" })).kind).toBe("NONE");
  });
});

describe("legacy auto-raised questions", () => {
  it("drops unanswered auto-raised questions on read and keeps answered and carrier ones", () => {
    const base = buildDeal({
      ...BASE_SPEC,
      underwritingQuestions: [{ question: "Any pending litigation?", askedBy: "Euclid Transactional", answer: null }],
    });
    const carrierQuestion = base.underwritingQuestions![0]!;
    const legacy = {
      ...base,
      underwritingQuestions: [
        carrierQuestion,
        { ...carrierQuestion, id: "auto-open", briefingQuestionNumber: 7 },
        { ...carrierQuestion, id: "auto-answered", briefingQuestionNumber: 9, answer: "Confirmed.", answeredAt: "2026-12-16T10:00:00Z" },
      ],
    };
    const ids = withoutAutoRaisedQuestions(legacy).underwritingQuestions!.map((q) => q.id);
    expect(ids).toEqual([carrierQuestion.id, "auto-answered"]);
    expect(withoutAutoRaisedQuestions(base)).toBe(base);
  });
});
