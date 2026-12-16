import type { Deal, VdrDocument } from "../types";
import type { Citation } from "./types";

/**
 * The relevance gate. A data room file can only be cited when it passed
 * document classification (`includedInAnalysis`), so an invoice or an
 * itinerary dropped into the VDR can never become the source of an answer.
 */
export function citableDocuments(deal: Deal): VdrDocument[] {
  return deal.documents.filter((doc) => doc.includedInAnalysis);
}

export function findCitableDocument(deal: Deal, fileName: string): VdrDocument | undefined {
  return citableDocuments(deal).find((doc) => doc.fileName === fileName);
}

function snapshotRef(deal: Deal): Pick<Citation, "snapshotHash" | "snapshotVersion"> {
  return { snapshotHash: deal.snapshotHash, snapshotVersion: `v${deal.version}` };
}

/** Returns null when the named file is not a citable data room document. */
export function documentCitation(
  deal: Deal,
  fileName: string,
  pageRef: number | undefined,
  excerpt: string,
  relevanceScore = 1,
): Citation | null {
  const doc = findCitableDocument(deal, fileName);
  if (!doc) return null;
  return {
    kind: "document",
    documentId: doc.id,
    documentName: doc.fileName,
    taxonomyClass: doc.classification,
    pageRef,
    excerpt,
    relevanceScore,
    ...snapshotRef(deal),
  };
}

/** Cites a report the platform computed itself (risk matrix, bids, quality report). */
export function platformCitation(deal: Deal, reportName: string, excerpt: string, relevanceScore = 1): Citation {
  return {
    kind: "platform",
    documentName: reportName,
    excerpt,
    relevanceScore,
    ...snapshotRef(deal),
  };
}

export function citationLabel(citation: Citation): string {
  return citation.pageRef ? `${citation.documentName} · p.${citation.pageRef}` : citation.documentName;
}
