import { computeSnapshotHash } from "../hash";
import { formatCurrency } from "../premium";
import { computeWarrantyRiskProfile, generateExclusionReport } from "../risk-engine";
import { WARRANTY_DEFINITIONS, type Deal, type Sector, type WarrantyIdentifier } from "../types";
import { citableDocuments, documentCitation } from "./citations";
import {
  copilotStateOf,
  type Citation,
  type FieldConfidenceBand,
  type FieldDecision,
  type FieldDecisionAction,
  type FieldKey,
} from "./types";

/** Extraction Layer Spec, section 7.2. */
export const CONFIDENCE_THRESHOLDS = { autoAccept: 0.9, softAccept: 0.72, reviewRequired: 0.5 } as const;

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
const DATE_FIELDS: readonly FieldKey[] = ["signingDate", "scheduledClosingDate"];

const VALID_SECTORS: readonly Sector[] = [
  "SaaS / Technology",
  "Manufacturing",
  "Healthcare",
  "Financial Services",
  "Consumer & Retail",
  "Energy & Natural Resources",
  "Business Services",
];

const BAND_ORDER: Record<FieldConfidenceBand, number> = {
  EXTRACTION_FAILED: 0,
  REVIEW_REQUIRED: 1,
  SOFT_ACCEPT: 2,
  AUTO_ACCEPT: 3,
};

export function isFieldKey(value: string): value is FieldKey {
  return (FIELD_KEYS as string[]).includes(value);
}

/**
 * A field with no citable source is EXTRACTION_FAILED whatever confidence
 * the extractor reported: confidence without a source is not evidence.
 */
export function confidenceBand(confidence: number, hasCitableSource: boolean): FieldConfidenceBand {
  if (!hasCitableSource || confidence < CONFIDENCE_THRESHOLDS.reviewRequired) return "EXTRACTION_FAILED";
  if (confidence < CONFIDENCE_THRESHOLDS.softAccept) return "REVIEW_REQUIRED";
  if (confidence < CONFIDENCE_THRESHOLDS.autoAccept) return "SOFT_ACCEPT";
  return "AUTO_ACCEPT";
}

export function formatFieldValue(key: FieldKey, value: string | number | null, currency: string): string {
  if (value === null) return "Not set";
  if (NUMERIC_FIELDS.includes(key)) return formatCurrency(Number(value), currency);
  return String(value);
}

export interface VerificationItem {
  fieldKey: FieldKey;
  label: string;
  value: string | number;
  displayValue: string;
  confidence: number;
  band: FieldConfidenceBand;
  citation: Citation | null;
  decision: FieldDecision | null;
  /** True once a person has confirmed or corrected the field. */
  resolved: boolean;
  /** True when this field stops the deal from being released to carriers. */
  blocking: boolean;
}

export function verificationQueue(deal: Deal): VerificationItem[] {
  const decisions = copilotStateOf(deal).fieldDecisions;

  const items = FIELD_KEYS.map((fieldKey): VerificationItem => {
    const field = deal.extractedFields[fieldKey];
    const label = FIELD_LABELS[fieldKey];
    const displayValue = formatFieldValue(fieldKey, field.value, deal.financials.currency);
    const citation = documentCitation(
      deal,
      field.sourceDocument,
      field.sourcePage,
      `${label}: ${displayValue}`,
      field.confidence,
    );
    const band = confidenceBand(field.confidence, citation !== null);
    const decision = decisions[fieldKey] ?? null;
    const resolved = decision !== null && decision.resolution !== "REJECTED";
    const needsHuman = band === "REVIEW_REQUIRED" || band === "EXTRACTION_FAILED";

    return {
      fieldKey,
      label,
      value: field.value,
      displayValue,
      confidence: field.confidence,
      band,
      citation,
      decision,
      resolved,
      blocking: decision?.resolution === "REJECTED" || (needsHuman && !resolved),
    };
  });

  return items.sort((a, b) => BAND_ORDER[a.band] - BAND_ORDER[b.band]);
}

export function submissionBlockers(deal: Deal): VerificationItem[] {
  return verificationQueue(deal).filter((item) => item.blocking);
}

export interface DealBriefing {
  documentsRead: number;
  documentsExcluded: number;
  lines: string[];
  attention: Array<{ fieldKey: FieldKey; label: string; reason: string }>;
  readyCount: number;
  resolvedCount: number;
  totalFields: number;
  blockingCount: number;
}

