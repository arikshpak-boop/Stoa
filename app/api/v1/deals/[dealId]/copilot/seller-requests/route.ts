import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { copilotContext, copilotError, readJson } from "@/lib/copilot/api";
import { buildEvent, withCopilot } from "@/lib/copilot/events";
import { copilotStateOf, type SellerRequest } from "@/lib/copilot/types";
import { getDealStore } from "@/lib/mock-store";

interface SellerRequestBody {
  documentType: string;
  question: string;
}

/** The useful dead end: turn "No source found" into a document request to the seller. */
export async function POST(request: Request, { params }: { params: { dealId: string } }) {
  const context = await copilotContext(params.dealId);
  if (!context.ok) return context.response;
  const { actor } = context;

  const body = await readJson<SellerRequestBody>(request);
  const documentType = body.documentType?.trim();
  const question = body.question?.trim();
  if (!documentType || !question) return copilotError("'documentType' and 'question' are required.", 400);

  const sellerRequest: SellerRequest = {
    id: randomUUID(),
    documentType,
    question,
    requestedBy: actor.email,
    requestedAt: new Date().toISOString(),
  };

  const updated = await getDealStore().update(params.dealId, (current) => {
    const state = copilotStateOf(current);
    return withCopilot(
      current,
      { sellerRequests: [...state.sellerRequests, sellerRequest] },
      buildEvent(current, actor, "SELLER_REQUEST", { documentType, question }, { requestId: sellerRequest.id }),
    );
  });

  if (!updated) return copilotError(`Deal ${params.dealId} not found.`, 404);
  return NextResponse.json({ sellerRequest, sellerRequests: copilotStateOf(updated).sellerRequests }, { status: 201 });
}
