import { NextResponse } from "next/server";
import { copilotContext, copilotError, readJson } from "@/lib/copilot/api";
import { buildEvent, withCopilot } from "@/lib/copilot/events";
import type { FieldDecisionAction } from "@/lib/copilot/types";
import { applyFieldDecision, isFieldKey, verificationQueue } from "@/lib/copilot/verification";
import { getDealStore } from "@/lib/mock-store";

interface DecisionBody {
  action: FieldDecisionAction;
  value: unknown;
  reason: string;
}

const ACTIONS: readonly FieldDecisionAction[] = ["CONFIRM", "EDIT", "REJECT"];

/** Confirm, edit or reject one extracted field. Every decision is audited. */
export async function POST(request: Request, { params }: { params: { dealId: string; fieldKey: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const { actor } = context;

  if (!isFieldKey(params.fieldKey)) return copilotError(`Unknown field: ${params.fieldKey}`, 400);
  const fieldKey = params.fieldKey;

  const body = await readJson<DecisionBody>(request);
  if (!body.action || !ACTIONS.includes(body.action)) {
    return copilotError("action must be CONFIRM, EDIT or REJECT.", 400);
  }
  const action = body.action;

  let failure: string | null = null;
  const updated = await getDealStore().update(params.dealId, (current) => {
    const result = applyFieldDecision(current, fieldKey, {
      action,
      value: body.value,
      reason: body.reason,
      decidedBy: actor.email,
    });
    if (!result.ok) {
      failure = result.error;
      return undefined;
    }
    return withCopilot(
      result.deal,
      {},
      buildEvent(result.deal, actor, "FIELD_DECISION", { fieldKey, action, reason: body.reason ?? null }, { ...result.decision }),
    );
  });

  if (failure) return copilotError(failure, 400);
  if (!updated) return copilotError(`Deal ${params.dealId} not found.`, 404);

  const queue = verificationQueue(updated);
  return NextResponse.json({
    item: queue.find((item) => item.fieldKey === fieldKey),
    canRelease: queue.every((item) => !item.blocking),
    version: updated.version,
    snapshotHash: updated.snapshotHash,
  });
}
