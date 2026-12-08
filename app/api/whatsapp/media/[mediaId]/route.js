import { NextResponse } from "next/server";
import { withUser } from "@/lib/whatsapp/http";
import { graphRequest, requireSendConfig } from "@/lib/whatsapp/graph";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Media bytes stay at Meta; this streams them to signed-in staff by media id. */
export async function GET(req, context) {
  return withUser(req, async () => {
    const { mediaId } = (await context.params) || {};
    if (!mediaId || !/^[A-Za-z0-9_-]{1,128}$/.test(mediaId)) {
      return NextResponse.json({ error: "Invalid mediaId" }, { status: 400 });
    }
    const config = requireSendConfig();
    const meta = await graphRequest(config, mediaId);
    if (!meta?.url) return NextResponse.json({ error: "Media URL not found" }, { status: 404 });

    const fileResponse = await fetch(meta.url, {
      headers: { Authorization: `Bearer ${config.token}` },
      cache: "no-store",
    });
    if (!fileResponse.ok) {
      return NextResponse.json({ error: "Failed to download media" }, { status: 502 });
    }
    return new NextResponse(await fileResponse.arrayBuffer(), {
      status: 200,
      headers: {
        "Content-Type": fileResponse.headers.get("content-type") || meta.mime_type || "application/octet-stream",
        "Cache-Control": "private, max-age=3600",
      },
    });
  });
}
