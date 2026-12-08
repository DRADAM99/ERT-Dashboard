import { NextResponse } from "next/server";
import { requireUser } from "@/lib/requireUser";

/** Runs `handler(auth)` for a signed-in staff member and maps thrown errors to JSON. */
export async function withUser(req, handler) {
  const auth = await requireUser(req);
  if (auth.error) return NextResponse.json({ error: auth.error }, { status: auth.status });
  try {
    return await handler(auth);
  } catch (error) {
    return errorResponse(error);
  }
}

export function errorResponse(error, fallbackStatus = 500) {
  const status = Number(error?.status) || fallbackStatus;
  return NextResponse.json(
    { error: error?.message || "הפעולה נכשלה", code: error?.code || error?.metaCode || null },
    { status: status >= 400 && status < 600 ? status : fallbackStatus }
  );
}
