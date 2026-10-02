import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

export const BUNDLED_EMOJI_BASELINE_COUNT = 2366;
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function normalizeBundleUrl(value) {
  const url = new URL(value, "https://linux.do");
  if (url.protocol !== "https:" || url.username || url.password || url.port || !["linux.do", "linuxdo-uploads.s3.ldstatic.com"].includes(url.hostname)) throw new Error(`Unsupported emoji URL: ${value}`);
  url.hash = "";
  return url.href;
}

export function normalizeBundleCatalog(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Expected grouped emoji catalog");
  const names = new Map();
  for (const [group, entries] of Object.entries(raw)) {
    if (!Array.isArray(entries)) throw new Error(`Invalid emoji group: ${group}`);
    for (const entry of entries) {
      if (!entry || typeof entry.name !== "string" || !entry.name.trim() || typeof entry.url !== "string") throw new Error("Invalid catalog entry");
      const normalized = { name: entry.name, group, url: normalizeBundleUrl(entry.url) };
      const previous = names.get(normalized.name);
      if (previous && (previous.url !== normalized.url || previous.group !== group)) throw new Error(`Conflicting duplicate emoji: ${entry.name}`);
      names.set(normalized.name, normalized);
    }
  }
  return [...names.values()].sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
}

const crcTable = Array.from({ length: 256 }, (_, input) => {
  let value = input;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function validatePng(bytes) {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error("Not a PNG image");
  let offset = 8;
  let dimensions;
  let imageData = false;
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) throw new Error("Truncated PNG chunk");
    const length = bytes.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > bytes.length) throw new Error("Truncated PNG payload");
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) throw new Error(`PNG ${type} checksum mismatch`);
    if (offset === 8) {
      if (type !== "IHDR" || length !== 13) throw new Error("PNG is missing IHDR");
      dimensions = { width: bytes.readUInt32BE(offset + 8), height: bytes.readUInt32BE(offset + 12) };
      if (!dimensions.width || !dimensions.height) throw new Error("Invalid PNG dimensions");
    }
    if (type === "IDAT" && length > 0) imageData = true;
    if (type === "IEND") {
      if (length !== 0 || end !== bytes.length || !imageData) throw new Error("Invalid PNG ending");
      return dimensions;
    }
    offset = end;
  }
  throw new Error("PNG is missing IEND");
}

/** Decode 8-bit, noninterlaced PNG samples to compare lossless CDN variants. */
export function pngRgbaSha256(bytes) {
  const { width, height } = validatePng(bytes);
  const chunks = new Map();
  for (let offset = 8; offset < bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const type = bytes.toString("ascii", offset + 4, offset + 8);
    const body = bytes.subarray(offset + 8, offset + 8 + size);
    chunks.set(type, [...(chunks.get(type) ?? []), body]);
    offset += size + 12;
  }
  const header = chunks.get("IHDR")[0];
  const color = header[9];
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  if (header[8] !== 8 || header[12] !== 0 || !channels || width * height > 4_000_000) throw new Error("Pixel proof requires a bounded, noninterlaced 8-bit PNG");
  const stride = width * channels;
  const expectedBytes = height * (stride + 1);
  const scanlines = inflateSync(Buffer.concat(chunks.get("IDAT")), { maxOutputLength: expectedBytes });
  if (scanlines.length !== expectedBytes) throw new Error("Invalid decompressed PNG length");
  const rgba = Buffer.alloc(width * height * 4);
  const palette = chunks.get("PLTE")?.[0];
  const alpha = chunks.get("tRNS")?.[0];
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = scanlines[y * (stride + 1)];
    if (filter > 4) throw new Error("Invalid PNG filter");
    const row = Buffer.from(scanlines.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let index = 0; index < stride; index += 1) {
      const left = index >= channels ? row[index - channels] : 0;
      const up = previous[index];
      const diagonal = index >= channels ? previous[index - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = Math.floor((left + up) / 2);
      else if (filter === 4) {
        const base = left + up - diagonal;
        const a = Math.abs(base - left), b = Math.abs(base - up), c = Math.abs(base - diagonal);
        predictor = a <= b && a <= c ? left : b <= c ? up : diagonal;
      }
      row[index] = (row[index] + predictor) & 255;
    }
    for (let x = 0; x < width; x += 1) {
      const source = x * channels;
      const destination = (y * width + x) * 4;
      if (color === 3) {
        const entry = row[source];
        if (!palette || entry * 3 + 3 > palette.length) throw new Error("Invalid PNG palette index");
        palette.copy(rgba, destination, entry * 3, entry * 3 + 3);
        rgba[destination + 3] = alpha?.[entry] ?? 255;
      } else if (color === 0 || color === 4) {
        rgba.fill(row[source], destination, destination + 3);
        rgba[destination + 3] = color === 4 ? row[source + 1] : alpha?.length === 2 && alpha.readUInt16BE(0) === row[source] ? 0 : 255;
      } else {
        row.copy(rgba, destination, source, source + 3);
        rgba[destination + 3] = color === 6 ? row[source + 3] : alpha?.length === 6 && [0, 1, 2].every((channel) => alpha.readUInt16BE(channel * 2) === row[source + channel]) ? 0 : 255;
      }
    }
    previous = row;
  }
  return sha256(rgba);
}

