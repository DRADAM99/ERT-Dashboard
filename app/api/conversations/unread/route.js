import { NextResponse } from "next/server";
import { withUser } from "@/lib/whatsapp/http";
import { markConversationUnread } from "@/lib/whatsapp/conversations";

export const runtime = "nodejs";

export async function POST(req) {
  return withUser(req, async (auth) => {
    const body = await req.json().catch(() => null);
    if (!body?.conversationId) {
      return NextResponse.json({ error: "conversationId is required" }, { status: 400 });
    }
    const result = await markConversationUnread({ conversationId: String(body.conversationId), userId: auth.uid });
    return NextResponse.json({ success: true, ...result });
  });
}
