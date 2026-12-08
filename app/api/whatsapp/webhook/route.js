import { NextResponse } from "next/server";
import { getWhatsAppConfig } from "@/lib/whatsapp/graph";
import { verifyWebhookSignature } from "@/lib/whatsapp/signature";
import { persistInboundMessage, processStatusUpdate } from "@/lib/whatsapp/conversations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
  const config = getWhatsAppConfig();
  const rawBody = await req.text();
  const signature = verifyWebhookSignature(rawBody, req.headers.get("x-hub-signature-256"), config.appSecret);
  if (!signature.valid) {
    return NextResponse.json({ error: signature.error }, { status: signature.status });
  }

  let payload;
  try {
    payload = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const results = { messages: 0, statuses: 0, skipped: 0, failed: 0 };
  const changes = (payload?.entry || []).flatMap((entry) => entry?.changes || []);

  for (const change of changes) {
    if (change?.field && change.field !== "messages") {
      results.skipped += 1;
      continue;
    }
    const value = change?.value || {};
    // Only traffic for ERT's own number; other numbers on the same app are ignored.
    if (config.phoneNumberId && String(value?.metadata?.phone_number_id || "") !== config.phoneNumberId) {
      results.skipped += 1;
      continue;
    }

    const contactNames = new Map(
      (value.contacts || []).map((contact) => [String(contact?.wa_id || ""), contact?.profile?.name || null])
    );

    for (const message of value.messages || []) {
      try {
        await persistInboundMessage({ message, contactName: contactNames.get(String(message?.from || "")) || null });
        results.messages += 1;
      } catch (error) {
        results.failed += 1;
        console.error("WhatsApp inbound processing failed:", message?.id, error?.message || error);
      }
    }

    for (const statusEntry of value.statuses || []) {
      try {
        await processStatusUpdate(statusEntry);
        results.statuses += 1;
      } catch (error) {
        results.failed += 1;
        console.error("WhatsApp status processing failed:", statusEntry?.id, error?.message || error);
      }
    }
  }

  // A non-2xx makes Meta redeliver; inbound writes are idempotent by message id.
  return NextResponse.json({ success: results.failed === 0, results }, { status: results.failed ? 500 : 200 });
}