export function validateBundledEmoji(root, options = {}) {
  const expectedCount = options.expectedCount ?? BUNDLED_EMOJI_BASELINE_COUNT;
  const manifest = JSON.parse(readFileSync(resolve(root, "src/data/bundledEmoji.json"), "utf8"));
  const baseline = JSON.parse(readFileSync(resolve(root, "public/emoji/catalog-baseline.json"), "utf8"));
  const wanted = normalizeBundleCatalog(baseline);
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.entries)) throw new Error("Invalid bundled emoji manifest");
  if (wanted.length !== expectedCount || manifest.entries.length !== expectedCount) throw new Error(`Expected ${expectedCount} bundled emoji entries; found ${manifest.entries.length}/${wanted.length}`);
  if (!/^[a-f0-9]{40}$/.test(manifest.provenance?.siteCommit ?? "") || !/^[a-f0-9]{64}$/.test(manifest.provenance?.gemSha256 ?? "") || !Array.isArray(manifest.provenance?.siteSamples) || new Set(manifest.provenance.siteSamples.map((sample) => sample.url)).size < 3) throw new Error("Missing verified site/upstream provenance");
  if (manifest.catalogSha256 !== sha256(Buffer.from(JSON.stringify(wanted)))) throw new Error("Bundled catalog fingerprint mismatch");
  const entries = new Map();
  const files = new Map();
  for (const entry of manifest.entries) {
    if (entries.has(entry.name)) throw new Error(`Duplicate bundled name: ${entry.name}`);
    if (typeof entry.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(entry.sha256) || entry.assetPath !== `emoji/files/${entry.sha256}.png`) throw new Error(`Invalid bundled asset path: ${entry.name}`);
    if (!Number.isSafeInteger(entry.byteLength) || entry.byteLength <= 0 || entry.url !== normalizeBundleUrl(entry.url)) throw new Error(`Invalid bundled metadata: ${entry.name}`);
    entries.set(entry.name, entry);
    if (files.has(entry.assetPath)) {
      if (files.get(entry.assetPath) !== entry.byteLength) throw new Error(`Conflicting file size: ${entry.assetPath}`);
      continue;
    }
    const bytes = readFileSync(resolve(root, "public", entry.assetPath));
    if (bytes.length !== entry.byteLength || sha256(bytes) !== entry.sha256) throw new Error(`Bundled image digest/size mismatch: ${entry.name}`);
    validatePng(bytes);
    files.set(entry.assetPath, bytes.length);
  }
  for (const entry of wanted) {
    const included = entries.get(entry.name);
    if (!included || included.url !== entry.url || included.group !== entry.group) throw new Error(`Missing exact baseline resource: ${entry.name}`);
  }
  for (const sample of manifest.provenance.siteSamples) {
    const found = manifest.entries.find((entry) => entry.url === sample.url);
    if (!found) throw new Error(`Site sample mismatch: ${sample.url}`);
    if (found.sha256 === sample.sha256 && found.byteLength === sample.byteLength) continue;
    if (!/^emoji\/provenance\/[a-f0-9]{64}\.png$/.test(sample.verificationAssetPath ?? "") || Number(/\borig_size=(\d+)\b/.exec(sample.cfPolished ?? "")?.[1]) !== found.byteLength) throw new Error(`Site sample mismatch: ${sample.url}`);
    const proof = readFileSync(resolve(root, "public", sample.verificationAssetPath));
    const original = readFileSync(resolve(root, "public", found.assetPath));
    if (sha256(proof) !== sample.sha256 || proof.length !== sample.byteLength || pngRgbaSha256(proof) !== sample.rgbaSha256 || pngRgbaSha256(original) !== sample.rgbaSha256) throw new Error(`Site PNG pixel proof mismatch: ${sample.url}`);
  }
  for (const file of readdirSync(resolve(root, "public/emoji/files"))) {
    if (!files.has(`emoji/files/${file}`)) throw new Error(`Unindexed bundled file: ${file}`);
  }
  return { entries: manifest.entries.length, files: files.size, bytes: [...files.values()].reduce((sum, count) => sum + count, 0) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(validateBundledEmoji(resolve(process.argv[2] ?? "."))));
}
