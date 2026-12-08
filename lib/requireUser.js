import { getAdminAuth, getAdminDb } from "@/lib/firebaseAdmin";

/** Verifies the Firebase ID token in `Authorization: Bearer` and loads users/{uid}. */
export async function requireUser(req) {
  const header = req.headers.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) {
    return { error: "Missing auth token", status: 401 };
  }
  try {
    const decoded = await getAdminAuth().verifyIdToken(token);
    const userSnap = await getAdminDb().collection("users").doc(decoded.uid).get();
    if (!userSnap.exists) {
      return { error: "User not found", status: 403 };
    }
    const userData = userSnap.data() || {};
    return {
      uid: decoded.uid,
      email: decoded.email || userData.email || "",
      alias: userData.alias || decoded.email || "",
      role: userData.role || "staff",
    };
  } catch (error) {
    return { error: error.message || "Invalid token", status: 401 };
  }
}
