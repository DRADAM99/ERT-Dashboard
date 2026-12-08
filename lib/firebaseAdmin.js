import process from "node:process";
import { Buffer } from "node:buffer";
import { getApps, initializeApp, cert, applicationDefault } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

const DEFAULT_PROJECT_ID = "emergency-dashboard-a3842";

function projectIdFromEnv() {
  return process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || DEFAULT_PROJECT_ID;
}

function readServiceAccountFromEnv() {
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY;
  if (clientEmail && rawPrivateKey) {
    // Vercel keeps "\n" as a literal backslash-n inside multi-line values.
    return {
      type: "service_account",
      project_id: projectIdFromEnv(),
      client_email: clientEmail,
      private_key: rawPrivateKey.replace(/\\n/g, "\n"),
    };
  }

  if (process.env.FIREBASE_SERVICE_ACCOUNT_KEY_BASE64) {
    try {
      return JSON.parse(
        Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_KEY_BASE64.trim(), "base64").toString("utf8")
      );
    } catch (error) {
      console.error("FIREBASE_SERVICE_ACCOUNT_KEY_BASE64 is not valid JSON:", error.message);
    }
  }

  if (process.env.FIREBASE_SERVICE_ACCOUNT_KEY_JSON) {
    try {
      return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY_JSON.trim());
    } catch (error) {
      console.error("FIREBASE_SERVICE_ACCOUNT_KEY_JSON is not valid JSON:", error.message);
    }
  }

  return null;
}

function ensureAdminApp() {
  if (getApps().length > 0) return getApps()[0];
  const serviceAccount = readServiceAccountFromEnv();
  const projectId = serviceAccount?.project_id || projectIdFromEnv();
  if (serviceAccount) {
    return initializeApp({ credential: cert(serviceAccount), projectId });
  }
  return initializeApp({ credential: applicationDefault(), projectId });
}

export function getAdminDb() {
  return getFirestore(ensureAdminApp());
}

export function getAdminAuth() {
  return getAuth(ensureAdminApp());
}

export function adminServerTimestamp() {
  return FieldValue.serverTimestamp();
}

export function adminIncrement(value) {
  return FieldValue.increment(value);
}
