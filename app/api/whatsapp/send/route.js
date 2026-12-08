import { NextResponse } from "next/server";
import { withUser } from "@/lib/whatsapp/http";
import { loadConversationForSend, sendTextMessage } from "@/lib/whatsapp/conversations";

export const runtime = "nodejs";

export async function POST(req) {
  return withUser(req, async (auth) => {
    const body = await req.json().catch(() => null);
    const text = String(body?.text || "").trim();
    if (!body?.conversationId || !text) {
      return NextResponse.json({ error: "conversationId and text are required" }, { status: 400 });
    }
    if (text.length > 4096) {
      return NextResponse.json({ error: "ההודעה ארוכה מדי (עד 4096 תווים)" }, { status: 400 });
    }
    const includeResponderName =
      typeof body?.includeResponderName === "boolean" ? body.includeResponderName : undefined;
    const conversation = await loadConversationForSend(body.conversationId);
    const result = await sendTextMessage({
      conversation,
      text,
      staffId: auth.uid,
      staffName: auth.fullName,
      includeResponderName,
    });
    return NextResponse.json({ success: true, ...result });
  });
}
