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
  | "VERIFICATION_SUBMIT"
  | "BID_COMPARE"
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

export interface SellerRequest {
  id: string;
  documentType: string;
  question: string;
  requestedBy: string;
  requestedAt: string;
}

export interface DealCopilotState {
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
    instructions: state.instructions ?? { ...EMPTY_INSTRUCTIONS },
    sellerRequests: state.sellerRequests ?? [],
    events: state.events ?? [],
  };
}

export type CopilotScreen = "overview" | "documents" | "risk" | "underwriting-call" | "bids";
