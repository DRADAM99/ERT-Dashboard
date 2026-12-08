import { formatVoiceDuration } from "./oggOpus.js";

export const VOICE_BAR_COUNT = 30;

/** Bar heights from 0.16 to 1, one per slice of the recording. */
export function buildVoiceBars(samples, barCount = VOICE_BAR_COUNT) {
  const count = Math.max(1, Math.floor(barCount) || 1);
  const data = samples instanceof Float32Array ? samples : Float32Array.from(samples || []);
  if (!data.length) return placeholderVoiceBars(count);

  const raw = new Array(count);
  let peak = 0;
  const size = data.length / count;
  for (let i = 0; i < count; i += 1) {
    const start = Math.floor(i * size);
    const end = Math.min(data.length, Math.max(start + 1, Math.floor((i + 1) * size)));
    let sum = 0;
    for (let j = start; j < end; j += 1) sum += data[j] * data[j];
    const rms = Math.sqrt(sum / Math.max(1, end - start));
    raw[i] = rms;
    if (rms > peak) peak = rms;
  }

  const scale = peak || 1;
  return raw.map((value) => Math.min(1, 0.16 + 0.84 * (value / scale)));
}

export function placeholderVoiceBars(barCount = VOICE_BAR_COUNT) {
  const count = Math.max(1, Math.floor(barCount) || 1);
  return Array.from({ length: count }, (_, index) => {
    const wave = 0.22 + Math.abs(Math.sin(index * 0.62)) * 0.55;
    return Math.round(wave * 1000) / 1000;
  });
}

/** The length of the voice note, shown under the wave. */
export function voiceClockLabel(durationSeconds) {
  return formatVoiceDuration(Math.max(0, Number(durationSeconds) || 0) * 1000);
}
