import { randomUUID } from "crypto";
import type { Deal } from "../types";
import {
  COPILOT_ENGINE_VERSION,
  copilotStateOf,
  type CopilotEvent,
  type CopilotEventStatus,
  type CopilotEventType,
  type DealCopilotState,
} from "./types";

/** The log is append-only; the cap only bounds the size of the stored deal. */
const MAX_STORED_EVENTS = 500;

export interface CopilotActor {
  email: string;
  role: string;
}

export function buildEvent(
  deal: Deal,
  actor: CopilotActor,
  type: CopilotEventType,
  input: Record<string, unknown>,
  output: Record<string, unknown>,
  status: CopilotEventStatus = "OK",
): CopilotEvent {
  return {
    eventId: `cev_${randomUUID()}`,
    dealId: deal.id,
    type,
    actorEmail: actor.email,
    actorRole: actor.role,
    input,
    output,
    status,
    engineVersion: COPILOT_ENGINE_VERSION,
    instructionsVersion: copilotStateOf(deal).instructions.version,
    snapshotHash: deal.snapshotHash,
    createdAt: new Date().toISOString(),
  };
}

/** Returns the deal with `patch` merged into its copilot state and `event` appended. */
export function withCopilot(deal: Deal, patch: Partial<DealCopilotState>, event?: CopilotEvent): Deal {
  const current = copilotStateOf(deal);
  const events = event ? [...current.events, event].slice(-MAX_STORED_EVENTS) : current.events;
  return {
    ...deal,
    copilot: { ...current, ...patch, events },
    updatedAt: new Date().toISOString(),
  };
}
