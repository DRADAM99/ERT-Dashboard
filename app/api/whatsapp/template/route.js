import { NextResponse } from "next/server";
import { withUser } from "@/lib/whatsapp/http";
import { loadConversationForSend, sendTemplateMessage } from "@/lib/whatsapp/conversations";

export const runtime = "nodejs";

export async function POST(req) {
  return withUser(req, async (auth) => {
    const body = await req.json().catch(() => null);
    const templateId = String(body?.templateId || "").trim();
    if (!body?.conversationId || !templateId) {
      return NextResponse.json({ error: "conversationId and templateId are required" }, { status: 400 });
    }
    const params = Array.isArray(body?.params) ? body.params.slice(0, 20) : [];
    const conversation = await loadConversationForSend(body.conversationId);
    const result = await sendTemplateMessage({ conversation, templateId, params, staffId: auth.uid });
    return NextResponse.json({ success: true, ...result });
  });
}
