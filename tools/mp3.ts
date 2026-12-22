/**
 * How long an MP3 is, read from its frame headers. No decoder, no dependencies.
 *
 * Why measure rather than ask the API: the plain text-to-speech endpoint
 * returns only audio bytes, and the `/with-timestamps` variant returns JSON
 * with base64 audio plus per-character timings, which is more than we need.
 * An MP3 states its own length: either a Xing/Info (or VBRI) header in the
 * first frame gives the frame count outright, or we walk the frames and add
 * up their samples. Both are exact to the frame (~26 ms), which is plenty for
 * pacing a line of dialogue.
 */

const BITRATES: Record<string, number[]> = {
  // [version-layer] -> kbps by index (0 = free, 15 = bad)
  'V1L1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  'V1L2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  'V1L3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  'V2L1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  'V2L2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  'V2L3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const SAMPLE_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000], // MPEG-1
  2: [22050, 24000, 16000], // MPEG-2
  0: [11025, 12000, 8000],  // MPEG-2.5
};

interface Frame { length: number; samples: number; sampleRate: number; version: number; mono: boolean }

/** Parse the 4-byte frame header at `i`, or null if it isn't one. */
export function readFrame(b: Uint8Array, i: number): Frame | null {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const version = (b[i + 1] >> 3) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
  const layerBits = (b[i + 1] >> 1) & 3; // 3 = Layer I, 2 = II, 1 = III
  if (version === 1 || layerBits === 0) return null;
  const layer = 4 - layerBits;
  const brIndex = b[i + 2] >> 4;
  const srIndex = (b[i + 2] >> 2) & 3;
  if (brIndex === 0 || brIndex === 15 || srIndex === 3) return null;
  const padding = (b[i + 2] >> 1) & 1;
  const mono = (b[i + 3] >> 6) === 3;
  const v = version === 3 ? 'V1' : 'V2';
  const bitrate = BITRATES[`${v}L${layer}`][brIndex] * 1000;
  const sampleRate = SAMPLE_RATES[version][srIndex];
  let samples: number;
  let length: number;
  if (layer === 1) {
    samples = 384;
    length = (Math.floor((12 * bitrate) / sampleRate) + padding) * 4;
  } else {
    samples = layer === 3 && version !== 3 ? 576 : 1152;
    length = Math.floor(((samples / 8) * bitrate) / sampleRate) + padding;
  }
  return length > 4 ? { length, samples, sampleRate, version, mono } : null;
}

/** Skip an ID3v2 tag at the start, if there is one. */
function afterId3(b: Uint8Array): number {
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return 0; // "ID3"
  const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
  const footer = (b[5] & 0x10) ? 10 : 0;
  return 10 + size + footer;
}

const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
const u32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

/** Duration in seconds, or 0 if no MPEG audio frames were found. */
export function mp3Duration(bytes: Uint8Array): number {
  let i = afterId3(bytes);
  // Find the first real frame: a sync word whose successor is also a frame.
  let first: Frame | null = null;
  for (; i < bytes.length - 4; i++) {
    const f = readFrame(bytes, i);
    if (f && (i + f.length >= bytes.length || readFrame(bytes, i + f.length))) { first = f; break; }
  }
  if (!first) return 0;

  // A Xing/Info header (VBR or LAME CBR) carries the frame count.
  const side = first.version === 3 ? (first.mono ? 17 : 32) : (first.mono ? 9 : 17);
  const x = i + 4 + side;
  const tag = ascii(bytes, x, 4);
  if ((tag === 'Xing' || tag === 'Info') && bytes[x + 7] & 1) {
    return (u32(bytes, x + 8) * first.samples) / first.sampleRate;
  }
  // Fraunhofer's VBRI header sits at a fixed offset.
  if (ascii(bytes, i + 36, 4) === 'VBRI') {
    return (u32(bytes, i + 36 + 14) * first.samples) / first.sampleRate;
  }

  // Otherwise walk the frames.
  let samples = 0;
  let rate = first.sampleRate;
  while (i < bytes.length - 4) {
    const f = readFrame(bytes, i);
    if (!f) break; // trailing tag (ID3v1, APE) or junk
    samples += f.samples;
    rate = f.sampleRate;
    i += f.length;
  }
  return samples / rate;
}

/**
 * A silent but valid CBR MP3 (MPEG-1 Layer III, 128 kbps, 44.1 kHz) of about
 * `seconds`. For tests of the pipeline only: no encoder needed, just headers.
 */
export function fakeMp3(seconds: number): Uint8Array {
  const frameLen = 417; // 144 * 128000 / 44100, no padding
  const frames = Math.max(1, Math.round((seconds * 44100) / 1152));
  const out = new Uint8Array(frames * frameLen);
  for (let f = 0; f < frames; f++) out.set([0xff, 0xfb, 0x90, 0x00], f * frameLen);
  return out;
}
