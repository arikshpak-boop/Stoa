import { formatCurrency } from "../premium";
import { WARRANTY_DEFINITIONS, type Deal } from "../types";
import { citableDocuments, documentCitation, platformCitation } from "./citations";
import { FIELD_KEYS, FIELD_LABELS, formatFieldValue } from "./verification";
import { copilotStateOf, type Citation, type CopilotInstructions, type CopilotScreen, type FieldKey } from "./types";

/**
 * "Ask the data room". The mock platform stores no document text, so the
 * retrieval index is built from what the platform does hold about a deal:
 * extracted fields with their source attribution, the warranty risk
 * matrix, the drafted exclusions, the data room quality report, bids and
 * the answered open questions. Every statement carries the citation of the
 * passage it came from, and a question that matches nothing returns
 * NO_SOURCE with no generated text at all.
 */

export const RELEVANCE_THRESHOLD = 0.34;
const DEFAULT_CLOSENESS = 0.6;
const DETAIL_CLOSENESS = 0.3;

type PassageTopic = "deal" | "documents" | "risk" | "underwriting-call" | "bids";

interface Passage {
  id: string;
  topic: PassageTopic;
  domain?: string;
  keywords: string[];
  text: string;
  citation: Citation;
}

export interface AskStatement {
  passageId: string;
  text: string;
  citations: Citation[];
}

export type RefineAction = "SHORTEN" | "DETAIL" | "REGENERATE";

export interface AskResult {
  status: "OK" | "NO_SOURCE";
  question: string;
  statements: AskStatement[];
  retrievedPassageIds: string[];
  documentsSearched: number;
  suggestedDocumentType: string | null;
  instructionsVersion: number;
}

const STOPWORDS = new Set([
  "a", "an", "and", "any", "are", "as", "at", "be", "been", "by", "can", "did", "do", "does", "for", "from", "has",
  "have", "how", "i", "in", "is", "it", "its", "me", "much", "of", "on", "or", "our", "show", "tell", "that", "the",
  "their", "there", "this", "to", "was", "we", "were", "what", "when", "where", "which", "who", "why", "with", "you",
  "about", "deal", "target", "company",
]);

function stem(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9&\s-]/g, " ")
    .split(/[\s-]+/)
    .filter((token) => token.length > 1 && !STOPWORDS.has(token))
    .map(stem);
}

const FIELD_KEYWORDS: Record<FieldKey, string[]> = {
  companyName: ["name", "called", "entity", "who"],
  jurisdiction: ["jurisdiction", "incorporated", "country", "state", "located", "where", "domicile"],
  sector: ["sector", "industry", "business", "market"],
  enterpriseValue: ["enterprise", "value", "ev", "price", "valuation", "worth", "size", "purchase"],
  targetDebt: ["debt", "borrowing", "leverage", "loan", "indebtedness"],
  targetCash: ["cash", "liquidity"],
  governingLaw: ["governing", "law", "legal"],
  disputeResolutionVenue: ["dispute", "arbitration", "venue", "court", "forum", "resolution"],
  signingDate: ["signing", "sign", "signed", "date", "timeline", "when"],
  scheduledClosingDate: ["closing", "close", "completion", "date", "timeline", "when"],
};

/**
 * Topic words only. A warranty passage states a risk rating and the missing
 * disclosures; it must not match questions about facts it does not contain
 * (a pension deficit, a headcount), so no loose synonyms here.
 */
const WARRANTY_KEYWORDS: Record<string, string[]> = {
  "TITLE-01": ["title", "fundamental"],
  "CAP-01": ["capacity", "authority", "fundamental"],
  "CAPZ-01": ["capitalization", "fundamental"],
  "FIN-01": ["financial", "statement", "accounting"],
  "TAX-01": ["tax"],
  "IP-01": ["ip", "intellectual", "property"],
  "CONTR-01": ["contract", "commercial"],
  "EMPL-01": ["employment", "labor", "labour"],
  "ENV-01": ["environmental", "environment"],
};

const RISK_WORDS = ["risk", "flag", "flagged", "exposure", "missing", "disclosure", "gap", "issue", "warranty", "severity", "why"];

