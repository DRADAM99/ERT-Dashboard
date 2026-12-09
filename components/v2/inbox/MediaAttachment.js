"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { getAuth } from "firebase/auth";
import { buildVoiceBars, placeholderVoiceBars, voiceClockLabel } from "@/lib/whatsapp/voiceWave";

const PLACEHOLDER_BODY = new Set(["[תמונה]", "[סטיקר]", "[הודעה קולית]", "[וידאו]", "[מסמך]"]);

export function isMediaPlaceholder(text) {
  return PLACEHOLDER_BODY.has(String(text || "").trim());
}

function inferKind(mimeType, messageType, blobType) {
  const type = String(messageType || "").toLowerCase();
  const blob = String(blobType || "").toLowerCase();
  const mime = String(mimeType || "").toLowerCase();
  const combined = `${blob} ${mime}`;

  if (type === "sticker") return "sticker";
  if (type === "image") return "image";
  if (type === "video") return "video";
  if (type === "audio" || type === "ptt" || type === "voice") return "audio";
  if (type === "document") return "document";

  if (combined.includes("image/webp") || combined.includes("webp")) return "sticker";
  if (blob.startsWith("image/") || mime.startsWith("image/")) return "image";
  if (blob.startsWith("video/") || mime.startsWith("video/")) return "video";
  if (
    blob.startsWith("audio/") ||
    mime.startsWith("audio/") ||
    combined.includes("ogg") ||
    combined.includes("opus") ||
    combined.includes("amr")
  ) {
    return "audio";
  }
  return "file";
}

function nativeAudioOk(mime) {
  if (typeof document === "undefined") return false;
  const audio = document.createElement("audio");
  const probes = [];
  if (mime && mime !== "application/octet-stream") probes.push(mime);
  probes.push("audio/ogg; codecs=opus", "audio/ogg");
  return probes.some((probe) => Boolean(audio.canPlayType(probe)));
}

function concatChannels(first, second) {
  if (!first?.channelData?.[0]?.length) return second;
  if (!second?.channelData?.[0]?.length) return first;
  return {
    sampleRate: first.sampleRate || second.sampleRate,
    channelData: first.channelData.map((channel, index) => {
      const extra = second.channelData[index] || new Float32Array(0);
      const merged = new Float32Array(channel.length + extra.length);
      merged.set(channel, 0);
      merged.set(extra, channel.length);
      return merged;
    }),
  };
}

async function decodeOpusBlob(blob) {
  const { OggOpusDecoder } = await import("ogg-opus-decoder");
  const decoder = new OggOpusDecoder();
  try {
    await decoder.ready;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const decoded = await decoder.decode(bytes);
    const flushed = await decoder.flush();
    const { channelData, sampleRate } = concatChannels(decoded, flushed) || {};
    if (!channelData?.[0]?.length || !sampleRate) throw new Error("decode failed");
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const buffer = ctx.createBuffer(channelData.length, channelData[0].length, sampleRate);
    channelData.forEach((channel, index) => buffer.copyToChannel(channel, index));
    return { ctx, buffer };
  } finally {
    decoder.free();
  }
}

const PLACEHOLDER_BARS = placeholderVoiceBars();

function finiteSeconds(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 translate-x-[1px]" aria-hidden="true">
      <path fill="currentColor" d="M8.2 5.4v13.2L19 12z" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <path fill="currentColor" d="M6 4h4v16H6zM14 4h4v16h-4z" />
    </svg>
  );
}

async function readVoiceSamples(blob) {
  const bytes = await blob.arrayBuffer();
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (AudioCtx) {
    const ctx = new AudioCtx();
    try {
      const audio = await ctx.decodeAudioData(bytes.slice(0));
      return {
        samples: new Float32Array(audio.getChannelData(0)),
        duration: audio.duration,
      };
    } catch {
      /* The playback decoder below can still draw the wave. */
    } finally {
      ctx.close().catch(() => {});
    }
  }
  const decoded = await decodeOpusBlob(blob);
  try {
    return {
      samples: new Float32Array(decoded.buffer.getChannelData(0)),
      duration: decoded.buffer.duration,
    };
  } finally {
    decoded.ctx.close?.().catch?.(() => {});
  }
}

