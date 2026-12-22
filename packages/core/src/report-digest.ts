/**
 * Synchronous, browser-portable SHA-256 for successful source reports. Only the
 * digest crosses a replacement boundary; canonical field order compares data
 * independently of object construction. Digests supply value identity for catch-up.
 */

/** Canonical JSON retains list order and the ISO representation of source dates. */
function canonical(value: unknown): unknown {
  if (value instanceof Date) return value.toJSON();
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, part]) => [key, canonical(part)]));
  }
  return value;
}

/** SHA-256's initial words and round constants are the fractional roots of primes. */
const initial: number[] = [];
const rounds: number[] = [];
for (let candidate = 2; rounds.length < 64; candidate += 1) {
  let prime = true;
  for (let divisor = 2; divisor * divisor <= candidate; divisor += 1) if (candidate % divisor === 0) { prime = false; break; }
  if (!prime) continue;
  if (initial.length < 8) initial.push((Math.sqrt(candidate) % 1 * 0x100000000) >>> 0);
  rounds.push((Math.cbrt(candidate) % 1 * 0x100000000) >>> 0);
}

/** Rotation is unsigned even though JavaScript's bitwise intermediates are signed. */
const rotate = (value: number, bits: number): number => (value >>> bits) | (value << (32 - bits));

/**
 * Hash validated data without retaining or exporting its serialized value.
 * Callers must validate before traversing an external graph. Kept receipts use
 * validated storage JSON; undefined identifies absence, never a refused value.
 * @internal
 */
export function reportDigest(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(canonical(value)));
  // SHA-256 pads to whole blocks with a marker bit and the 64-bit bit length.
  const padded = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
  padded.set(bytes); padded[bytes.length] = 0x80;
  const buffer = new DataView(padded.buffer);
  buffer.setUint32(padded.length - 8, Math.floor(bytes.length / 0x20000000));
  buffer.setUint32(padded.length - 4, bytes.length * 8);
  const hash = [...initial];
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words = new Uint32Array(64);
    for (let i = 0; i < 64; i += 1) {
      const a = words[i - 15] ?? 0; const b = words[i - 2] ?? 0;
      words[i] = i < 16 ? buffer.getUint32(offset + i * 4) : ((words[i - 16] ?? 0) + (rotate(a, 7) ^ rotate(a, 18) ^ (a >>> 3)) + (words[i - 7] ?? 0) + (rotate(b, 17) ^ rotate(b, 19) ^ (b >>> 10))) >>> 0;
    }
    let [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = hash;
    for (let i = 0; i < 64; i += 1) {
      const t1 = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + (rounds[i] ?? 0) + (words[i] ?? 0)) >>> 0;
      const t2 = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    for (const [i, word] of [a, b, c, d, e, f, g, h].entries()) hash[i] = ((hash[i] ?? 0) + word) >>> 0;
  }
  return hash.map(word => word.toString(16).padStart(8, "0")).join("");
}
