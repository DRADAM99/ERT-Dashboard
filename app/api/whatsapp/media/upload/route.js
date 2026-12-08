import { NextResponse } from "next/server";
import { withUser } from "@/lib/whatsapp/http";
import { loadConversationForSend, sendMediaMessage } from "@/lib/whatsapp/conversations";

export const runtime = "nodejs";

// WhatsApp accepts only these mime types per message type; anything else goes out as a document.
const IMAGE_TYPES = ["image/jpeg", "image/png"];
const VIDEO_TYPES = ["video/mp4", "video/3gpp"];
const AUDIO_TYPES = ["audio/aac", "audio/mp4", "audio/mpeg", "audio/amr", "audio/ogg"];

const SIZE_LIMITS = {
  image: 5 * 1024 * 1024,
  video: 16 * 1024 * 1024,
  audio: 16 * 1024 * 1024,
  document: 100 * 1024 * 1024,
};

function baseMimeType(mimeType) {
  return String(mimeType || "").split(";")[0].trim().toLowerCase();
}

function resolveMediaType(mimeType) {
  if (IMAGE_TYPES.includes(mimeType)) return "image";
  if (VIDEO_TYPES.includes(mimeType)) return "video";
  if (AUDIO_TYPES.includes(mimeType)) return "audio";
  return "document";
}

export async function POST(req) {
  return withUser(req, async (auth) => {
    const formData = await req.formData();
    const file = formData.get("file");
    const conversationId = String(formData.get("conversationId") || "").trim();
    const voice = formData.get("voice") === "1";
    const caption = voice ? "" : String(formData.get("caption") || "").trim();
    const rawIncludeResponderName = formData.get("includeResponderName");
    const includeResponderName =
      rawIncludeResponderName === "1" || rawIncludeResponderName === "true"
        ? true
        : rawIncludeResponderName === "0" || rawIncludeResponderName === "false"
          ? false
          : undefined;

    if (!file || typeof file.arrayBuffer !== "function") {
      return NextResponse.json({ error: "חסר קובץ" }, { status: 400 });
    }
    if (!conversationId) {
      return NextResponse.json({ error: "conversationId is required" }, { status: 400 });
    }

    const mimeType = baseMimeType(file.type) || "application/octet-stream";
    if (voice && mimeType !== "audio/ogg") {
      return NextResponse.json({ error: "הודעה קולית חייבת להיות קובץ אודיו של וואטסאפ" }, { status: 400 });
    }
    const mediaType = voice ? "audio" : resolveMediaType(mimeType);
    if (file.size > SIZE_LIMITS[mediaType]) {
      const limitMb = Math.round(SIZE_LIMITS[mediaType] / (1024 * 1024));
      return NextResponse.json({ error: `הקובץ גדול מדי — המגבלה לסוג הזה היא ${limitMb}MB` }, { status: 413 });
    }

    const conversation = await loadConversationForSend(conversationId);
    const result = await sendMediaMessage({
      conversation,
      file,
      mimeType,
      mediaType,
      caption,
      voice,
      staffId: auth.uid,
      staffName: auth.fullName,
      includeResponderName,
    });
    return NextResponse.json({ success: true, ...result });
  });
}
