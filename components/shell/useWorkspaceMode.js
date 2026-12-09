"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { doc, setDoc } from "firebase/firestore";
import { db } from "@/firebase";
import {
  defaultWorkspaceMode,
  mergeWorkspaceMode,
  readLocalWorkspaceMode,
  toRemoteWorkspaceMode,
  writeLocalWorkspaceMode,
} from "@/lib/workspaceMode";

function remoteSignature(remoteMode) {
  if (remoteMode === undefined) return "pending";
  if (!remoteMode) return "none";
  try {
    return JSON.stringify(toRemoteWorkspaceMode(remoteMode));
  } catch {
    return "none";
  }
}

export default function useWorkspaceMode(uid, remoteMode) {
  const [mode, setMode] = useState(defaultWorkspaceMode);
  const lastWritten = useRef("");
  const modeRef = useRef(mode);
  const remoteSig = useMemo(() => remoteSignature(remoteMode), [remoteMode]);
  modeRef.current = mode;

  useEffect(() => {
    if (!uid) {
      setMode(defaultWorkspaceMode());
      lastWritten.current = "";
      return;
    }

    let local = null;
    try {
      local = readLocalWorkspaceMode(window.localStorage, uid);
    } catch {
      local = null;
    }

    if (remoteSig === "pending") {
      setMode(local || defaultWorkspaceMode());
      return;
    }

    const next = mergeWorkspaceMode(remoteSig === "none" ? null : remoteMode, local);
    const remote = toRemoteWorkspaceMode(next);
    lastWritten.current = JSON.stringify(remote);
    setMode(next);
    try {
      writeLocalWorkspaceMode(window.localStorage, uid, next);
    } catch {
      /* ignore cache failures */
    }

    if (remoteSig === "none" && local) {
      setDoc(doc(db, "users", uid), { workspaceMode: remote }, { merge: true }).catch((err) => {
        console.error("Failed to migrate workspaceMode", err);
      });
    }
  }, [uid, remoteSig, remoteMode]);

  const commit = useCallback(
    async (next) => {
      const normalized = {
        enabled: Boolean(next.enabled),
        layout: toRemoteWorkspaceMode(next).layout,
      };
      const remote = toRemoteWorkspaceMode(normalized);
      const signature = JSON.stringify(remote);
      setMode(normalized);
      modeRef.current = normalized;
      if (signature === lastWritten.current) return;
      lastWritten.current = signature;
      if (!uid) return;
      try {
        writeLocalWorkspaceMode(window.localStorage, uid, normalized);
      } catch {
        /* the on-screen layout still updates */
      }
      try {
        await setDoc(doc(db, "users", uid), { workspaceMode: remote }, { merge: true });
      } catch (err) {
        console.error("Failed to persist workspaceMode", err);
      }
    },
    [uid]
  );

  const setEnabled = useCallback(
    (enabled) => {
      commit({ ...modeRef.current, enabled });
    },
    [commit]
  );

  const persistLayout = useCallback(
    (layout) => {
      commit({ ...modeRef.current, layout });
    },
    [commit]
  );

  return { mode, setEnabled, persistLayout };
}