/** Where an unanswered question would normally be answered, by keyword. */
const DOCUMENT_TYPE_HINTS: Array<{ keywords: string[]; documentType: string }> = [
  { keywords: ["pension", "retirement", "actuarial"], documentType: "the pension scheme actuarial valuation" },
  { keywords: ["litigation", "lawsuit", "claim", "dispute"], documentType: "the litigation schedule" },
  { keywords: ["insurance", "policy", "coverage"], documentType: "the insurance schedule" },
  { keywords: ["lease", "property", "real", "estate"], documentType: "the property and lease schedule" },
  { keywords: ["cyber", "privacy", "gdpr", "security", "breach"], documentType: "the IT and data privacy diligence report" },
  { keywords: ["sanction", "bribery", "fcpa", "compliance"], documentType: "the compliance diligence report" },
  { keywords: ["customer", "revenue", "churn", "contract"], documentType: "the commercial diligence report" },
  { keywords: ["tax", "nexus", "vat"], documentType: "the tax diligence report" },
  { keywords: ["employee", "employment", "headcount", "contractor"], documentType: "the employment diligence report" },
  { keywords: ["ebitda", "earning", "margin", "working", "capital"], documentType: "the financial diligence (QoE) report" },
];

export function buildPassages(deal: Deal): Passage[] {
  const passages: Passage[] = [];
  const { currency } = deal.financials;

  for (const fieldKey of FIELD_KEYS) {
    const field = deal.extractedFields[fieldKey];
    const label = FIELD_LABELS[fieldKey];
    const display = formatFieldValue(fieldKey, field.value, currency);
    const citation = documentCitation(deal, field.sourceDocument, field.sourcePage, `${label}: ${display}`, field.confidence);
    // The relevance gate: a field with no citable source is not a passage.
    if (!citation) continue;
    passages.push({
      id: `field:${fieldKey}`,
      topic: "deal",
      keywords: [...FIELD_KEYWORDS[fieldKey], ...tokenize(label)],
      text: `${label} is ${display}.`,
      citation,
    });
  }

  for (const warranty of deal.warranties) {
    const definition = WARRANTY_DEFINITIONS.find((d) => d.identifier === warranty.warrantyIdentifier);
    const label = definition?.label ?? warranty.warrantyIdentifier;
    const gaps =
      warranty.missingDisclosures.length > 0
        ? ` Missing disclosures: ${warranty.missingDisclosures.join("; ")}.`
        : " No missing disclosures.";
    const text = `${label} (${warranty.warrantyIdentifier}) is rated ${warranty.riskLevel} risk at severity ${warranty.severityScore}/100, status ${warranty.flagStatus}.${gaps}`;
    passages.push({
      id: `warranty:${warranty.warrantyIdentifier}`,
      topic: "risk",
      domain: definition?.domain,
      keywords: [
        ...(WARRANTY_KEYWORDS[warranty.warrantyIdentifier] ?? []),
        ...tokenize(label),
        ...tokenize(warranty.missingDisclosures.join(" ")),
        ...(warranty.missingDisclosures.length > 0 || warranty.riskLevel !== "Low" ? RISK_WORDS : ["warranty", "severity"]),
      ],
      text,
      citation: platformCitation(deal, "Risk & Underwriting Matrix", text),
    });
  }

  for (const exclusion of deal.exclusions) {
    const text = `A drafted exclusion applies to ${exclusion.warrantyIdentifier}: ${exclusion.title}. It was triggered by ${exclusion.triggeredBy}.`;
    passages.push({
      id: `exclusion:${exclusion.id}`,
      topic: "risk",
      keywords: [
        "exclusion", "excluded", "exclude", "carve", "coverage",
        ...(WARRANTY_KEYWORDS[exclusion.warrantyIdentifier] ?? []),
        ...tokenize(exclusion.title),
      ],
      text,
      citation: platformCitation(deal, "Exclusion Report", exclusion.title),
    });
  }

  const quality = deal.ddQuality;
  const rol = quality.recommendedRateOnLinePercent;
  const qualityText = `Data room quality is ${quality.compositeScore}/100 (${quality.tier}): structure ${quality.structureScore}, quality ${quality.qualityScore}, clarity ${quality.clarityScore}. ${rol === null ? "The model does not recommend offering terms at this tier." : `Recommended rate on line is ${rol}%.`}`;
  passages.push({
    id: "quality",
    topic: "risk",
    keywords: ["data", "room", "quality", "score", "diligence", "dd", "vdr", "rate", "line", "rol", "recommended", "pricing", "tier"],
    text: qualityText,
    citation: platformCitation(deal, "Data Room Quality Report", qualityText),
  });

  const included = citableDocuments(deal);
  const excluded = deal.documents.filter((doc) => !doc.includedInAnalysis);
  const documentsText = `The data room holds ${deal.documents.length} document${deal.documents.length === 1 ? "" : "s"}; ${included.length} ${included.length === 1 ? "is" : "are"} used in the analysis${included.length > 0 ? ` (${included.map((d) => d.fileName).join(", ")})` : ""}.${excluded.length > 0 ? ` ${excluded.length} ${excluded.length === 1 ? "is" : "are"} excluded as unrecognized: ${excluded.map((d) => d.fileName).join(", ")}.` : ""}`;
  passages.push({
    id: "documents",
    topic: "documents",
    keywords: ["document", "file", "data", "room", "vdr", "uploaded", "upload", "included", "excluded", "unrecognized", "list", "many"],
    text: documentsText,
    citation: platformCitation(deal, "Data Room Index", documentsText),
  });

  for (const bid of deal.bids) {
    const text = `${bid.carrierName} quoted a limit of ${formatCurrency(bid.limitAmount, currency)} at ${bid.rateOnLinePercent}% rate on line: premium ${formatCurrency(bid.premiumTotal, currency)}, retention ${formatCurrency(bid.retentionAmount, currency)} (${bid.retentionTrigger}), status ${bid.bidStatus}.`;
    passages.push({
      id: `bid:${bid.id}`,
      topic: "bids",
      keywords: ["bid", "quote", "quoted", "carrier", "premium", "limit", "retention", "rate", "line", "rol", "offer", "cheapest", "best", ...tokenize(bid.carrierName)],
      text,
      citation: platformCitation(deal, "Bids Received", text),
    });
  }

  for (const question of deal.underwritingQuestions ?? []) {
    if (question.answer === null) continue;
    passages.push({
      id: `answer:${question.id}`,
      topic: "underwriting-call",
      keywords: [...tokenize(question.question), ...tokenize(question.answer)],
      text: `On the underwriting call the deal maker answered "${question.question}" with: ${question.answer}`,
      citation: platformCitation(deal, "Underwriting Call: Deal Maker Response", question.answer),
    });
  }

  return passages;
}

