import { CATEGORIES, EVIDENCE_LABELS } from "@/lib/commerce/complaintConfig";
import { OFFICIAL } from "@/lib/commerce/escalation";
import { json } from "@/lib/commerce/http";

export const GET = () => json({ categories: CATEGORIES, evidence: EVIDENCE_LABELS, official: OFFICIAL });
