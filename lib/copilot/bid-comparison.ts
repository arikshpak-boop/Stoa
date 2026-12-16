import { libraryExclusionById } from "../exclusion-library";
import { calculatePremium, formatCurrency } from "../premium";
import { WARRANTY_DEFINITIONS, type Bid, type Deal, type WarrantyIdentifier } from "../types";

/**
 * Bid comparison: one normalized matrix, a deterministic weighted ranking
 * and a plain-language summary built only from numbers in the matrix.
 * The ranking is decision support; it never accepts or declines anything.
 */

export interface BidWeights {
  price: number;
  retention: number;
  coverage: number;
}

export const DEFAULT_BID_WEIGHTS: BidWeights = { price: 1, retention: 1, coverage: 1 };

export interface BidExclusionDiff {
  /** Drafted on the deal's exclusion report and requested by this carrier. */
  requested: string[];
  /** Drafted on the report but not requested by this carrier. */
  notRequested: string[];
  /** Added by the carrier beyond the drafted set (library and custom). */
  added: string[];
}

export interface BidComparisonColumn {
  bidId: string;
  carrierName: string;
  bidStatus: Bid["bidStatus"];
  limitAmount: number;
  limitPercentOfEv: number;
  rateOnLinePercent: number;
  grossPremium: number;
  underwritingFees: number;
  totalTransactionValue: number;
  /** Total cost as a percentage of the limit: comparable across different limits. */
  costPercentOfLimit: number;
  retentionAmount: number;
  retentionTrigger: Bid["retentionTrigger"];
  expenseCap: number;
  policyExpiration: string;
  exclusionCount: number;
  exclusions: BidExclusionDiff;
  scores: { price: number; retention: number; coverage: number; total: number };
  rank: number | null;
}

export interface BidComparison {
  currency: string;
  weights: BidWeights;
  columns: BidComparisonColumn[];
  /** Null when fewer than two bids are in: nothing to rank. */
  recommendedBidId: string | null;
  summary: string[];
}

const WARRANTY_LABEL = new Map<WarrantyIdentifier, string>(WARRANTY_DEFINITIONS.map((d) => [d.identifier, d.label]));

function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function normalizeWeights(input: Partial<BidWeights> | undefined): BidWeights {
  const clean = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
  const weights = {
    price: clean(input?.price, DEFAULT_BID_WEIGHTS.price),
    retention: clean(input?.retention, DEFAULT_BID_WEIGHTS.retention),
    coverage: clean(input?.coverage, DEFAULT_BID_WEIGHTS.coverage),
  };
  const total = weights.price + weights.retention + weights.coverage;
  if (total <= 0) return { price: 1 / 3, retention: 1 / 3, coverage: 1 / 3 };
  return { price: weights.price / total, retention: weights.retention / total, coverage: weights.coverage / total };
}

function exclusionDiff(deal: Deal, bid: Bid): BidExclusionDiff {
  const drafted = deal.exclusions.map((clause) => clause.warrantyIdentifier);
  const requestedIds = bid.requestedExclusions ?? [];
  const label = (id: WarrantyIdentifier) => `${WARRANTY_LABEL.get(id) ?? id} (${id})`;

  return {
    requested: requestedIds.map(label),
    notRequested: drafted.filter((id) => !requestedIds.includes(id)).map(label),
    added: [
      ...(bid.libraryExclusions ?? []).map((id) => libraryExclusionById(id)?.name ?? id),
      ...(bid.customExclusions ?? []).map((exclusion) => exclusion.title),
    ],
  };
}

/** Lower is better: the best value scores 1, others score best/value. */
function lowerIsBetter(value: number, best: number): number {
  if (value <= 0) return 1;
  return round(best / value, 4);
}

