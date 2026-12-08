"use client";

import { useEffect, useRef, useState } from "react";
import { Mic } from "lucide-react";
import { formatVoiceDuration } from "@/lib/whatsapp/oggOpus";
import { voiceComposerControls } from "@/lib/whatsapp/composer";
import { MAX_VOICE_NOTE_MS, recorderMimeType, recordingToVoiceFile } from "./encodeVoiceNote";

function microphoneError(error) {
  const name = error?.name || "";
  if (name === "NotAllowedError" || name === "SecurityError") return "אין הרשאה למיקרופון";
  if (name === "NotFoundError") return "לא נמצא מיקרופון";
  return error?.message || "ההקלטה נכשלה";
}

export default function VoiceNoteRecorder({ disabled = false, onSend, onPreview, onError, onRecordingChange }) {
  const [recording, setRecording] = useState(false);
  const [sending, setSending] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const startedRef = useRef(0);
  const finishingRef = useRef(false);

  const releaseStream = () => {
    window.clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  useEffect(() => () => {
    onRecordingChange?.(false);
    if (finishingRef.current) return;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    chunksRef.current = [];
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        /* already stopped */
      }
    }
    releaseStream();
  }, [onRecordingChange]);

  useEffect(() => {
    onRecordingChange?.(recording);
  }, [recording, onRecordingChange]);

  const fail = (error) => {
    onError?.(new Error(microphoneError(error)));
  };

  const cancel = () => {
    if (finishingRef.current) return;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    chunksRef.current = [];
    if (recorder && recorder.state !== "inactive") recorder.stop();
    releaseStream();
    setRecording(false);
    setElapsed(0);
  };

  const start = async () => {
    if (disabled || recording || sending) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      fail(new Error("הדפדפן לא תומך בהקלטה"));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      const mime = recorderMimeType();
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data?.size) chunksRef.current.push(event.data);
      };
      recorder.start(250);
      recorderRef.current = recorder;
      streamRef.current = stream;
      startedRef.current = Date.now();
      setElapsed(0);
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        const next = Date.now() - startedRef.current;
        setElapsed(next);
        if (next >= MAX_VOICE_NOTE_MS) send();
      }, 200);
    } catch (error) {
      releaseStream();
      setRecording(false);
      fail(error);
    }
  };

  const send = async () => {
    if (finishingRef.current) return;
    const recorder = recorderRef.current;
    if (!recorder) return;
    finishingRef.current = true;
    setSending(true);
    // Leave the recording bar before the upload, so its שלח does not sit beside the text שלח.
    setRecording(false);
    onRecordingChange?.(false);
    setElapsed(0);
    try {
      const blob = await new Promise((resolve) => {
        const type = recorder.mimeType || "audio/webm";
        recorder.addEventListener("stop", () => {
          resolve(new Blob(chunksRef.current, { type }));
        }, { once: true });
        if (recorder.state === "inactive") {
          resolve(new Blob(chunksRef.current, { type }));
        } else {
          recorder.stop();
        }
      });
      recorderRef.current = null;
      releaseStream();
      if (!blob.size) throw new Error("ההקלטה ריקה");
      onPreview?.(blob);
      const file = await recordingToVoiceFile(blob);
      await onSend?.(file);
    } catch (error) {
      releaseStream();
      setRecording(false);
      onRecordingChange?.(false);
      fail(error);
    } finally {
      chunksRef.current = [];
      finishingRef.current = false;
      setSending(false);
      setElapsed(0);
    }
  };

  const { showVoiceSend } = voiceComposerControls({ recording });
  if (showVoiceSend) {
    return (
      <>
        <div className="flex min-w-0 flex-1 items-center gap-2 px-3" aria-live="polite">
          <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500" aria-hidden="true" />
          <span className="text-sm font-medium text-red-600">מקליט</span>
          <span className="tabular-nums text-sm text-stone-700">{formatVoiceDuration(elapsed)}</span>
        </div>
        <button type="button" className="v2-btn v2-btn-sm" onClick={cancel} disabled={sending}>
          ביטול
        </button>
        <button
          type="button"
          className="v2-btn v2-btn-primary rounded-full px-4"
          onClick={send}
          disabled={sending}
        >
          שלח
        </button>
      </>
    );
  }

  return (
    <button
      type="button"
      className="grid h-9 w-9 place-items-center rounded-full text-stone-500 hover:bg-stone-100 disabled:opacity-40"
      title="הודעה קולית"
      aria-label="הקלטת הודעה קולית"
      disabled={disabled || sending}
      onClick={start}
    >
      <Mic className="h-5 w-5" />
    </button>
  );
}
