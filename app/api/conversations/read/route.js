import { NextResponse } from "next/server";
import { withUser } from "@/lib/whatsapp/http";
import { markConversationRead } from "@/lib/whatsapp/conversations";

export const runtime = "nodejs";

export async function POST(req) {
  return withUser(req, async (auth) => {
    const body = await req.json().catch(() => null);
    const ids = Array.isArray(body?.conversationIds)
      ? body.conversationIds.slice(0, 50)
      : body?.conversationId
        ? [body.conversationId]
        : [];
    if (!ids.length) {
      return NextResponse.json({ error: "conversationId or conversationIds is required" }, { status: 400 });
    }
    await Promise.all(ids.map((id) => markConversationRead({ conversationId: String(id), userId: auth.uid })));
    return NextResponse.json({ success: true, marked: ids.length });
  });
}
