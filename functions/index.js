const functions = require("firebase-functions");
const admin = require("firebase-admin");

admin.initializeApp();

const db = admin.firestore();

// ============================================================================
// Firestore logging helper — writes to greenEyesLog collection
// Visible in Firebase Console → Firestore → greenEyesLog
// ============================================================================
async function fsLog(eventId, level, message, data) {
  try {
    await db.collection("greenEyesLog").add({
      eventId: eventId || "system",
      level: level || "info", // "info" | "warn" | "error"
      message,
      data: data || null,
      ts: admin.firestore.FieldValue.serverTimestamp(),
    });
  } catch (e) {
    console.error("[fsLog] Failed to write log:", e.message);
  }
}

// ============================================================================
// EXISTING: Push notification on Firestore document create
// ============================================================================

exports.sendNotificationOnCreate = functions.firestore
    .document("users/{userId}/notifications/{notificationId}")
    .onCreate(async (snapshot, context) => {
      const {userId} = context.params;
      const notificationData = snapshot.data();

      const settingsRef = db.doc(`users/${userId}/notificationSettings/settings`);
      const settingsSnap = await settingsRef.get();
      const settings = settingsSnap.data() || {};

      let isEnabled = true;
      const {type, subType} = notificationData;
      if (type && subType && settings[type] && settings[type][subType]) {
        isEnabled = settings[type][subType].enabled;
      }

      if (!isEnabled) {
        console.log(`Notifications disabled for type: ${type}.${subType}`);
        return null;
      }

      const tokensSnap = await db
          .collection(`users/${userId}/fcmTokens`)
          .get();

      if (tokensSnap.empty) {
        console.log("No FCM tokens for user:", userId);
        return null;
      }

      const tokens = tokensSnap.docs.map((doc) => doc.id);

      const payload = {
        notification: {
          title: "New Notification",
          body: notificationData.message,
        },
        webpush: {
          notification: {
            icon: "/favicon.ico",
          },
          fcm_options: {
            link: notificationData.link || "/",
          },
        },
      };

      try {
        const response = await admin.messaging().sendToDevice(tokens, payload);
        console.log("Successfully sent message:", response);

        response.results.forEach((result, index) => {
          const error = result.error;
          if (error) {
            console.error("Failure sending notification to",
                tokens[index], error);
            if (error.code === "messaging/invalid-registration-token" ||
              error.code === "messaging/registration-token-not-registered") {
              db.collection(`users/${userId}/fcmTokens`)
                  .doc(tokens[index]).delete();
            }
          }
        });
      } catch (error) {
        console.error("Error sending message:", error);
      }
      return null;
    });

// ============================================================================
// NEW v7.0: Green Eyes — Firebase-Centered Architecture
// ============================================================================
//
// Cloud Function config (set via Firebase CLI):
//   firebase functions:config:set \
//     twilio.account_sid="ACxxxxxxxxx" \
//     twilio.auth_token="xxxxxxxxx" \
//     twilio.messaging_service_sid="MGxxxxxxxxx" \
//     mode.live.content_sid="HXxxxxxxxxx" \
//     mode.live.sheet_id="xxxxxxxxx" \
//     mode.live.sheet_name="2025" \
//     mode.drill.content_sid="HXxxxxxxxxx" \
//     mode.drill.sheet_id="xxxxxxxxx" \
//     mode.drill.sheet_name="2025"
//
// The Firebase service account email must have Editor access on both
// Google Sheets (live + drill). Find the email in Firebase Console →
// Project Settings → Service Accounts.
// ============================================================================

// Lazy-loaded clients to avoid cold-start overhead when not needed
let twilioClient = null;
let sheetsClient = null;

function getTwilioClient() {
  if (twilioClient) return twilioClient;
  const twilio = require("twilio");
  const config = functions.config().twilio || {};
  if (!config.account_sid || !config.auth_token) {
    throw new Error("Twilio credentials not configured. Run: " +
        "firebase functions:config:set twilio.account_sid=... twilio.auth_token=...");
  }
  twilioClient = twilio(config.account_sid, config.auth_token);
  return twilioClient;
}

async function getSheetsClient() {
  if (sheetsClient) return sheetsClient;
  const {google} = require("googleapis");
  const auth = new google.auth.GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  sheetsClient = google.sheets({version: "v4", auth});
  return sheetsClient;
}

// ===== GREEN EYES PROVIDER (Twilio default, optional Meta Cloud API) =====
//
// systemSettings/whatsappProvider { provider: "twilio" | "meta",
//   metaTemplates: { live: {name, language}, drill: {name, language} } }
// Anything other than provider "meta" (or a missing / unreadable doc) is Twilio.
//
// Meta credentials (only read when provider is "meta"):
//   firebase functions:config:set \
//     meta.token="EAAG..." meta.phone_number_id="493176267222371" meta.graph_version="v21.0"
// Optional, when the number has more than one Messaging account (sent as messaging_account_id):
//     meta.messaging_account_id="..."
// Optional template fallbacks when the settings doc has no name:
//     mode.live.meta_template="..." mode.drill.meta_template="..." (language: mode.<m>.meta_language)

async function readGreenEyesProviderSettings() {
  try {
    const snap = await db.doc("systemSettings/whatsappProvider").get();
    return snap.exists ? snap.data() || {} : {};
  } catch (err) {
    console.error("[GreenEyes] provider settings read failed, using Twilio:", err.message);
    return {};
  }
}

