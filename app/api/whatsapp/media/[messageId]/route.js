import { NextResponse } from "next/server";
import { withUser } from "@/lib/whatsapp/http";
import { fetchMessageMedia } from "@/lib/whatsapp/conversations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Media bytes stay with the provider; this streams them to signed-in staff by message id. */
export async function GET(req, context) {
  return withUser(req, async () => {
    const { messageId } = (await context.params) || {};
    if (!messageId || !/^[A-Za-z0-9_.:=+-]{1,256}$/.test(messageId)) {
      return NextResponse.json({ error: "Invalid messageId" }, { status: 400 });
    }
    const media = await fetchMessageMedia(messageId);
    return new NextResponse(media.body, {
      status: 200,
      headers: { "Content-Type": media.contentType, "Cache-Control": "private, max-age=3600" },
    });
  });
}
