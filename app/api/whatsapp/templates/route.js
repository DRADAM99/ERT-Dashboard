import { NextResponse } from "next/server";
import { withUser } from "@/lib/whatsapp/http";
import { listApprovedTemplates } from "@/lib/whatsapp/conversations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req) {
  return withUser(req, async () => NextResponse.json(await listApprovedTemplates()));
}
