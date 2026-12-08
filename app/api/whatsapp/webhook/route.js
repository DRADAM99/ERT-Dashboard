import { NextResponse } from "next/server";
import { getWhatsAppConfig } from "@/lib/whatsapp/graph";
import { META_PROVIDER_ID, readMetaWebhook } from "@/lib/whatsapp/providers/meta";
import { ingestInboundEvents } from "@/lib/whatsapp/conversations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Meta Cloud API webhook (WABA subscription). Twilio inbound arrives via handleTwilioWebhook instead. */
export async function GET(req) {
  const { verifyToken } = getWhatsAppConfig();
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  if (verifyToken && mode === "subscribe" && token === verifyToken) {
    return new Response(challenge || "", { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(req) {
  const parsed = readMetaWebhook(await req.text(), req.headers.get("x-hub-signature-256"));
  if (parsed.error) return NextResponse.json({ error: parsed.error }, { status: parsed.status });

  const results = { ...(await ingestInboundEvents(parsed.events, META_PROVIDER_ID)), skipped: parsed.skipped };
  // A non-2xx makes Meta redeliver; inbound writes are idempotent by message id.
  return NextResponse.json({ success: results.failed === 0, results }, { status: results.failed ? 500 : 200 });
}