function VoiceNoteFace({
  onGreen = false,
  bars = PLACEHOLDER_BARS,
  duration = 0,
  current = 0,
  playing = false,
  busy = false,
  failed = false,
  downloadUrl = "",
  onClick,
  audio = null,
}) {
  if (failed) {
    return (
      <a href={downloadUrl} download="voice.ogg" className="mb-2 inline-flex items-center gap-2 rounded-lg bg-white/70 px-3 py-2 text-sm underline">
        🔊 הורד הודעה קולית
      </a>
    );
  }

  const progress = duration > 0 ? Math.min(1, Math.max(0, current / duration)) : 0;
  const dotShift = progress < 0.02 ? "0" : progress > 0.98 ? "-100%" : "-50%";

  return (
    <div className="mb-1 flex items-center gap-2.5" dir="ltr">
      {audio}
      <button
        type="button"
        aria-label={playing ? "השהה הודעה קולית" : "נגן הודעה קולית"}
        disabled={busy || !onClick}
        onClick={onClick}
        className={`grid h-10 w-10 shrink-0 place-items-center rounded-full disabled:opacity-60 ${
          onGreen ? "bg-white text-[var(--v2-accent,#1b3a78)] shadow-sm" : "bg-[var(--v2-accent,#1b3a78)] text-white"
        }`}
      >
        {busy ? (
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
        ) : playing ? (
          <PauseIcon />
        ) : (
          <PlayIcon />
        )}
      </button>
      <div className="w-[148px] max-w-[46vw]">
        <div className="relative flex h-8 items-center gap-[2px]" aria-hidden="true">
          {bars.map((height, index) => {
            const played = progress > 0 && (index + 1) / bars.length <= progress + 1e-6;
            return (
              <span
                key={index}
                className={`w-[3px] shrink-0 rounded-full ${
                  played ? "bg-[var(--v2-accent,#1b3a78)]" : onGreen ? "bg-[rgba(27,58,120,0.35)]" : "bg-[#9aa7a3]"
                }`}
                style={{ height: `${Math.max(4, Math.round(Number(height) * 26))}px` }}
              />
            );
          })}
          <span
            className="absolute top-1/2 h-2.5 w-2.5 rounded-full border border-white bg-[var(--v2-accent,#1b3a78)]"
            style={{ left: `${progress * 100}%`, transform: `translate(${dotShift}, -50%)` }}
          />
        </div>
        <div className="mt-1 text-[11px] tabular-nums leading-none text-[var(--v2-muted,#5f7384)]">
          {voiceClockLabel(duration)}
        </div>
      </div>
    </div>
  );
}