/** The "here is the deal as I understand it" summary the workspace opens on. */
export function buildDealBriefing(deal: Deal): DealBriefing {
  const queue = verificationQueue(deal);
  const included = citableDocuments(deal);
  const excluded = deal.documents.length - included.length;
  const { currency } = deal.financials;

  const flagged = deal.warranties.filter((w) => w.flagStatus !== "Clear" || w.missingDisclosures.length > 0);
  const flaggedLabels = flagged.map(
    (w) => WARRANTY_DEFINITIONS.find((d) => d.identifier === w.warrantyIdentifier)?.label ?? w.warrantyIdentifier,
  );
  const missingCount = deal.warranties.reduce((total, w) => total + w.missingDisclosures.length, 0);

  const lines = [
    `${deal.target.companyName} is a ${deal.target.sector} target in ${deal.target.jurisdiction}.`,
    `Enterprise value is ${formatCurrency(deal.financials.enterpriseValue, currency)}, with ${formatCurrency(deal.financials.targetDebt, currency)} of debt and ${formatCurrency(deal.financials.targetCash, currency)} of cash.`,
    `Signing is ${deal.timeline.signingDate} and closing is scheduled for ${deal.timeline.scheduledClosingDate}.`,
    `Governing law is ${deal.legal.governingLaw}; disputes go to ${deal.legal.disputeResolutionVenue}.`,
    flagged.length > 0
      ? `${flagged.length} of ${deal.warranties.length} warranties are flagged (${flaggedLabels.join(", ")}), with ${missingCount} missing disclosure${missingCount === 1 ? "" : "s"}.`
      : `None of the ${deal.warranties.length} warranties is flagged.`,
    `Data room quality is ${deal.ddQuality.compositeScore}/100 (${deal.ddQuality.tier}).`,
  ];

  const attention = queue
    .filter((item) => item.blocking)
    .map((item) => ({
      fieldKey: item.fieldKey,
      label: item.label,
      reason:
        item.decision?.resolution === "REJECTED"
          ? "Rejected: enter the correct value."
          : item.citation === null
            ? "No source in a recognized data room document."
            : `Confidence ${Math.round(item.confidence * 100)}% is below the review threshold.`,
    }));

  return {
    documentsRead: included.length,
    documentsExcluded: excluded,
    lines,
    attention,
    readyCount: queue.filter((item) => !item.resolved && item.band === "AUTO_ACCEPT").length,
    resolvedCount: queue.filter((item) => item.resolved).length,
    totalFields: queue.length,
    blockingCount: attention.length,
  };
}

export type FieldDecisionResult = { ok: true; deal: Deal; decision: FieldDecision } | { ok: false; error: string };

function parseEditedValue(fieldKey: FieldKey, raw: unknown): { ok: true; value: string | number } | { ok: false; error: string } {
  if (NUMERIC_FIELDS.includes(fieldKey)) {
    const numeric = typeof raw === "number" ? raw : Number(String(raw ?? "").replace(/[^0-9.\-]/g, ""));
    if (!Number.isFinite(numeric) || numeric < 0) return { ok: false, error: "Enter a non-negative number." };
    if (fieldKey === "enterpriseValue" && numeric === 0) return { ok: false, error: "Enterprise value must be above zero." };
    return { ok: true, value: numeric };
  }

  const text = String(raw ?? "").trim();
  if (!text) return { ok: false, error: "Enter a value." };
  if (DATE_FIELDS.includes(fieldKey) && !/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return { ok: false, error: "Use the date format YYYY-MM-DD." };
  }
  if (fieldKey === "sector" && !(VALID_SECTORS as readonly string[]).includes(text)) {
    return { ok: false, error: `Sector must be one of: ${VALID_SECTORS.join(", ")}.` };
  }
  return { ok: true, value: text };
}

