const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let row = i << 24;
    for (let bit = 0; bit < 8; bit += 1) {
      if (row & 0x80000000) row = ((row << 1) ^ 0x04c11db7) >>> 0;
      else row = (row << 1) >>> 0;
    }
    table[i] = row >>> 0;
  }
  return table;
})();

export function oggCrc32(bytes) {
  let crc = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) & 0xff) ^ bytes[i]]) >>> 0;
  }
  return crc >>> 0;
}

function concat(parts) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function writePage({ serial, sequence, granule, flags, packets }) {
  const lacing = [];
  const bodyParts = [];
  for (const packet of packets) {
    const bytes = packet instanceof Uint8Array ? packet : new Uint8Array(packet);
    let offset = 0;
    do {
      const size = Math.min(255, bytes.length - offset);
      lacing.push(size);
      if (size) bodyParts.push(bytes.subarray(offset, offset + size));
      offset += size;
    } while (offset < bytes.length);
    if (bytes.length % 255 === 0) lacing.push(0);
  }

  const header = new Uint8Array(27 + lacing.length);
  header.set([0x4f, 0x67, 0x67, 0x53, 0], 0);
  header[5] = flags;
  const view = new DataView(header.buffer);
  view.setUint32(6, granule & 0xffffffff, true);
  view.setUint32(10, Math.floor(granule / 0x100000000) & 0xffffffff, true);
  view.setUint32(14, serial >>> 0, true);
  view.setUint32(18, sequence >>> 0, true);
  view.setUint8(26, lacing.length);
  header.set(lacing, 27);

  const page = concat([header, ...bodyParts]);
  const crc = oggCrc32(page);
  page[22] = crc & 0xff;
  page[23] = (crc >>> 8) & 0xff;
  page[24] = (crc >>> 16) & 0xff;
  page[25] = (crc >>> 24) & 0xff;
  return page;
}

function opusHead({ channels = 1, preSkip = 0, sampleRate = 48000 }) {
  const head = new Uint8Array(19);
  head.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, channels], 0);
  const view = new DataView(head.buffer);
  view.setUint16(10, preSkip, true);
  view.setUint32(12, sampleRate, true);
  return head;
}

function opusTags() {
  const vendor = "ert";
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73], 0);
  const view = new DataView(tags.buffer);
  view.setUint32(8, vendor.length, true);
  tags.set(new TextEncoder().encode(vendor), 12);
  return tags;
}

/**
 * Wrap already-encoded Opus packets in an Ogg Opus file.
 * `packets` are raw Opus packet bytes. `frameSamples` is each packet's duration at 48 kHz.
 */
export function buildOggOpusFile({ packets, frameSamples = [], channels = 1, sampleRate = 48000, serial = 1 }) {
  if (!packets?.length) throw new Error("An Ogg Opus file needs at least one audio packet");
  const pages = [
    writePage({
      serial,
      sequence: 0,
      granule: 0,
      flags: 0x02,
      packets: [opusHead({ channels, sampleRate })],
    }),
    writePage({
      serial,
      sequence: 1,
      granule: 0,
      flags: 0x00,
      packets: [opusTags()],
    }),
  ];
  let sequence = 2;
  let granule = 0;
  const batch = [];
  const flush = (last) => {
    if (!batch.length) return;
    pages.push(writePage({
      serial,
      sequence,
      granule,
      flags: last ? 0x04 : 0x00,
      packets: batch.splice(0, batch.length),
    }));
    sequence += 1;
  };
  packets.forEach((packet, index) => {
    const samples = frameSamples[index] || 960;
    granule += samples;
    batch.push(packet);
    if (batch.length >= 20) flush(false);
  });
  flush(true);
  return concat(pages);
}

export function formatVoiceDuration(ms) {
  const total = Math.max(0, Math.floor(Number(ms) / 1000) || 0);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
