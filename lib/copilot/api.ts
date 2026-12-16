import { NextResponse } from "next/server";
import { getServerSession } from "../get-session";
import { getDealStore } from "../mock-store";
import type { Deal } from "../types";
import type { CopilotActor } from "./events";

/**
 * Role scope for every copilot route: only the deal-making side may use
 * it. Carriers are refused outright, so a draft answer, a field decision
 * or the audit trail can never be read from the carrier portal.
 */
export type CopilotContext = { ok: true; actor: CopilotActor; deal: Deal } | { ok: false; response: NextResponse<{ error: string }> };

export function copilotError(error: string, status: number): NextResponse<{ error: string }> {
  return NextResponse.json({ error }, { status });
}

export async function copilotContext(dealId: string): Promise<CopilotContext> {
  const session = getServerSession();
  if (!session) return { ok: false, response: copilotError("Sign in to use the copilot.", 401) };
  if (session.role !== "Broker" && session.role !== "Admin") {
    return { ok: false, response: copilotError("The copilot is available to deal makers only.", 403) };
  }

  const deal = await getDealStore().get(dealId);
  if (!deal) return { ok: false, response: copilotError(`Deal ${dealId} not found.`, 404) };

  return { ok: true, actor: { email: session.email, role: session.role }, deal };
}

export async function readJson<T>(request: Request): Promise<Partial<T>> {
  try {
    return (await request.json()) as Partial<T>;
  } catch {
    return {};
  }
}
