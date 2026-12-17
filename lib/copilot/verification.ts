import { formatCurrency } from "../premium";
import { WARRANTY_DEFINITIONS, type Deal } from "../types";
import { citableDocuments } from "./citations";
import type { FieldKey } from "./types";

export const FIELD_LABELS: Record<FieldKey, string> = {
  companyName: "Target Company",
  jurisdiction: "Jurisdiction",
  sector: "Sector",
  enterpriseValue: "Enterprise Value",
  targetDebt: "Target Debt",
  targetCash: "Target Cash",
  governingLaw: "Governing Law",
  disputeResolutionVenue: "Dispute Resolution Venue",
  signingDate: "Signing Date",
  scheduledClosingDate: "Scheduled Closing Date",
};

export const FIELD_KEYS = Object.keys(FIELD_LABELS) as FieldKey[];

const NUMERIC_FIELDS: readonly FieldKey[] = ["enterpriseValue", "targetDebt", "targetCash"];

export function formatFieldValue(key: FieldKey, value: string | number | null, currency: string): string {
  if (value === null) return "Not set";
  if (NUMERIC_FIELDS.includes(key)) return formatCurrency(Number(value), currency);
  return String(value);
}

export interface DealBriefing {
  documentsRead: number;
  documentsExcluded: number;
  lines: string[];
}

/** The "here is the deal as I understand it" summary at the top of the workspace. Read-only. */
export function buildDealBriefing(deal: Deal): DealBriefing {
  const included = citableDocuments(deal);
  const { currency } = deal.financials;

  const flagged = deal.warranties.filter((w) => w.flagStatus !== "Clear" || w.missingDisclosures.length > 0);
  const flaggedLabels = flagged.map(
    (w) => WARRANTY_DEFINITIONS.find((d) => d.identifier === w.warrantyIdentifier)?.label ?? w.warrantyIdentifier,
  );
  const missingCount = deal.warranties.reduce((total, w) => total + w.missingDisclosures.length, 0);

  return {
    documentsRead: included.length,
    documentsExcluded: deal.documents.length - included.length,
    lines: [
      `${deal.target.companyName} is a ${deal.target.sector} target in ${deal.target.jurisdiction}.`,
      `Enterprise value is ${formatCurrency(deal.financials.enterpriseValue, currency)}, with ${formatCurrency(deal.financials.targetDebt, currency)} of debt and ${formatCurrency(deal.financials.targetCash, currency)} of cash.`,
      `Signing is ${deal.timeline.signingDate} and closing is scheduled for ${deal.timeline.scheduledClosingDate}.`,
      `Governing law is ${deal.legal.governingLaw}; disputes go to ${deal.legal.disputeResolutionVenue}.`,
      flagged.length > 0
        ? `${flagged.length} of ${deal.warranties.length} warranties are flagged (${flaggedLabels.join(", ")}), with ${missingCount} missing disclosure${missingCount === 1 ? "" : "s"}.`
        : `None of the ${deal.warranties.length} warranties is flagged.`,
      `Data room quality is ${deal.ddQuality.compositeScore}/100 (${deal.ddQuality.tier}).`,
    ],
  };
}
