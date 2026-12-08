import { NextResponse } from "next/server";
import { withUser } from "@/lib/whatsapp/http";
import { adminServerTimestamp, getAdminDb } from "@/lib/firebaseAdmin";

export const runtime = "nodejs";

/** messagePresets is server-written; staff add, edit and delete canned replies through here. */
export async function POST(req) {
  return withUser(req, async (auth) => {
    const body = await req.json().catch(() => null);
    const action = body?.action;
    const collection = getAdminDb().collection("messagePresets");

    if (action === "delete") {
      if (!body?.id) return NextResponse.json({ error: "id is required" }, { status: 400 });
      await collection.doc(String(body.id)).delete();
      return NextResponse.json({ success: true });
    }

    const title = String(body?.title || "").trim().slice(0, 120);
    const text = String(body?.text || "").trim().slice(0, 4096);
    if (!title || !text) return NextResponse.json({ error: "כותרת ותוכן נדרשים" }, { status: 400 });

    if (action === "update") {
      if (!body?.id) return NextResponse.json({ error: "id is required" }, { status: 400 });
      const ref = collection.doc(String(body.id));
      if (!(await ref.get()).exists) return NextResponse.json({ error: "Preset not found" }, { status: 404 });
      await ref.set({ title, text, updatedBy: auth.uid, updatedAt: adminServerTimestamp() }, { merge: true });
      return NextResponse.json({ success: true, id: ref.id });
    }

    if (action === "create") {
      const ref = await collection.add({
        title,
        text,
        createdBy: auth.uid,
        createdAt: adminServerTimestamp(),
        updatedAt: adminServerTimestamp(),
      });
      return NextResponse.json({ success: true, id: ref.id });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  });
}