export function compareBids(deal: Deal, weightInput?: Partial<BidWeights>): BidComparison {
  const weights = normalizeWeights(weightInput);
  const { currency } = deal.financials;

  const base = deal.bids.map((bid) => {
    const calc = calculatePremium({
      limitAmount: bid.limitAmount,
      rateOnLinePercent: bid.rateOnLinePercent,
      underwritingFees: bid.underwritingFees,
    });
    const exclusions = exclusionDiff(deal, bid);
    return {
      bid,
      calc,
      exclusions,
      exclusionCount: exclusions.requested.length + exclusions.added.length,
      costPercentOfLimit: bid.limitAmount > 0 ? round((calc.totalTransactionValue / bid.limitAmount) * 100) : 0,
    };
  });

  // Declined bids stay in the matrix for reference but are not ranked.
  const active = base.filter((entry) => entry.bid.bidStatus !== "Declined");
  const rankable = active.length >= 2;
  const bestCost = Math.min(...active.map((b) => b.costPercentOfLimit));
  const bestRetention = Math.min(...active.map((b) => b.bid.retentionAmount));
  const maxLimit = Math.max(...active.map((b) => b.bid.limitAmount));
  const minExclusions = Math.min(...active.map((b) => b.exclusionCount));

  const scored = base.map((entry) => {
    if (!rankable || entry.bid.bidStatus === "Declined") {
      return { ...entry, scores: { price: 0, retention: 0, coverage: 0, total: 0 } };
    }
    const price = lowerIsBetter(entry.costPercentOfLimit, bestCost);
    const retention = lowerIsBetter(entry.bid.retentionAmount, bestRetention);
    // Coverage breadth: half the size of the limit, half how few exclusions.
    const coverage = round(
      0.5 * (maxLimit > 0 ? entry.bid.limitAmount / maxLimit : 1) +
        0.5 * ((minExclusions + 1) / (entry.exclusionCount + 1)),
      4,
    );
    const total = round(weights.price * price + weights.retention * retention + weights.coverage * coverage, 4);
    return { ...entry, scores: { price, retention, coverage, total } };
  });

  const order = scored
    .filter((entry) => entry.bid.bidStatus !== "Declined")
    .sort((a, b) => b.scores.total - a.scores.total || a.bid.carrierName.localeCompare(b.bid.carrierName));

  const columns: BidComparisonColumn[] = scored.map((entry) => ({
    bidId: entry.bid.id,
    carrierName: entry.bid.carrierName,
    bidStatus: entry.bid.bidStatus,
    limitAmount: entry.bid.limitAmount,
    limitPercentOfEv: entry.bid.limitPercentOfEv,
    rateOnLinePercent: entry.bid.rateOnLinePercent,
    grossPremium: entry.calc.grossPremium,
    underwritingFees: entry.bid.underwritingFees,
    totalTransactionValue: entry.calc.totalTransactionValue,
    costPercentOfLimit: entry.costPercentOfLimit,
    retentionAmount: entry.bid.retentionAmount,
    retentionTrigger: entry.bid.retentionTrigger,
    expenseCap: entry.bid.expenseCap,
    policyExpiration: entry.bid.policyExpiration,
    exclusionCount: entry.exclusionCount,
    exclusions: entry.exclusions,
    scores: entry.scores,
    rank: rankable && entry.bid.bidStatus !== "Declined" ? order.findIndex((o) => o.bid.id === entry.bid.id) + 1 : null,
  }));

  const recommended = rankable ? columns.find((column) => column.rank === 1) ?? null : null;

  return {
    currency,
    weights,
    columns,
    recommendedBidId: recommended?.bidId ?? null,
    summary: recommended
      ? buildSummary(columns.filter((column) => column.rank !== null), recommended, weights, currency)
      : [],
  };
}

function percent(weight: number): string {
  return `${Math.round(weight * 100)}%`;
}

function buildSummary(
  columns: BidComparisonColumn[],
  top: BidComparisonColumn,
  weights: BidWeights,
  currency: string,
): string[] {
  const cheapest = [...columns].sort((a, b) => a.costPercentOfLimit - b.costPercentOfLimit)[0]!;
  const lowestRetention = [...columns].sort((a, b) => a.retentionAmount - b.retentionAmount)[0]!;
  const largestLimit = [...columns].sort((a, b) => b.limitAmount - a.limitAmount)[0]!;
  const fewestExclusions = [...columns].sort((a, b) => a.exclusionCount - b.exclusionCount)[0]!;

  const lines = [
    `With weights of ${percent(weights.price)} price, ${percent(weights.retention)} retention and ${percent(weights.coverage)} coverage, ${top.carrierName} ranks first of ${columns.length} bids.`,
    `${cheapest.carrierName} is the lowest cost relative to limit at ${cheapest.costPercentOfLimit}% (${formatCurrency(cheapest.totalTransactionValue, currency)} total for a ${formatCurrency(cheapest.limitAmount, currency)} limit).`,
    `${lowestRetention.carrierName} has the lowest retention at ${formatCurrency(lowestRetention.retentionAmount, currency)} (${lowestRetention.retentionTrigger}).`,
    `${largestLimit.carrierName} offers the largest limit at ${formatCurrency(largestLimit.limitAmount, currency)}; ${fewestExclusions.carrierName} asks for the fewest exclusions (${fewestExclusions.exclusionCount}).`,
  ];

  const tradeOffs = [
    top.bidId !== cheapest.bidId ? "is not the cheapest relative to limit" : null,
    top.bidId !== lowestRetention.bidId ? "does not have the lowest retention" : null,
    top.bidId !== fewestExclusions.bidId ? "asks for more exclusions than the leanest bid" : null,
  ].filter((entry): entry is string => entry !== null);

  lines.push(
    tradeOffs.length > 0
      ? `Trade-off: ${top.carrierName} ${tradeOffs.join(" and ")}.`
      : `${top.carrierName} leads on every criterion.`,
  );

  return lines;
}

