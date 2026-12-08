"use client";

import { auth } from "@/firebase";

async function idToken() {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error("לא מחובר");
  return token;
}

async function parse(response, fallback) {
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error || fallback);
    error.code = data?.code || null;
    throw error;
  }
  return data;
}

export async function authFetchJson(url, { method = "POST", body, signal } = {}) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${await idToken()}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  return parse(response, "הפעולה נכשלה");
}

export async function authFetchForm(url, formData) {
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${await idToken()}` },
    body: formData,
  });
  return parse(response, "שליחת הקובץ נכשלה");
}
