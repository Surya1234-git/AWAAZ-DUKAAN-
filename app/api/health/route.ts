import { aiStatus } from "@/lib/ai";
import { getStore } from "@/lib/store";
import { currentKeyId } from "@/lib/keys";
import { adminKeyProblem, json } from "@/lib/server";

export async function GET() {
  return json({ ok: true, ai: aiStatus(), store: getStore().kind, keyId: currentKeyId(), adminDesk: adminKeyProblem() ? "locked" : "ready" });
}