/** Every value a summary or memo is allowed to quote, as rendered. */
export function matrixCellValues(comparison: BidComparison): string[] {
  const { currency } = comparison;
  return comparison.columns.flatMap((column) => [
    formatCurrency(column.limitAmount, currency),
    formatCurrency(column.grossPremium, currency),
    formatCurrency(column.underwritingFees, currency),
    formatCurrency(column.totalTransactionValue, currency),
    formatCurrency(column.retentionAmount, currency),
    formatCurrency(column.expenseCap, currency),
    `${column.rateOnLinePercent}%`,
    `${column.costPercentOfLimit}%`,
    `${column.limitPercentOfEv}%`,
    String(column.exclusionCount),
  ]);
}

export interface ClientMemoInput {
  preparedBy: string;
  organizationName: string;
  date: string;
}

/** A client-ready recommendation memo in the broker's own name, as Markdown. */
export function buildClientMemo(deal: Deal, comparison: BidComparison, input: ClientMemoInput): string {
  const { currency } = comparison;
  const top = comparison.columns.find((column) => column.bidId === comparison.recommendedBidId);
  const ordered = [...comparison.columns].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  const money = (value: number) => formatCurrency(value, currency);

  const lines: string[] = [
    `# W&I insurance: bid recommendation for ${deal.target.companyName}`,
    "",
    `Prepared by ${input.preparedBy}, ${input.organizationName}`,
    `Date: ${input.date}`,
    `Submission: version v${deal.version}, snapshot ${deal.snapshotHash.slice(0, 16)}`,
    "",
    "## Recommendation",
    "",
    top
      ? `We recommend proceeding with ${top.carrierName}: a ${money(top.limitAmount)} limit at ${top.rateOnLinePercent}% rate on line, total cost ${money(top.totalTransactionValue)}, retention ${money(top.retentionAmount)} (${top.retentionTrigger}).`
      : "Only one bid has been received, so there is no comparison to rank yet.",
    "",
    ...comparison.summary.map((line) => `- ${line}`),
    "",
    "## Bids compared",
    "",
    "| Rank | Carrier | Limit | Rate on line | Gross premium | Fees | Total cost | Cost % of limit | Retention | Exclusions |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...ordered.map(
      (c) =>
        `| ${c.rank ?? "n/a"} | ${c.carrierName} | ${money(c.limitAmount)} | ${c.rateOnLinePercent}% | ${money(c.grossPremium)} | ${money(c.underwritingFees)} | ${money(c.totalTransactionValue)} | ${c.costPercentOfLimit}% | ${money(c.retentionAmount)} (${c.retentionTrigger}) | ${c.exclusionCount} |`,
    ),
    "",
    "## Exclusions by carrier",
    "",
  ];

  for (const column of ordered) {
    lines.push(`**${column.carrierName}**`, "");
    lines.push(`- Requested from the drafted report: ${column.exclusions.requested.join(", ") || "none"}`);
    lines.push(`- Drafted but not requested: ${column.exclusions.notRequested.join(", ") || "none"}`);
    lines.push(`- Added by the carrier: ${column.exclusions.added.join(", ") || "none"}`, "");
  }

  lines.push(
    "## How the ranking was calculated",
    "",
    `Weights: price ${percent(comparison.weights.price)}, retention ${percent(comparison.weights.retention)}, coverage breadth ${percent(comparison.weights.coverage)}.`,
    "Price is total cost (gross premium plus underwriting fees) as a percentage of the limit. Coverage breadth combines the size of the limit with the number of exclusions requested.",
    "",
    "This memo is decision support prepared with Stoa Copilot and reviewed by the broker named above. It is not a coverage opinion. Final terms are those in the carrier's binding quote.",
  );

  return lines.join("\n");
}