export function VoiceNote({ url, blob, mimeType, onGreen = false }) {
  const audioRef = useRef(null);
  const sourceRef = useRef(null);
  const decodedRef = useRef(null);
  const progressTimerRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [bars, setBars] = useState(PLACEHOLDER_BARS);
  const [metaDuration, setMetaDuration] = useState(0);
  const [decodedDuration, setDecodedDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const useNative = nativeAudioOk(mimeType);
  const duration = metaDuration || decodedDuration;

  const stopProgress = () => {
    window.clearInterval(progressTimerRef.current);
    progressTimerRef.current = 0;
  };

  useEffect(() => {
    return () => {
      stopProgress();
      try {
        sourceRef.current?.stop();
      } catch {
        /* already stopped */
      }
      decodedRef.current?.ctx?.close?.();
    };
  }, []);

  useEffect(() => {
    if (!blob) return undefined;
    let cancelled = false;
    readVoiceSamples(blob)
      .then((result) => {
        if (cancelled || !result?.samples?.length) return;
        setBars(buildVoiceBars(result.samples));
        const next = finiteSeconds(result.duration);
        if (next) setDecodedDuration(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [blob]);

  const playDecoded = async () => {
    if (playing && decodedRef.current) {
      try {
        sourceRef.current?.stop();
      } catch {
        /* already stopped */
      }
      stopProgress();
      setPlaying(false);
      setCurrent(0);
      return;
    }
    if (!blob) throw new Error("missing audio");
    setBusy(true);
    try {
      const decoded = decodedRef.current || (await decodeOpusBlob(blob));
      decodedRef.current = decoded;
      const source = decoded.ctx.createBufferSource();
      source.buffer = decoded.buffer;
      source.connect(decoded.ctx.destination);
      if (decoded.ctx.state === "suspended") await decoded.ctx.resume();
      const total = finiteSeconds(decoded.buffer.duration);
      if (total) setDecodedDuration(total);
      source.onended = () => {
        stopProgress();
        setPlaying(false);
        setCurrent(0);
      };
      source.start(0);
      sourceRef.current = source;
      setPlaying(true);
      setCurrent(0);
      const startedAt = decoded.ctx.currentTime;
      stopProgress();
      progressTimerRef.current = window.setInterval(() => {
        const elapsed = decoded.ctx.currentTime - startedAt;
        if (total && elapsed >= total) {
          stopProgress();
          setCurrent(0);
          return;
        }
        setCurrent(elapsed);
      }, 100);
    } finally {
      setBusy(false);
    }
  };

  const toggleNative = async () => {
    const node = audioRef.current;
    if (!node) return;
    if (playing) {
      node.pause();
      setPlaying(false);
      return;
    }
    try {
      await node.play();
      setPlaying(true);
    } catch {
      try {
        await playDecoded();
      } catch {
        setFailed(true);
      }
    }
  };

  return (
    <VoiceNoteFace
      onGreen={onGreen}
      bars={bars}
      duration={duration}
      current={current}
      playing={playing}
      busy={busy}
      failed={failed}
      downloadUrl={url}
      onClick={useNative ? toggleNative : () => playDecoded().catch(() => setFailed(true))}
      audio={useNative ? (
        <audio
          ref={audioRef}
          src={url}
          preload="metadata"
          className="hidden"
          onLoadedMetadata={(event) => {
            const next = finiteSeconds(event.currentTarget.duration);
            if (next) setMetaDuration(next);
          }}
          onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime || 0)}
          onEnded={() => {
            setPlaying(false);
            setCurrent(0);
          }}
        />
      ) : null}
    />
  );
}

/**
 * The media proxy requires a Bearer token, which a plain <img src> can't send.
 * This fetches the file with auth into a blob URL and renders it by mime type / WhatsApp message type.
 */
export default function MediaAttachment({
  messageId,
  mimeType = "",
  filename = "",
  messageType = "",
  greenBubble = false,
}) {
  const [url, setUrl] = useState(null);
  const [blob, setBlob] = useState(null);
  const [kind, setKind] = useState("file");
  const [failed, setFailed] = useState(false);
  const [lightbox, setLightbox] = useState(false);

  useEffect(() => {
    if (!messageId) return undefined;
    let cancelled = false;
    let objectUrl = null;
    (async () => {
      try {
        const token = await getAuth().currentUser?.getIdToken();
        if (!token) throw new Error("no auth");
        const response = await fetch(`/api/whatsapp/media/${encodeURIComponent(messageId)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) throw new Error("fetch failed");
        const raw = await response.blob();
        if (cancelled) return;
        const resolvedKind = inferKind(mimeType, messageType, raw.type);
        const fallbackMime =
          resolvedKind === "sticker" ? "image/webp"
          : resolvedKind === "image" ? "image/jpeg"
          : resolvedKind === "audio" ? (raw.type && raw.type !== "application/octet-stream" ? raw.type : "audio/ogg")
          : resolvedKind === "video" ? "video/mp4"
          : raw.type;
        const typed = !raw.type || raw.type === "application/octet-stream"
          ? new Blob([raw], { type: fallbackMime })
          : raw;
        objectUrl = URL.createObjectURL(typed);
        setBlob(typed);
        setKind(resolvedKind);
        setUrl(objectUrl);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [messageId, mimeType, messageType]);

  useEffect(() => {
    if (!lightbox) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setLightbox(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightbox]);

  if (!messageId) return null;
  if (failed) {
    return <div className="mb-2 rounded-lg bg-stone-100 px-3 py-2 text-xs text-stone-500">לא ניתן לטעון את הקובץ</div>;
  }
  if (!url) {
    if (inferKind(mimeType, messageType, "") === "audio") {
      return <VoiceNoteFace onGreen={greenBubble} bars={PLACEHOLDER_BARS} busy />;
    }
    return <div className="mb-2 h-24 w-40 animate-pulse rounded-lg bg-stone-200" />;
  }
  if (kind === "image" || kind === "sticker") {
    return (
      <>
        <button type="button" className="mb-2 block max-w-full" onClick={() => setLightbox(true)}>
          <img
            src={url}
            alt={filename || (kind === "sticker" ? "סטיקר" : "תמונה")}
            className={
              kind === "sticker"
                ? "max-h-36 max-w-[9rem] object-contain"
                : "max-h-64 max-w-full rounded-lg object-contain"
            }
          />
        </button>
        {lightbox && typeof document !== "undefined" && createPortal(
          <div
            className="fixed inset-0 z-[110] grid place-items-center bg-black/80 p-4 pt-[max(16px,env(safe-area-inset-top,0px))] pb-[max(16px,env(safe-area-inset-bottom,0px))]"
            role="dialog"
            aria-modal="true"
            aria-label="תצוגת תמונה"
            onClick={() => setLightbox(false)}
          >
            <button
              type="button"
              aria-label="סגירה"
              className="fixed left-4 top-[max(16px,env(safe-area-inset-top,0px))] grid h-10 w-10 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80"
              onClick={() => setLightbox(false)}
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={url}
              alt={filename || "תמונה"}
              className="max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-5rem)] max-w-[calc(100vw-2rem)] rounded-lg object-contain"
              onClick={(event) => event.stopPropagation()}
            />
          </div>,
          document.body
        )}
      </>
    );
  }
  if (kind === "video") {
    return <video src={url} controls className="mb-2 max-h-64 w-full rounded-lg" />;
  }
  if (kind === "audio") {
    return <VoiceNote url={url} blob={blob} mimeType={blob?.type || mimeType} onGreen={greenBubble} />;
  }
  return (
    <a
      href={url}
      download={filename || "file"}
      className="mb-2 flex items-center gap-2 rounded-lg bg-[var(--v2-bg)] px-3 py-2 text-sm text-[var(--v2-accent)] underline"
    >
      📄 {filename || "פתח קובץ"}
    </a>
  );
}