/** Writes an edited value into the deal's own terms, not just the extraction record. */
function applyValueToDeal(deal: Deal, fieldKey: FieldKey, value: string | number): Deal {
  const next: Deal = {
    ...deal,
    target: { ...deal.target },
    financials: { ...deal.financials },
    legal: { ...deal.legal },
    timeline: { ...deal.timeline },
    extractedFields: {
      ...deal.extractedFields,
      [fieldKey]: { ...deal.extractedFields[fieldKey], value },
    },
  };

  switch (fieldKey) {
    case "companyName":
      next.target.companyName = String(value);
      break;
    case "jurisdiction":
      next.target.jurisdiction = String(value);
      break;
    case "sector": {
      // Sector drives the risk model, so the warranty profile and the drafted
      // exclusions are recomputed against the corrected sector.
      next.target.sector = value as Sector;
      const missingDisclosuresByWarranty: Partial<Record<WarrantyIdentifier, string[]>> = {};
      for (const warranty of deal.warranties) {
        if (warranty.missingDisclosures.length > 0) {
          missingDisclosuresByWarranty[warranty.warrantyIdentifier] = warranty.missingDisclosures;
        }
      }
      next.warranties = computeWarrantyRiskProfile(deal.id, {
        sector: next.target.sector,
        documentCount: citableDocuments(deal).length,
        missingDisclosuresByWarranty,
      });
      next.exclusions = generateExclusionReport(deal.id, next.warranties);
      break;
    }
    case "enterpriseValue":
      next.financials.enterpriseValue = Number(value);
      break;
    case "targetDebt":
      next.financials.targetDebt = Number(value);
      break;
    case "targetCash":
      next.financials.targetCash = Number(value);
      break;
    case "governingLaw":
      next.legal.governingLaw = String(value);
      break;
    case "disputeResolutionVenue":
      next.legal.disputeResolutionVenue = String(value);
      break;
    case "signingDate":
      next.timeline.signingDate = String(value);
      break;
    case "scheduledClosingDate":
      next.timeline.scheduledClosingDate = String(value);
      break;
  }

  // Changing a deal term creates a new locked version instead of mutating v(n).
  next.version = deal.version + 1;
  next.snapshotHash = computeSnapshotHash({
    target: next.target,
    financials: next.financials,
    legal: next.legal,
    timeline: next.timeline,
    warranties: next.warranties,
    documentUris: next.documents.map((d) => `vdr://${next.id}/${d.id}/${d.fileName}`),
  });

  return next;
}

export interface FieldDecisionInput {
  action: FieldDecisionAction;
  value?: unknown;
  reason?: string;
  decidedBy: string;
}

/**
 * Applies one human decision to one field. Pure: the caller persists the
 * returned deal and writes the audit event.
 */
export function applyFieldDecision(deal: Deal, fieldKey: FieldKey, input: FieldDecisionInput): FieldDecisionResult {
  const state = copilotStateOf(deal);
  const previous = state.fieldDecisions[fieldKey];
  const field = deal.extractedFields[fieldKey];
  const originalValue = previous?.originalValue ?? field.value;
  const decidedAt = new Date().toISOString();

  if (input.action === "CONFIRM") {
    if (previous?.resolution === "REJECTED") {
      return { ok: false, error: "This field was rejected. Enter the correct value instead of confirming it." };
    }
    const decision: FieldDecision = {
      fieldKey,
      action: "CONFIRM",
      resolution: previous?.resolution === "HUMAN_OVERRIDE" ? "HUMAN_OVERRIDE" : "CONFIRMED",
      originalValue,
      value: field.value,
      reason: previous?.reason,
      decidedBy: input.decidedBy,
      decidedAt,
    };
    return { ok: true, deal: withDecision(deal, decision), decision };
  }

  if (input.action === "REJECT") {
    const decision: FieldDecision = {
      fieldKey,
      action: "REJECT",
      resolution: "REJECTED",
      originalValue,
      value: null,
      reason: input.reason?.trim() || undefined,
      decidedBy: input.decidedBy,
      decidedAt,
    };
    return { ok: true, deal: withDecision(deal, decision), decision };
  }

  const reason = input.reason?.trim();
  if (!reason) return { ok: false, error: "Give a reason for the change so the audit trail explains it." };

  const parsed = parseEditedValue(fieldKey, input.value);
  if (!parsed.ok) return parsed;

  const decision: FieldDecision = {
    fieldKey,
    action: "EDIT",
    resolution: "HUMAN_OVERRIDE",
    originalValue,
    value: parsed.value,
    reason,
    decidedBy: input.decidedBy,
    decidedAt,
  };
  return { ok: true, deal: withDecision(applyValueToDeal(deal, fieldKey, parsed.value), decision), decision };
}

function withDecision(deal: Deal, decision: FieldDecision): Deal {
  const state = copilotStateOf(deal);
  return {
    ...deal,
    copilot: { ...state, fieldDecisions: { ...state.fieldDecisions, [decision.fieldKey]: decision } },
  };
}
