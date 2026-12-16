import type { Deal, DocumentClassification } from "../types";

/**
 * Shared types for the AI Copilot (EPIC-08). Everything the copilot shows
 * the user is built from these: a cited statement, a recorded human
 * decision, and an append-only event describing what was asked, what was
 * returned and what the user did with it.
 *
 * The engine behind these types is the same deterministic mock the rest of
 * the platform uses (see lib/extraction.ts and lib/underwriting.ts). The
 * contracts are the real ones, so a model-backed engine can replace the
 * mock without touching the routes or the UI.
 */

export const COPILOT_ENGINE_VERSION = "stoa-copilot-mock-1";

export type FieldKey = keyof Deal["extractedFields"];

/** Confidence bands from the Extraction Layer Spec, section 7.2. */
export type FieldConfidenceBand = "AUTO_ACCEPT" | "SOFT_ACCEPT" | "REVIEW_REQUIRED" | "EXTRACTION_FAILED";

export type FieldDecisionAction = "CONFIRM" | "EDIT" | "REJECT";

export type FieldResolution = "CONFIRMED" | "HUMAN_OVERRIDE" | "REJECTED";

export interface FieldDecision {
  fieldKey: FieldKey;
  action: FieldDecisionAction;
  resolution: FieldResolution;
  /** The value the extraction produced, kept even after a human override. */
  originalValue: string | number;
  /** The value now in force. Null when the field was rejected. */
  value: string | number | null;
  reason?: string;
  decidedBy: string;
  decidedAt: string;
}

/**
 * Where a statement comes from. "document" points at a data room file that
 * passed the classification gate; "platform" points at a report the
 * platform itself computed (risk matrix, exclusion report, bids).
 */
export interface Citation {
  kind: "document" | "platform";
  documentId?: string;
  documentName: string;
  taxonomyClass?: DocumentClassification;
  pageRef?: number;
  excerpt: string;
  relevanceScore: number;
  snapshotHash: string;
  snapshotVersion: string;
}

export type CopilotEventType =
  | "ASK"
  | "REFINE"
  | "FIELD_DECISION"
  | "VERIFICATION_SUBMIT"
  | "UW_PREP"
  | "UW_CONFIRM"
  | "BID_COMPARE"
  | "BID_MEMO"
  | "BID_DECISION"
  | "INSTRUCTIONS"
  | "SELLER_REQUEST";

export type CopilotEventStatus = "OK" | "NO_SOURCE" | "BLOCKED";

export interface CopilotEvent {
  eventId: string;
  dealId: string;
  type: CopilotEventType;
  actorEmail: string;
  actorRole: string;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  status: CopilotEventStatus;
  engineVersion: string;
  instructionsVersion: number;
  snapshotHash: string;
  createdAt: string;
}

/** Deal-level steering the user gives the copilot. */
export interface CopilotInstructions {
  text: string;
  maxWords: number | null;
  version: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface UwConfirmation {
  questionNumber: number;
  answer: string;
  edited: boolean;
  /** Source the draft cited when it was confirmed; a changed source reopens the draft. */
  sourceAtConfirmation: string;
  confirmedBy: string;
  confirmedAt: string;
}

export interface SellerRequest {
  id: string;
  documentType: string;
  question: string;
  requestedBy: string;
  requestedAt: string;
}

export interface DealCopilotState {
  fieldDecisions: Partial<Record<FieldKey, FieldDecision>>;
  uwConfirmations: Record<string, UwConfirmation>;
  instructions: CopilotInstructions;
  sellerRequests: SellerRequest[];
  events: CopilotEvent[];
}

export const EMPTY_INSTRUCTIONS: CopilotInstructions = {
  text: "",
  maxWords: null,
  version: 0,
  updatedAt: null,
  updatedBy: null,
};

export function emptyCopilotState(): DealCopilotState {
  return {
    fieldDecisions: {},
    uwConfirmations: {},
    instructions: { ...EMPTY_INSTRUCTIONS },
    sellerRequests: [],
    events: [],
  };
}

/** Deals stored before the copilot existed carry no state; read through this. */
export function copilotStateOf(deal: Deal): DealCopilotState {
  const state = deal.copilot;
  if (!state) return emptyCopilotState();
  return {
    fieldDecisions: state.fieldDecisions ?? {},
    uwConfirmations: state.uwConfirmations ?? {},
    instructions: state.instructions ?? { ...EMPTY_INSTRUCTIONS },
    sellerRequests: state.sellerRequests ?? [],
    events: state.events ?? [],
  };
}

export type CopilotScreen = "overview" | "documents" | "risk" | "underwriting-call" | "bids";
