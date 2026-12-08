import { NextResponse } from "next/server";
import { withUser } from "@/lib/whatsapp/http";
import { performConversationAction } from "@/lib/whatsapp/conversations";
import { CONVERSATION_ACTIONS } from "@/lib/whatsapp/constants";

export const runtime = "nodejs";

const ALLOWED = new Set(Object.values(CONVERSATION_ACTIONS));

export async function POST(req) {
  return withUser(req, async (auth) => {
    const body = await req.json().catch(() => null);
    const { conversationId, action, ...payload } = body || {};
    if (!conversationId || !action) {
      return NextResponse.json({ error: "conversationId and action are required" }, { status: 400 });
    }
    if (!ALLOWED.has(action)) return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
    const result = await performConversationAction({
      conversationId: String(conversationId),
      action,
      userId: auth.uid,
      userAlias: auth.alias,
      payload,
    });
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status || 400 });
    return NextResponse.json(result);
  });
}
