import { NextResponse } from "next/server";
import { withUser } from "@/lib/whatsapp/http";
import { openConversation } from "@/lib/whatsapp/conversations";

export const runtime = "nodejs";

export async function POST(req) {
  return withUser(req, async (auth) => {
    const body = await req.json().catch(() => null);
    if (!body?.residentId && !body?.phone) {
      return NextResponse.json({ error: "residentId or phone is required" }, { status: 400 });
    }
    const result = await openConversation({ residentId: body.residentId || null, phone: body.phone || null, userId: auth.uid });
    if (result.error) return NextResponse.json({ error: result.error }, { status: result.status || 400 });
    return NextResponse.json(result);
  });
}
