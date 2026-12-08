export const WHATSAPP_COMPOSER_MAX_HEIGHT = 160;

export function composerTextForSend(value) {
  return String(value || "").trim();
}

export function shouldSendComposerMessage(event) {
  return event?.key === "Enter" && !event.shiftKey && !event.isComposing && !event.nativeEvent?.isComposing;
}

export function resizeWhatsAppComposer(textarea, maxHeight = WHATSAPP_COMPOSER_MAX_HEIGHT) {
  if (!textarea) return;
  textarea.style.height = "auto";
  textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`;
  textarea.style.overflowY = textarea.scrollHeight > maxHeight ? "auto" : "hidden";
}

/**
 * The composer has one שלח. While a voice note records, it sits on the
 * recording bar; otherwise it is the text send button.
 */
export function voiceComposerControls({ recording = false } = {}) {
  const showVoiceSend = Boolean(recording);
  return { showVoiceSend, showTextSend: !showVoiceSend };
}

/** Drop the local "going out" voice bubble once the saved message is in the thread. */
export function outgoingVoiceArrived(messages, pending) {
  if (!pending) return false;
  const known = new Set(pending.knownIds || []);
  return (messages || []).some((message) => {
    if (!message) return false;
    if (pending.serverId && (message.id === pending.serverId || message.providerMessageId === pending.serverId)) return true;
    if (known.has(message.id)) return false;
    if (message.direction !== "outbound") return false;
    const type = String(message.type || "").toLowerCase();
    return type === "audio" || type === "ptt" || type === "voice";
  });
}