// +972 52-280-6642 (צוות חירום - נופי פרת) on the WABA shared with Twilio.
const ERT_WHATSAPP_PHONE_NUMBER_ID = "493176267222371";

function resolveMetaGreenEyesConfig(mode, settings, modeConfig) {
  const metaConfig = functions.config().meta || {};
  const template = (settings.metaTemplates || {})[mode] || {};
  const config = {
    token: String(metaConfig.token || process.env.WHATSAPP_TOKEN || "").trim(),
    phoneNumberId: String(metaConfig.phone_number_id || process.env.WHATSAPP_PHONE_NUMBER_ID || ERT_WHATSAPP_PHONE_NUMBER_ID).trim(),
    graphVersion: String(metaConfig.graph_version || process.env.META_GRAPH_VERSION || "v21.0").trim(),
    messagingAccountId: String(metaConfig.messaging_account_id || process.env.WHATSAPP_MESSAGING_ACCOUNT_ID || "").trim(),
    templateName: String(template.name || modeConfig.meta_template || "").trim(),
    templateLanguage: String(template.language || modeConfig.meta_language || "he").trim(),
  };
  config.missing = [];
  if (!config.token) config.missing.push("meta.token");
  if (!config.phoneNumberId) config.missing.push("meta.phone_number_id");
  if (!config.templateName) config.missing.push(`metaTemplates.${mode}.name`);
  return config;
}

