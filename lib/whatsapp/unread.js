/**
 * Staff inbox badges live on conversationUserStates/{conversationId}_{userId}.
 * Reading or marking unread updates every staff row for that conversation.
 * This module never talks to Meta.
 */

export function unreadCountForManualMark(current) {
  const count = Number(current);
  if (Number.isFinite(count) && count > 0) return count;
  return 1;
}

/** A read that started before a newer manual "unread" must not clear it. */
export function readClearAllowed(seqAtStart, seqNow) {
  return (Number(seqAtStart) || 0) === (Number(seqNow) || 0);
}

export function nextManualUnreadState(existing) {
  const previous = existing || {};
  return {
    unreadCount: unreadCountForManualMark(previous.unreadCount),
    unreadSeq: (Number(previous.unreadSeq) || 0) + 1,
  };
}

function stateDocId(conversationId, userId) {
  return `${conversationId}_${userId}`;
}

function userIdFromStateDoc(docId, conversationId) {
  const prefix = `${conversationId}_`;
  return typeof docId === "string" && docId.startsWith(prefix) ? docId.slice(prefix.length) : "";
}

function targetsToClear(docs, conversationId, actingUserId) {
  const targets = new Map();
  for (const doc of docs || []) {
    const data = doc.data() || {};
    const targetUserId = String(data.userId || userIdFromStateDoc(doc.id, conversationId) || "");
    if (!targetUserId) continue;
    const unread = Number(data.unreadCount) || 0;
    if (targetUserId !== actingUserId && unread <= 0) continue;
    targets.set(targetUserId, Number(data.unreadSeq) || 0);
  }
  if (!targets.has(actingUserId)) targets.set(actingUserId, 0);
  return [...targets.entries()].map(([userId, seqAtStart]) => ({ userId, seqAtStart }));
}

async function clearOneUser(db, { conversationId, userId, seqAtStart, now }) {
  const stateRef = db.collection("conversationUserStates").doc(stateDocId(conversationId, userId));
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(stateRef);
    const seqNow = Number(snap.data()?.unreadSeq) || 0;
    if (!readClearAllowed(seqAtStart, seqNow)) return;
    tx.set(
      stateRef,
      { conversationId, userId, unreadCount: 0, lastReadAt: now(), updatedAt: now() },
      { merge: true }
    );
  });
}

export async function clearUnreadForStaff(db, { conversationId, userId, now }) {
  if (!conversationId || !userId) return;
  const snap = await db.collection("conversationUserStates").where("conversationId", "==", conversationId).get();
  const targets = targetsToClear(snap.docs, conversationId, userId);
  await Promise.all(targets.map((target) => clearOneUser(db, { conversationId, ...target, now })));
}

async function staffUserIds(db, actingUserId = null) {
  const usersSnap = await db.collection("users").get();
  const ids = new Set(usersSnap.docs.map((doc) => doc.id).filter(Boolean));
  if (actingUserId) ids.add(actingUserId);
  return [...ids];
}

export async function bumpUnreadForStaff(db, { conversationId, increment, now }) {
  const userIds = await staffUserIds(db);
  for (let i = 0; i < userIds.length; i += 400) {
    const batch = db.batch();
    userIds.slice(i, i + 400).forEach((userId) => {
      batch.set(
        db.collection("conversationUserStates").doc(stateDocId(conversationId, userId)),
        { conversationId, userId, unreadCount: increment(1), updatedAt: now() },
        { merge: true }
      );
    });
    await batch.commit();
  }
}

async function markOneUserUnread(db, { conversationId, userId, now }) {
  const stateRef = db.collection("conversationUserStates").doc(stateDocId(conversationId, userId));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(stateRef);
    const next = nextManualUnreadState(snap.exists ? snap.data() : null);
    tx.set(
      stateRef,
      { conversationId, userId, unreadCount: next.unreadCount, unreadSeq: next.unreadSeq, updatedAt: now() },
      { merge: true }
    );
    return next;
  });
}

/** Manual "סימון כלא נקרא" is shared by every staff member. */
export async function markUnreadForStaff(db, { conversationId, userId, now }) {
  if (!conversationId || !userId) return null;
  const userIds = await staffUserIds(db, userId);
  const written = await Promise.all(
    userIds.map(async (targetUserId) => ({
      userId: targetUserId,
      ...(await markOneUserUnread(db, { conversationId, userId: targetUserId, now })),
    }))
  );
  return written.find((row) => row.userId === userId) || null;
}
