/**
 * Sentence and short-segment helpers for isolated AURA voice optimization.
 * Official WAV format remains 24 kHz mono 16-bit PCM.
 */

export function splitSpokenSegments(text: string, maxChars = 90): string[] {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const sentences = cleaned.split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean);
  const segments: string[] = [];
  for (const sentence of sentences.length ? sentences : [cleaned]) {
    if (sentence.length <= maxChars) {
      segments.push(sentence);
      continue;
    }
    const words = sentence.split(" ");
    let current = "";
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (next.length > maxChars && current) {
        segments.push(current);
        current = word;
      } else {
        current = next;
      }
    }
    if (current) segments.push(current);
  }
  return segments;
}

function findChunk(audio: Buffer, id: string): { offset: number; size: number } | null {
  let offset = 12;
  while (offset + 8 <= audio.length) {
    const chunkId = audio.toString("ascii", offset, offset + 4);
    const size = audio.readUInt32LE(offset + 4);
    if (chunkId === id) return { offset, size };
    offset += 8 + size + (size % 2);
  }
  return null;
}

function pcmFromWav(part: Buffer): Buffer {
  const data = findChunk(part, "data");
  if (!data) throw new Error("voicebox_wav_invalid");
  return part.subarray(data.offset + 8, data.offset + 8 + data.size);
}

function wavFromPcm(template: Buffer, pcm: Buffer): Buffer {
  const header = Buffer.from(template.subarray(0, 44));
  header.writeUInt32LE(36 + pcm.length, 4);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export function remainderOfficialWav(full: Buffer, first: Buffer): Buffer | null {
  const fullPcm = pcmFromWav(full);
  const firstPcm = pcmFromWav(first);
  if (fullPcm.length <= firstPcm.length) return null;
  return wavFromPcm(full, fullPcm.subarray(firstPcm.length));
}

export function concatOfficialWavs(parts: Buffer[]): Buffer {
  if (!parts.length) throw new Error("voice_audio_required");
  if (parts.length === 1) return parts[0];
  const pcm = Buffer.concat(parts.map(pcmFromWav));
  return wavFromPcm(parts[0], pcm);
}