async function sendMetaTemplate(config, phone) {
  const response = await fetch(
      `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${config.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: phone,
          type: "template",
          template: {name: config.templateName, language: {code: config.templateLanguage}},
          ...(config.messagingAccountId ? {messaging_account_id: config.messagingAccountId} : {}),
        }),
      },
  );
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const metaError = (data && data.error) || {};
    const details = metaError.error_data && metaError.error_data.details;
    throw new Error(`${metaError.message || "Meta send failed"}${metaError.code ? ` (code ${metaError.code})` : ""}` +
      `${details ? ` — ${details}` : ""}${metaError.fbtrace_id ? ` [fbtrace_id ${metaError.fbtrace_id}]` : ""}`);
  }
  return data && data.messages && data.messages[0] ? data.messages[0].id : null;
}

// ===== HELPERS =====

const PHONE_COLUMNS = [
  "טלפון", "phone", "Phone", "מספר טלפון",
  "טלפון נייד", "מס טלפון", "טלפון סלולרי",
];
const STATUS_COLUMN_NAME = "סטטוס";
const TIMESTAMP_COLUMN_NAME = "updated at";
const REPLY_COLUMN_NAME = "תגובה";

function normalizeMode(mode) {
  return mode === "live" ? "live" : "drill";
}

function extractSpreadsheetId(input) {
  if (!input || typeof input !== "string") return "";
  const trimmed = input.trim();
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match) return match[1];
  return trimmed.replace(/^https?:\/\/docs\.google\.com\/spreadsheets\/d\//, "")
      .split(/[/?#]/)[0]
      .trim();
}

function functionsServiceAccountEmail() {
  const projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || "emergency-dashboard-a3842";
  return `${projectId}@appspot.gserviceaccount.com`;
}

async function requireAdmin(context) {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Authentication required");
  }
  const uid = context.auth.uid;
  const userSnap = await db.collection("users").doc(uid).get();
  if (!userSnap.exists || userSnap.data().role !== "admin") {
    throw new functions.https.HttpsError("permission-denied", "Admin role required");
  }
  return {uid, user: userSnap.data()};
}

function sheetAccessError(err, sheetId, sheetName) {
  const message = err && err.message ? err.message : String(err);
  if (/permission|forbidden|caller does not have permission|403/i.test(message)) {
    return `אין הרשאת גישה לגיליון. יש לשתף את הגיליון ${sheetId} עם חשבון השירות ${functionsServiceAccountEmail()}.`;
  }
  if (/not found|404/i.test(message)) {
    return `הגיליון או הטאב לא נמצאו. ודא שהקישור נכון ושהטאב "${sheetName}" קיים.`;
  }
  return message;
}

function normalizePhone(phone) {
  if (!phone) return "";
  let n = phone.toString().replace(/\D/g, "");
  n = n.replace(/^whatsapp/, "");
  if (n.startsWith("0")) n = "972" + n.substring(1);
  if (n.length === 9 && !n.startsWith("972")) n = "972" + n;
  return n;
}

function mapReplyToStatus(reply) {
  if (!reply) return "תגובה התקבלה";
  const text = reply.toString();
  if (/(4|זקוקים|סיוע|help)/i.test(text)) return "זקוקים לסיוע";
  if (/(1|בסדר|הכל בסדר|כולם בסדר|ok|okay|fine|טוב)/i.test(text)) return "כולם בסדר";
  if (/(2|לא בטוח|לא יודע|unsure|unknown|don't know)/i.test(text)) return "לא בטוח";
  return "תגובה התקבלה";
}

function findColumnIndex(headers, names) {
  for (const name of names) {
    const idx = headers.indexOf(name);
    if (idx !== -1) return idx;
  }
  return -1;
}

function colIndexToLetter(index) {
  let letter = "";
  let i = index;
  while (i >= 0) {
    letter = String.fromCharCode(65 + (i % 26)) + letter;
    i = Math.floor(i / 26) - 1;
  }
  return letter;
}

/**
 * Reads all residents from a Google Sheet.
 * @param {string} sheetId - Google Sheet ID
 * @param {string} sheetName - Tab name
 * @returns {Promise<{headers: string[], residents: Object[], householdMembers: Object[]}>}
 */
async function readResidentsFromSheet(sheetId, sheetName) {
  const sheets = await getSheetsClient();
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: sheetName,
  });

  const rows = response.data.values || [];
  if (rows.length < 2) return {headers: [], residents: [], householdMembers: []};

  const headers = rows[0];
  const phoneIdx = findColumnIndex(headers, PHONE_COLUMNS);
  const residents = [];
  const householdMembers = [];
  let consecutiveEmpty = 0;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const isEmpty = row.every((cell) => !cell || String(cell).trim() === "");
    if (isEmpty) {
      consecutiveEmpty++;
      if (consecutiveEmpty >= 5) break;
      continue;
    }
    consecutiveEmpty = 0;

    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      if (headers[c]) obj[headers[c]] = row[c] || "";
    }
    obj.rowIndex = i + 1; // 1-based sheet row
    obj.normalizedPhone = phoneIdx !== -1 ? normalizePhone(row[phoneIdx]) : "";

    if (obj.normalizedPhone) {
      residents.push(obj);
      continue;
    }

    const firstName = String(obj["*שם פרטי"] || obj["שם פרטי"] || "").trim();
    const lastName = String(obj["*שם משפחה"] || obj["שם משפחה"] || "").trim();
    if (firstName || lastName) {
      householdMembers.push({
        ...obj,
        householdOnly: true,
        normalizedPhone: "",
      });
    }
  }

  return {headers, residents, householdMembers};
}

async function writeHouseholdMembers(members, extra = {}) {
  const col = db.collection("residentHouseholdMembers");
  const keep = new Set();
  const list = Array.isArray(members) ? members : [];
  const BATCH_SIZE = 450;

  for (let i = 0; i < list.length; i += BATCH_SIZE) {
    const batch = db.batch();
    const chunk = list.slice(i, i + BATCH_SIZE);
    for (const member of chunk) {
      const docId = "household_" + member.rowIndex;
      keep.add(docId);
      batch.set(col.doc(docId), {
        ...member,
        householdOnly: true,
        syncedAt: admin.firestore.FieldValue.serverTimestamp(),
        ...extra,
      }, {merge: true});
    }
    await batch.commit();
  }

  const existing = await col.get();
  const stale = existing.docs.filter((docSnap) => !keep.has(docSnap.id));
  for (let i = 0; i < stale.length; i += BATCH_SIZE) {
    const batch = db.batch();
    stale.slice(i, i + BATCH_SIZE).forEach((docSnap) => batch.delete(docSnap.ref));
    await batch.commit();
  }

  return list.length;
}

/**
 * Updates a single cell in a Google Sheet.
 */
async function updateSheetCell(sheetId, sheetName, row, colIndex, value) {
  const sheets = await getSheetsClient();
  const colLetter = colIndexToLetter(colIndex);
  const range = `${sheetName}!${colLetter}${row}`;

  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range,
    valueInputOption: "USER_ENTERED",
    requestBody: {values: [[value]]},
  });
}

/**
 * Batch-updates multiple cells in one Sheets API call.
 * updates: [{rowIndex, colIndex, value}, ...]
 */
async function batchUpdateSheetCells(sheetId, sheetName, updates) {
  if (!updates || updates.length === 0) return;
  const sheets = await getSheetsClient();
  const data = updates.map(({rowIndex, colIndex, value}) => ({
    range: `${sheetName}!${colIndexToLetter(colIndex)}${rowIndex}`,
    values: [[value]],
  }));
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {valueInputOption: "USER_ENTERED", data},
  });
}

async function clearSheetStatusColumns(sheetId, sheetName, columns, rowIndices) {
  const validColumns = columns.filter((idx) => idx !== undefined && idx !== -1);
  if (!sheetId || !sheetName || validColumns.length === 0 || rowIndices.length === 0) {
    return 0;
  }

  const updates = [];
  for (const rowIndex of rowIndices) {
    for (const colIndex of validColumns) {
      updates.push({rowIndex, colIndex, value: ""});
    }
  }

  const BATCH_SIZE = 450;
  for (let i = 0; i < updates.length; i += BATCH_SIZE) {
    await batchUpdateSheetCells(sheetId, sheetName, updates.slice(i, i + BATCH_SIZE));
  }
  return updates.length;
}

async function deleteCollection(collectionPath, batchSize = 450) {
  let deleted = 0;
  while (true) {
    const snap = await db.collection(collectionPath).limit(batchSize).get();
    if (snap.empty) return deleted;

    const batch = db.batch();
    snap.docs.forEach((docSnap) => batch.delete(docSnap.ref));
    await batch.commit();
    deleted += snap.size;
  }
}

/** Returns current Israel time as "DD.MM.YYYY HH:MM" */
function israelTime() {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat("he-IL", {
    timeZone: "Asia/Jerusalem",
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  });
  const p = {};
  fmt.formatToParts(now).forEach(({type, value}) => { p[type] = value; });
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
}

/**
 * Appends a single log row to the "Script Log" tab in a Google Sheet.
 * Columns: זמן | אירוע | טלפון | תגובה | סטטוס | הערות
 * Never throws — errors are swallowed so logging never blocks the main flow.
 */
async function appendSheetLog(sheetId, {event, phone, body, status, notes}) {
  if (!sheetId) return;
  try {
    console.log(`[SheetLog] Appending to sheetId=${sheetId}, range='Script Logs'!A:F`, {event, phone});
    const sheets = await getSheetsClient();
    await sheets.spreadsheets.values.append({
      spreadsheetId: sheetId,
      range: "'Script Logs'",
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      requestBody: {
        values: [[israelTime(), event || "", phone || "", body || "", status || "", notes || ""]],
      },
    });
  } catch (err) {
    console.error("[SheetLog] Failed to append:", err.message);
  }
}

// ============================================================================
// verifyEmergencySheetSource — Callable admin verification for Live/Drill sheets
// ============================================================================

exports.verifyEmergencySheetSource = functions
    .runWith({timeoutSeconds: 60, memory: "256MB"})
    .https.onCall(async (data, context) => {
      await requireAdmin(context);

      const mode = normalizeMode(data && data.mode);
      const sheetInput = (data && (data.sheetUrl || data.sheetId)) || "";
      const sheetId = extractSpreadsheetId(sheetInput);
      const sheetName = (data && data.sheetName) || "גיליון1";

      if (!sheetId) {
        throw new functions.https.HttpsError("invalid-argument", "Missing Google Sheet URL or ID");
      }

      try {
        const sheetData = await readResidentsFromSheet(sheetId, sheetName);
        const headers = sheetData.headers || [];
        const phoneColumnIndex = findColumnIndex(headers, PHONE_COLUMNS);
        const statusColumnIndex = headers.indexOf(STATUS_COLUMN_NAME);
        const timestampColumnIndex = headers.indexOf(TIMESTAMP_COLUMN_NAME);
        const replyColumnIndex = headers.indexOf(REPLY_COLUMN_NAME);
        const warnings = [];

        if (phoneColumnIndex === -1) {
          warnings.push("לא נמצאה עמודת טלפון מזוהה");
        }
        if (statusColumnIndex === -1) {
          warnings.push(`לא נמצאה עמודת ${STATUS_COLUMN_NAME}`);
        }
        if (timestampColumnIndex === -1) {
          warnings.push(`לא נמצאה עמודת ${TIMESTAMP_COLUMN_NAME}`);
        }
        if (replyColumnIndex === -1) {
          warnings.push(`לא נמצאה עמודת ${REPLY_COLUMN_NAME}`);
        }

        await fsLog("verify_sheet", "info", `Verified ${mode} sheet`, {
          mode,
          sheetId,
          sheetName,
          residentCount: sheetData.residents.length,
          warnings,
        });

        return {
          ok: true,
          mode,
          sheetId,
          sheetName,
          residentCount: sheetData.residents.length,
          headers,
          phoneColumnIndex,
          statusColumnIndex,
          timestampColumnIndex,
          replyColumnIndex,
          warnings,
          serviceAccountEmail: functionsServiceAccountEmail(),
          verifiedAt: new Date().toISOString(),
        };
      } catch (err) {
        const message = sheetAccessError(err, sheetId, sheetName);
        await fsLog("verify_sheet", "error", `Verify ${mode} sheet failed: ${message}`, {
          mode,
          sheetId,
          sheetName,
        });
        throw new functions.https.HttpsError("failed-precondition", message, {
          sheetId,
          sheetName,
          serviceAccountEmail: functionsServiceAccountEmail(),
        });
      }
    });

// ============================================================================
// endEmergencyEvent — Callable admin cleanup for Firebase-centered emergency mode
// ============================================================================

exports.endEmergencyEvent = functions
    .runWith({timeoutSeconds: 540, memory: "512MB"})
    .https.onCall(async (data, context) => {
      const {uid, user} = await requireAdmin(context);
      const clearSheet = data && data.clearSheet !== false;
      const userAlias = user.alias || user.email || uid;
      const activeRef = db.doc("system/activeEmergency");
      const activeSnap = await activeRef.get();
      const active = activeSnap.exists ? activeSnap.data() : {};
      const activeEventId = active.eventId || `end_emergency_${Date.now()}`;

      await fsLog(activeEventId, "info", `End emergency started by ${userAlias}`, {
        uid,
        clearSheet,
        active,
      });

      let clearedSheetCells = 0;
      let sheetCleanupError = null;
      if (clearSheet && active.sheetId && active.sheetName) {
        try {
          const sheetData = await readResidentsFromSheet(active.sheetId, active.sheetName);
          const rowIndices = sheetData.residents.map((resident) => resident.rowIndex).filter(Boolean);
          clearedSheetCells = await clearSheetStatusColumns(
              active.sheetId,
              active.sheetName,
              [active.statusColumnIndex, active.timestampColumnIndex, active.replyColumnIndex],
              rowIndices,
          );
          await appendSheetLog(active.sheetId, {
            event: "ניקוי אירוע",
            phone: "",
            body: "",
            status: "הסתיים",
            notes: `נוקה על ידי ${userAlias} דרך Firebase`,
          });
        } catch (err) {
          const message = sheetAccessError(err, active.sheetId, active.sheetName);
          sheetCleanupError = message;
          await fsLog(activeEventId, "error", `Sheet cleanup failed: ${message}`);
        }
      }

      const deletedEventLogs = await deleteCollection("eventLogs");
      const deletedResidents = await deleteCollection("residents");
      const deletedHouseholdMembers = await deleteCollection("residentHouseholdMembers");
      const deletedTasks = await deleteCollection("tasks");

      await activeRef.set({
        mode: "none",
        previousMode: active.mode || "none",
        eventId: activeEventId,
        clearedAt: admin.firestore.FieldValue.serverTimestamp(),
        clearedBy: uid,
        clearedByAlias: userAlias,
      }, {merge: false});

      await fsLog(activeEventId, "info", `End emergency complete by ${userAlias}`, {
        deletedEventLogs,
        deletedResidents,
        deletedHouseholdMembers,
        deletedTasks,
        clearedSheetCells,
        sheetCleanupError,
      });

      return {
        success: true,
        eventId: activeEventId,
        deletedEventLogs,
        deletedResidents,
        deletedHouseholdMembers,
        deletedTasks,
        clearedSheetCells,
        sheetCleanupError,
      };
    });

// ============================================================================
// triggerGreenEyes — Firestore onCreate trigger
// ============================================================================
// Triggered when a new document is created in "emergencyEvents/{eventId}".
// Reads residents from the appropriate Google Sheet, populates Firestore,
// and sends WhatsApp messages via Twilio.
// ============================================================================

exports.triggerGreenEyes = functions
    .runWith({timeoutSeconds: 540, memory: "512MB"})
    .firestore.document("emergencyEvents/{eventId}")
    .onCreate(async (snapshot, context) => {
      const eventId = context.params.eventId;
      const eventData = snapshot.data();
      const eventRef = snapshot.ref;

      const mode = normalizeMode(eventData.mode || "live");
      console.log(`[GreenEyes] Triggered: ${eventId}, mode: ${mode}`);
      await fsLog(eventId, "info", `Triggered — mode: ${mode}`);

      // Resolve config: prefer event data, fall back to functions.config()
      const modeConfig = (functions.config().mode || {})[mode] || {};
      const sheetId = eventData.sheetId || modeConfig.sheet_id;
      const sheetName = eventData.sheetName || modeConfig.sheet_name || "2025";
      const contentSid = eventData.contentSid || modeConfig.content_sid;
      const twilioConfig = functions.config().twilio || {};
      const messagingServiceSid = twilioConfig.messaging_service_sid;

      const providerSettings = await readGreenEyesProviderSettings();
      const metaSend = providerSettings.provider === "meta" ?
        resolveMetaGreenEyesConfig(mode, providerSettings, modeConfig) :
        null;
      if (metaSend) await fsLog(eventId, "info", `Provider: Meta Cloud API — template ${metaSend.templateName || "(missing)"}`);

      if (metaSend ? (!sheetId || metaSend.missing.length > 0) : (!sheetId || !contentSid || !messagingServiceSid)) {
        const missing = [];
        if (!sheetId) missing.push("sheetId");
        if (metaSend) {
          missing.push(...metaSend.missing);
        } else {
          if (!contentSid) missing.push("contentSid");
          if (!messagingServiceSid) missing.push("messagingServiceSid");
        }
        console.error(`[GreenEyes] Missing config: ${missing.join(", ")}`);
        await fsLog(eventId, "error", `Missing config: ${missing.join(", ")}`);
        await eventRef.update({
          status: "error",
          error: `Missing configuration: ${missing.join(", ")}`,
          completedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        return null;
      }

      // Update status to "reading_sheet"
      await eventRef.update({status: "reading_sheet"});
      await fsLog(eventId, "info", `Reading sheet: ${sheetId} / ${sheetName}`);

      // Step 1: Read residents from Google Sheet (fresh pull)
      let headers; let residents; let householdMembers;
      try {
        const sheetData = await readResidentsFromSheet(sheetId, sheetName);
        headers = sheetData.headers;
        residents = sheetData.residents;
        householdMembers = sheetData.householdMembers || [];
        console.log(`[GreenEyes] Read ${residents.length} residents from sheet`);
        await fsLog(eventId, "info", `Read ${residents.length} residents from sheet`);
      } catch (err) {
        console.error("[GreenEyes] Sheet read error:", err);
        await fsLog(eventId, "error", `Sheet read failed: ${err.message}`);
        await eventRef.update({
          status: "error",
          error: `Sheet read failed: ${err.message}`,
          completedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        return null;
      }

      if (residents.length === 0) {
        await fsLog(eventId, "warn", "No residents found in sheet");
        await eventRef.update({
          status: "error",
          error: "No residents found in sheet",
          completedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        return null;
      }

      // Step 2: Populate Firestore residents collection (batch writes)
      await eventRef.update({
        status: "populating_firestore",
        totalResidents: residents.length,
      });

      const BATCH_SIZE = 450; // Firestore batch limit is 500
      for (let i = 0; i < residents.length; i += BATCH_SIZE) {
        const batch = db.batch();
        const chunk = residents.slice(i, i + BATCH_SIZE);

        for (const resident of chunk) {
          const docId = "resident_" + resident.normalizedPhone;
          const ref = db.collection("residents").doc(docId);
          batch.set(ref, {
            ...resident,
            syncedAt: admin.firestore.FieldValue.serverTimestamp(),
            source: "google_sheets",
            mode: mode,
          }, {merge: true});
        }

        await batch.commit();
        console.log(`[GreenEyes] Firestore batch ${Math.floor(i / BATCH_SIZE) + 1} committed`);
      }

      const householdCount = await writeHouseholdMembers(householdMembers, {
        source: "google_sheets",
        mode: mode,
      });
      console.log(`[GreenEyes] Wrote ${householdCount} household members without phones`);
      await fsLog(eventId, "info", `Wrote ${householdCount} household members without phones`);

      // Step 3: Set system/activeEmergency for webhook lookups
      const statusIdx = headers.indexOf(STATUS_COLUMN_NAME);
      const timestampIdx = headers.indexOf(TIMESTAMP_COLUMN_NAME);
      const replyIdx = headers.indexOf(REPLY_COLUMN_NAME);

      await db.doc("system/activeEmergency").set({
        mode,
        eventId,
        sheetId,
        sheetName,
        contentSid,
        ...(metaSend ? {
          contentSid: contentSid || null,
          provider: "meta",
          metaTemplateName: metaSend.templateName,
          metaTemplateLanguage: metaSend.templateLanguage,
        } : {}),
        statusColumnIndex: statusIdx,
        timestampColumnIndex: timestampIdx,
        replyColumnIndex: replyIdx,
        activatedAt: admin.firestore.FieldValue.serverTimestamp(),
        activatedBy: eventData.triggeredBy || "system",
      });

      // Step 4: Send WhatsApp messages in parallel batches
      await eventRef.update({status: "sending_messages"});

      let sentCount = 0;
      let errorCount = 0;
      const errors = [];
      const sheetUpdates = []; // Collected for one batch write at the end
      const sendTime = israelTime();

      const client = metaSend ? null : getTwilioClient();
      const validResidents = residents.filter((r) => r.normalizedPhone);

      // Send 15 messages concurrently; pause 300ms between batches
      const SEND_BATCH_SIZE = 15;
      for (let i = 0; i < validResidents.length; i += SEND_BATCH_SIZE) {
        const batch = validResidents.slice(i, i + SEND_BATCH_SIZE);

        await Promise.all(batch.map(async (resident) => {
          const phone = resident.normalizedPhone;
          try {
            if (metaSend) {
              await sendMetaTemplate(metaSend, phone);
            } else {
              await client.messages.create({
                to: `whatsapp:+${phone}`,
                messagingServiceSid: messagingServiceSid,
                contentSid: contentSid,
              });
            }
            sentCount++;
            // Collect sheet updates (status + send timestamp)
            if (statusIdx !== -1) {
              sheetUpdates.push({rowIndex: resident.rowIndex, colIndex: statusIdx, value: "הודעה נשלחה"});
            }
            if (timestampIdx !== -1) {
              sheetUpdates.push({rowIndex: resident.rowIndex, colIndex: timestampIdx, value: sendTime});
            }
          } catch (err) {
            errorCount++;
            errors.push({phone, row: resident.rowIndex, error: err.message});
            const providerLabel = metaSend ? "Meta" : "Twilio";
            console.error(`[GreenEyes] ${providerLabel} error for ${phone}:`, err.message);
            await fsLog(eventId, "error", `${providerLabel} error for +${phone}: ${err.message}`);
          }
        }));

        // Brief pause between batches to stay within Twilio rate limits
        if (i + SEND_BATCH_SIZE < validResidents.length) {
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      }

      await fsLog(eventId, "info", `Sending done — sent: ${sentCount}, errors: ${errorCount}`);

      // Step 5: Batch-update sheet (one API call for all rows)
      if (sheetUpdates.length > 0) {
        try {
          await batchUpdateSheetCells(sheetId, sheetName, sheetUpdates);
          console.log(`[GreenEyes] Sheet batch-updated: ${sheetUpdates.length} cells`);
          await fsLog(eventId, "info", `Sheet batch-updated: ${sheetUpdates.length} cells`);
        } catch (sheetErr) {
          console.error("[GreenEyes] Sheet batch update error:", sheetErr.message);
          await fsLog(eventId, "error", `Sheet batch update failed: ${sheetErr.message}`);
        }
      }

      // Step 6: Update event status to complete
      await eventRef.update({
        status: "completed",
        sentCount,
        errorCount,
        errors: errors.slice(0, 20),
        completedAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      console.log(`[GreenEyes] Complete. Sent: ${sentCount}, Errors: ${errorCount}`);
      await fsLog(eventId, "info", `Complete — sent: ${sentCount}, errors: ${errorCount}`, {sentCount, errorCount});
      return null;
    });

// ============================================================================
// handleTwilioWebhook — HTTP endpoint for Twilio inbound messages
// ============================================================================
// Twilio sends POST with form-encoded: From, Body, To, MessageSid, etc.
// This function:
//   1. Reads the active emergency mode from system/activeEmergency
//   2. Maps the reply text to a status
//   3. Updates the resident doc in Firestore
//   4. Writes the status back to the correct Google Sheet
//   5. Returns a TwiML response
//
// Twilio webhook URL (after deploy):
//   https://us-central1-emergency-dashboard-a3842.cloudfunctions.net/handleTwilioWebhook
// ============================================================================

exports.handleTwilioWebhook = functions
    .runWith({timeoutSeconds: 60, memory: "256MB", maxInstances: 100})
    .https.onRequest(async (req, res) => {
      if (req.method !== "POST") {
        res.status(405).send("Method Not Allowed");
        return;
      }

      console.log("[TwilioWebhook] Received inbound message");

      // Debug: log full request details so we can see exactly what Studio sends
      console.log("[TwilioWebhook] Content-Type:", req.headers["content-type"]);
      console.log("[TwilioWebhook] Raw body keys:", JSON.stringify(Object.keys(req.body || {})));
      console.log("[TwilioWebhook] Raw body:", JSON.stringify(req.body));

      // Accept both form-encoded (Twilio direct) and JSON (Studio HTTP Request)
      // Also try lowercase field names as fallback
      const fromRaw = req.body.From || req.body.from || "";
      const body = req.body.Body || req.body.body || "";

      await fsLog(null, "info", `Webhook received — From: ${fromRaw}, Body: ${body}`);

      if (!fromRaw || !body) {
        console.warn("[TwilioWebhook] Missing From or Body");
        console.warn("[TwilioWebhook] Full body was:", JSON.stringify(req.body));
        await fsLog(null, "warn", `Webhook missing From or Body — body keys: ${JSON.stringify(Object.keys(req.body || {}))}`);
        res.status(200).type("text/xml").send("<Response></Response>");
        return;
      }

      const phone = normalizePhone(fromRaw);
      console.log(`[TwilioWebhook] From: ${phone}, Body: ${body}`);

      // Read active emergency config
      const activeSnap = await db.doc("system/activeEmergency").get();
      if (!activeSnap.exists) {
        console.warn("[TwilioWebhook] No active emergency found");
        await fsLog(null, "warn", `No active emergency — reply from +${phone} ignored`);
        res.status(200).type("text/xml").send("<Response></Response>");
        return;
      }

      const active = activeSnap.data();
      const mode = active.mode || "live";
      const activeEventId = active.eventId || null;
      const sheetId = active.sheetId;
      const sheetName = active.sheetName || "2025";
      const statusColIdx = active.statusColumnIndex;
      const timestampColIdx = active.timestampColumnIndex;
      const replyColIdx = active.replyColumnIndex;

      if (mode === "none") {
        console.warn("[TwilioWebhook] Emergency mode is 'none', ignoring");
        await fsLog(activeEventId, "warn", `Mode is 'none' — reply from +${phone} ignored`);
        res.status(200).type("text/xml").send("<Response></Response>");
        return;
      }

      // Map reply to status
      const mappedStatus = mapReplyToStatus(body);
      console.log(`[TwilioWebhook] Mapped status: ${mappedStatus}`);
      await fsLog(activeEventId, "info", `Reply from +${phone}: "${body}" → ${mappedStatus}`);

      // Find and update resident in Firestore
      const residentId = "resident_" + phone;
      const residentRef = db.collection("residents").doc(residentId);
      const residentSnap = await residentRef.get();

      let rowIndex = null;
      let residentFound = false;

      if (residentSnap.exists) {
        rowIndex = residentSnap.data().rowIndex;
        await residentRef.update({
          [STATUS_COLUMN_NAME]: mappedStatus,
          lastReply: body,
          lastReplyAt: admin.firestore.FieldValue.serverTimestamp(),
          lastStatusChange: admin.firestore.FieldValue.serverTimestamp(),
        });
        residentFound = true;
        console.log(`[TwilioWebhook] Firestore updated: ${residentId}`);
        await fsLog(activeEventId, "info", `Firestore updated: ${residentId} → ${mappedStatus}`);
      } else {
        // Fallback: query by normalizedPhone field
        const querySnap = await db.collection("residents")
            .where("normalizedPhone", "==", phone)
            .limit(1)
            .get();

        if (!querySnap.empty) {
          const doc = querySnap.docs[0];
          rowIndex = doc.data().rowIndex;
          await doc.ref.update({
            [STATUS_COLUMN_NAME]: mappedStatus,
            lastReply: body,
            lastReplyAt: admin.firestore.FieldValue.serverTimestamp(),
            lastStatusChange: admin.firestore.FieldValue.serverTimestamp(),
          });
          residentFound = true;
          console.log(`[TwilioWebhook] Firestore updated via query: ${doc.id}`);
          await fsLog(activeEventId, "info", `Firestore updated (query): ${doc.id} → ${mappedStatus}`);
        } else {
          console.warn(`[TwilioWebhook] No resident found for phone: ${phone}`);
          await fsLog(activeEventId, "warn", `No resident found for +${phone}`);
        }
      }

      // ─── RESPOND TO STUDIO IMMEDIATELY ───────────────────────────────────
      // Must happen before any Sheets writes so Studio never times out under
      // concurrent load. Firebase keeps the function alive to finish the work.
      res.status(200).type("text/xml").send("<Response></Response>");

      // ─── GOOGLE SHEET UPDATES (fire-and-forget after responding) ─────────
      // Sheets API is rate-limited (~60 writes/min). Under 65+ concurrent
      // replies these writes can take 25-60s — fine now that we've responded.
      if (!residentFound) {
        appendSheetLog(sheetId, {
          event: "⚠️ תושב לא נמצא",
          phone,
          body,
          status: mappedStatus,
          notes: `טלפון ${phone} לא קיים ב-Firestore`,
        }).catch((err) => console.error("[TwilioWebhook] SheetLog error:", err.message));
      } else if (sheetId && rowIndex) {
        const sheetUpdates = [];
        if (statusColIdx !== undefined && statusColIdx !== -1) {
          sheetUpdates.push({rowIndex, colIndex: statusColIdx, value: mappedStatus});
        }
        if (replyColIdx !== undefined && replyColIdx !== -1) {
          sheetUpdates.push({rowIndex, colIndex: replyColIdx, value: body});
        }
        if (timestampColIdx !== undefined && timestampColIdx !== -1) {
          sheetUpdates.push({rowIndex, colIndex: timestampColIdx, value: israelTime()});
        }

        const doSheetWork = async () => {
          if (sheetUpdates.length > 0) {
            await batchUpdateSheetCells(sheetId, sheetName, sheetUpdates);
            console.log(`[TwilioWebhook] Sheet batch-updated: row ${rowIndex} → ${mappedStatus}`);
            await fsLog(activeEventId, "info", `Sheet row ${rowIndex} batch-updated → ${mappedStatus}`);
          }
          await appendSheetLog(sheetId, {
            event: "✅ תגובה עודכנה",
            phone,
            body,
            status: mappedStatus,
            notes: `שורה ${rowIndex} — Firebase + גיליון עודכנו`,
          });
        };

        doSheetWork().catch(async (sheetErr) => {
          console.error("[TwilioWebhook] Sheet write-back error:", sheetErr.message);
          await fsLog(activeEventId, "error", `Sheet write-back failed: ${sheetErr.message}`);
          appendSheetLog(sheetId, {
            event: "❌ שגיאת עדכון גיליון",
            phone,
            body,
            status: mappedStatus,
            notes: sheetErr.message,
          }).catch(() => {});
        });
      } else if (sheetId && !rowIndex) {
        appendSheetLog(sheetId, {
          event: "✅ Firebase עודכן",
          phone,
          body,
          status: mappedStatus,
          notes: "rowIndex חסר — גיליון לא עודכן",
        }).catch((err) => console.error("[TwilioWebhook] SheetLog error:", err.message));
      }
    });

// ============================================================================
// syncResidentsManual — Callable function (admin-only manual residents sync)
// ============================================================================
// Reads residents from Google Sheets and writes them to Firestore WITHOUT
// triggering any WhatsApp messages or creating an emergencyEvents document.
// Used by admins to refresh תמונת מצב during a soft emergency.
// ============================================================================

exports.syncResidentsManual = functions
    .runWith({timeoutSeconds: 300, memory: "512MB"})
    .https.onCall(async (data, context) => {
      if (!context.auth) {
        throw new functions.https.HttpsError("unauthenticated", "Authentication required");
      }

      const uid = context.auth.uid;
      const syncId = `manual_sync_${Date.now()}`;

      const userSnap = await db.collection("users").doc(uid).get();
      if (!userSnap.exists || userSnap.data().role !== "admin") {
        throw new functions.https.HttpsError("permission-denied", "Admin role required");
      }

      const userAlias = userSnap.data().alias || userSnap.data().email || uid;

      console.log(`[SyncResidents] Manual sync started by ${userAlias} (${uid})`);
      await fsLog(syncId, "info", `Manual residents sync started by ${userAlias}`);

      const modeConfig = (functions.config().mode || {}).live || {};
      const sheetId = data.sheetId || modeConfig.sheet_id;
      const sheetName = data.sheetName || modeConfig.sheet_name || "2025";

      if (!sheetId) {
        await fsLog(syncId, "error", "Missing sheetId — cannot sync");
        throw new functions.https.HttpsError("failed-precondition", "Sheet ID not configured");
      }

      let residents;
      let householdMembers;
      try {
        const sheetData = await readResidentsFromSheet(sheetId, sheetName);
        residents = sheetData.residents;
        householdMembers = sheetData.householdMembers || [];
        console.log(`[SyncResidents] Read ${residents.length} residents from sheet`);
        await fsLog(syncId, "info", `Read ${residents.length} residents from sheet`);
      } catch (err) {
        console.error("[SyncResidents] Sheet read error:", err);
        await fsLog(syncId, "error", `Sheet read failed: ${err.message}`);
        throw new functions.https.HttpsError("internal", `Sheet read failed: ${err.message}`);
      }

      if (residents.length === 0) {
        await fsLog(syncId, "warn", "No residents found in sheet");
        throw new functions.https.HttpsError("not-found", "No residents found in sheet");
      }

      const BATCH_SIZE = 450;
      let writtenCount = 0;
      for (let i = 0; i < residents.length; i += BATCH_SIZE) {
        const batch = db.batch();
        const chunk = residents.slice(i, i + BATCH_SIZE);
        for (const resident of chunk) {
          const docId = "resident_" + resident.normalizedPhone;
          const ref = db.collection("residents").doc(docId);
          batch.set(ref, {
            ...resident,
            syncedAt: admin.firestore.FieldValue.serverTimestamp(),
            source: "manual_sync",
            syncedBy: uid,
            syncedByAlias: userAlias,
          }, {merge: true});
        }
        await batch.commit();
        writtenCount += chunk.length;
        console.log(`[SyncResidents] Batch ${Math.floor(i / BATCH_SIZE) + 1} committed (${writtenCount}/${residents.length})`);
      }

      const householdCount = await writeHouseholdMembers(householdMembers, {
        source: "manual_sync",
        syncedBy: uid,
        syncedByAlias: userAlias,
      });

      await fsLog(syncId, "info", `Manual sync complete — ${writtenCount} residents written by ${userAlias}`, {
        syncedBy: uid,
        syncedByAlias: userAlias,
        totalResidents: writtenCount,
        householdMembers: householdCount,
        type: "manual_sync",
      });

      console.log(`[SyncResidents] Done — ${writtenCount} residents synced by ${userAlias}`);
      return {success: true, count: writtenCount, householdCount, syncId};
    });

// ============================================================================
// tickDrillSandbox — scheduled runner for the admin drill sandbox
// ============================================================================
// Applies due minute-buckets on drillRuns whose status is "running".
// Does not send WhatsApp, does not write a sheet, and does not create
// emergencyEvents. If emergency mode is live or a real green-eyes send is
// still in progress, the run is paused instead of writing. Pause freezes
// the schedule; resume continues from that timestamp and does not skip
// minutes that were already due.

const {tickDrillSandbox} = require("./drillSandbox");

exports.tickDrillSandbox = functions
    .runWith({timeoutSeconds: 540, memory: "512MB"})
    .pubsub.schedule("every 1 minutes")
    .timeZone("Asia/Jerusalem")
    .onRun(async () => {
      await tickDrillSandbox(db, admin);
      return null;
    });
