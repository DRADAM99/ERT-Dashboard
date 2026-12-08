/* global AudioEncoder, AudioData */
import { buildOggOpusFile } from "../../../lib/whatsapp/oggOpus.js";

export const MAX_VOICE_NOTE_MS = 3 * 60 * 1000;

export function recorderMimeType() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  const candidates = ["audio/ogg;codecs=opus", "audio/ogg", "audio/webm;codecs=opus", "audio/webm"];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

async function transcodeToOggOpus(blob) {
  if (typeof AudioEncoder === "undefined" || typeof AudioContext === "undefined") {
    throw new Error("הדפדפן לא יכול להכין הודעה קולית בפורמט של וואטסאפ");
  }
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const length = Math.max(1, Math.ceil(decoded.duration * 48000));
    const offline = new OfflineAudioContext(1, length, 48000);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start(0);
    const rendered = await offline.startRendering();
    const channel = rendered.getChannelData(0);
    const packets = [];
    const frameSamples = [];
    let encodeError = null;
    const encoder = new AudioEncoder({
      output: (chunk) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        packets.push(data);
        frameSamples.push(Math.max(1, Math.round(((chunk.duration || 20000) / 1e6) * 48000)));
      },
      error: (error) => {
        encodeError = error;
      },
    });
    const config = { codec: "opus", sampleRate: 48000, numberOfChannels: 1, bitrate: 24000 };
    const support = typeof AudioEncoder.isConfigSupported === "function"
      ? await AudioEncoder.isConfigSupported(config)
      : { supported: true };
    if (!support?.supported) {
      throw new Error("הדפדפן לא יכול להכין הודעה קולית בפורמט של וואטסאפ");
    }
    encoder.configure(config);
    const frameSize = 960;
    for (let offset = 0; offset < channel.length; offset += frameSize) {
      const frame = new Float32Array(frameSize);
      frame.set(channel.subarray(offset, Math.min(channel.length, offset + frameSize)));
      const audioData = new AudioData({
        format: "f32-planar",
        sampleRate: 48000,
        numberOfFrames: frameSize,
        numberOfChannels: 1,
        timestamp: Math.round((offset / 48000) * 1e6),
        data: frame,
      });
      encoder.encode(audioData);
      audioData.close();
      if (encodeError) throw encodeError;
    }
    await encoder.flush();
    encoder.close();
    if (encodeError) throw encodeError;
    if (!packets.length) throw new Error("ההקלטה ריקה");
    return buildOggOpusFile({ packets, frameSamples });
  } finally {
    ctx.close().catch(() => {});
  }
}

export async function recordingToVoiceFile(blob) {
  if (!blob?.size) throw new Error("ההקלטה ריקה");
  const type = String(blob.type || "").toLowerCase();
  if (type.startsWith("audio/ogg")) {
    return new File([blob], "voice.ogg", { type: "audio/ogg" });
  }
  const ogg = await transcodeToOggOpus(blob);
  return new File([ogg], "voice.ogg", { type: "audio/ogg" });
}