const SCREEN_TOPIC: Record<CopilotScreen, PassageTopic> = {
  overview: "deal",
  documents: "documents",
  risk: "risk",
  "underwriting-call": "underwriting-call",
  bids: "bids",
};

function scorePassage(passage: Passage, tokens: string[], screen: CopilotScreen, instructionTokens: Set<string>): number {
  if (tokens.length === 0) return 0;
  const keywords = new Set(passage.keywords.map(stem));
  const hits = tokens.filter((token) => keywords.has(token)).length;
  if (hits === 0) return 0;

  let score = hits / tokens.length;
  // Screen context and steering only break ties between passages that
  // already match; they can never promote an irrelevant passage.
  if (SCREEN_TOPIC[screen] === passage.topic) score += 0.05;
  if ([...keywords].some((keyword) => instructionTokens.has(keyword))) score += 0.1;
  return Math.min(1, score);
}

function suggestDocumentType(tokens: string[]): string {
  for (const hint of DOCUMENT_TYPE_HINTS) {
    if (hint.keywords.some((keyword) => tokens.includes(stem(keyword)))) return hint.documentType;
  }
  return "the diligence report covering this topic";
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function applyWordLimit(statements: AskStatement[], maxWords: number | null): AskStatement[] {
  if (!maxWords || statements.length <= 1) return statements;
  const kept: AskStatement[] = [];
  let total = 0;
  for (const statement of statements) {
    const words = wordCount(statement.text);
    if (kept.length > 0 && total + words > maxWords) break;
    kept.push(statement);
    total += words;
  }
  return kept;
}

const STATEMENT_LIMIT: Record<RefineAction | "DEFAULT", number> = {
  DEFAULT: 3,
  SHORTEN: 1,
  DETAIL: 6,
  REGENERATE: 3,
};

export interface AskOptions {
  screen?: CopilotScreen;
  refine?: RefineAction;
  instructions?: CopilotInstructions;
}

export function askDataRoom(deal: Deal, question: string, options: AskOptions = {}): AskResult {
  const screen = options.screen ?? "overview";
  const instructions = options.instructions ?? copilotStateOf(deal).instructions;
  const tokens = tokenize(question);
  const instructionTokens = new Set(tokenize(instructions.text));

  const matched = buildPassages(deal)
    .map((passage) => ({ passage, score: scorePassage(passage, tokens, screen, instructionTokens) }))
    .filter((entry) => entry.score >= RELEVANCE_THRESHOLD)
    .sort((a, b) => b.score - a.score || a.passage.id.localeCompare(b.passage.id));

  // Keep only passages close to the best match, so a strong answer is not
  // padded with loosely related statements. "More detail" widens the net.
  const topScore = matched[0]?.score ?? 0;
  const closeness = options.refine === "DETAIL" ? DETAIL_CLOSENESS : DEFAULT_CLOSENESS;
  const ranked = matched.filter((entry) => entry.score >= topScore * closeness);

  const documentsSearched = citableDocuments(deal).length;

  if (ranked.length === 0) {
    return {
      status: "NO_SOURCE",
      question,
      statements: [],
      retrievedPassageIds: [],
      documentsSearched,
      suggestedDocumentType: suggestDocumentType(tokens),
      instructionsVersion: instructions.version,
    };
  }

  const limit = STATEMENT_LIMIT[options.refine ?? "DEFAULT"];
  const statements = applyWordLimit(
    ranked.slice(0, limit).map(({ passage, score }) => ({
      passageId: passage.id,
      text: passage.text,
      citations: [{ ...passage.citation, relevanceScore: Math.round(score * 100) / 100 }],
    })),
    options.refine === "DETAIL" ? null : instructions.maxWords,
  );

  return {
    status: "OK",
    question,
    statements,
    retrievedPassageIds: ranked.map((entry) => entry.passage.id),
    documentsSearched,
    suggestedDocumentType: null,
    instructionsVersion: instructions.version,
  };
}

export function suggestedQuestions(deal: Deal, screen: CopilotScreen): string[] {
  const flagged = deal.warranties.filter((w) => w.missingDisclosures.length > 0);
  const flaggedLabel = flagged[0]
    ? WARRANTY_DEFINITIONS.find((d) => d.identifier === flagged[0]!.warrantyIdentifier)?.label ?? "the flagged warranty"
    : null;

  switch (screen) {
    case "documents":
      return ["Which documents are in the data room?", "Which documents were excluded from the analysis?", "What is the data room quality score?"];
    case "risk":
      return [
        flaggedLabel ? `Why is ${flaggedLabel} flagged?` : "Which warranties carry the most risk?",
        "Which disclosures are missing?",
        "Which exclusions were drafted?",
        "What rate on line does the model recommend?",
      ];
    case "underwriting-call":
      return [
        "Which disclosures are missing?",
        flaggedLabel ? `What is the risk on ${flaggedLabel}?` : "What is the tax risk?",
        "What is the enterprise value and debt?",
      ];
    case "bids":
      return deal.bids.length > 0
        ? ["Which carrier quoted the lowest premium?", "What retention did each carrier quote?", "Which exclusions were drafted?"]
        : ["What rate on line does the model recommend?", "Which disclosures are missing?"];
    default:
      return [
        "What is the enterprise value and debt?",
        "When are signing and closing?",
        flaggedLabel ? `Why is ${flaggedLabel} flagged?` : "Which warranties carry the most risk?",
        "What is the data room quality score?",
      ];
  }
}
