/**
 * The inbox talks to WhatsApp only through an InboxProvider. The UI and the
 * conversations / messages / conversationUserStates model never see Meta or
 * Twilio specifics: inbound arrives as InboundEvents, outbound returns a
 * providerMessageId, and media is addressed by an opaque mediaRef stored on
 * the message (fetched back through the same provider).
 *
 * @typedef {Object} InboxTemplate
 * @property {string} id           Stable key the composer sends back (Meta "name:language", Twilio Content SID).
 * @property {string} name
 * @property {string} language
 * @property {string} category
 * @property {string} bodyText     Body with {{1}}… placeholders, for preview.
 * @property {string} headerText
 * @property {number} paramCount   Body variables the composer must fill.
 *
 * @typedef {Object} InboundMessageEvent
 * @property {"message"} kind
 * @property {string} providerMessageId
 * @property {string} from          Sender phone in any format; normalized to 972… on ingest.
 * @property {Date} timestamp
 * @property {string} type          One of MESSAGE_TYPES.
 * @property {string} body          Display text or a media placeholder.
 * @property {{ref: string, mimeType: string|null, filename: string|null}|null} media
 * @property {{latitude: number, longitude: number, name: string|null, address: string|null, url: string|null}|null} [location]
 * @property {string|null} contactName
 * @property {Object} [raw]
 *
 * @typedef {Object} InboundStatusEvent
 * @property {"status"} kind
 * @property {string} providerMessageId
 * @property {string} status        pending | sent | delivered | read | failed
 * @property {Date|null} timestamp
 * @property {{code: (number|string|null), title: (string|null), details: (string|null)}[]} errors
 *
 * @typedef {Object} InboxProvider
 * @property {string} id
 * @property {string} label
 * @property {() => void} ensureConfigured                       Throws (status 503) when credentials are missing.
 * @property {(a: {to: string, text: string}) => Promise<{providerMessageId: string|null}>} sendText
 * @property {(a: {to: string, file: File, mimeType: string, mediaType: string, caption: string, voice: boolean}) =>
 *   Promise<{providerMessageId: string|null, mediaRef: string|null, filename: string|null}>} sendMedia
 * @property {() => Promise<{source: string, templates: InboxTemplate[]}>} listTemplates
 * @property {(a: {to: string, template: InboxTemplate, params: string[]}) => Promise<{providerMessageId: string|null}>} sendTemplate
 * @property {(a: {mediaRef: string}) => Promise<{body: ArrayBuffer, contentType: string}>} fetchMedia
 * @property {(a: {providerMessageId: string}) => Promise<void>} [markRead]
 */

export const MEDIA_PLACEHOLDERS = Object.freeze({
  image: "[תמונה]",
  video: "[וידאו]",
  audio: "[הודעה קולית]",
  document: "[מסמך]",
  sticker: "[סטיקר]",
});

export function providerNotImplemented(providerId, operation) {
  const error = new Error(`${operation} is not implemented for the ${providerId} inbox provider yet`);
  error.status = 501;
  error.code = "provider_not_implemented";
  return error;
}
