import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync, inflateSync } from "node:zlib";
import { normalizeBundleCatalog, normalizeBundleUrl, pngRgbaSha256, sha256, validateBundledEmoji, validatePng } from "./validate-bundled-emoji.mjs";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
function fixture() {
  const root = mkdtempSync(resolve(tmpdir(), "ld-friends-emoji-bundle-"));
  mkdirSync(resolve(root, "src/data"), { recursive: true });
  mkdirSync(resolve(root, "public/emoji/files"), { recursive: true });
  const digest = sha256(png);
  const entries = ["one", "two", "three"].map((name) => ({ name, group: "test", url: `https://linux.do/images/emoji/twemoji/${name}.png?v=15`, assetPath: `emoji/files/${digest}.png`, sha256: digest, byteLength: png.length }));
  const manifest = { schemaVersion: 1, entries, catalogSha256: sha256(Buffer.from(JSON.stringify(normalizeBundleCatalog({ test: entries })))), provenance: { siteCommit: "a".repeat(40), gemSha256: "b".repeat(64), siteSamples: entries.map(({ url, sha256, byteLength }) => ({ url, sha256, byteLength })) } };
  writeFileSync(resolve(root, "public", entries[0].assetPath), png);
  writeFileSync(resolve(root, "public/emoji/catalog-baseline.json"), JSON.stringify({ test: entries }));
  const writeManifest = () => writeFileSync(resolve(root, "src/data/bundledEmoji.json"), JSON.stringify(manifest));
  writeManifest();
  return { root, manifest, writeManifest, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("normalizes protocol-relative URLs, Unicode and versioned queries without dropping version", () => {
  assert.equal(normalizeBundleUrl("//linuxdo-uploads.s3.ldstatic.com/a.png?q=1"), "https://linuxdo-uploads.s3.ldstatic.com/a.png?q=1");
  assert.equal(normalizeBundleUrl("/images/emoji/twemoji/piñata.png?v=15#preview"), "https://linux.do/images/emoji/twemoji/pi%C3%B1ata.png?v=15");
  assert.notEqual(normalizeBundleUrl("/a.png?v=15"), normalizeBundleUrl("/a.png?v=16"));
  assert.throws(() => normalizeBundleUrl("https://evil.example/a.png"));
});

test("deduplicates exact catalog duplicates but refuses conflicting name mappings", () => {
  const entry = { name: "hugs", url: "/images/emoji/twemoji/hugs.png?v=15" };
  assert.equal(normalizeBundleCatalog({ people: [entry, entry] }).length, 1);
  assert.throws(() => normalizeBundleCatalog({ people: [entry, { ...entry, url: "/new.png" }] }), /Conflicting/);
});

test("validates actual PNG chunks, CRC, dimensions and complete file ending", () => {
  assert.deepEqual(validatePng(png), { width: 1, height: 1 });
  const damaged = Buffer.from(png); damaged[45] ^= 1;
  assert.throws(() => validatePng(damaged), /checksum/);
  assert.throws(() => validatePng(png.subarray(0, png.length - 2)), /Truncated/);
  assert.throws(() => validatePng(Buffer.from("<html>challenge</html>")), /PNG/);
  assert.throws(() => validatePng(Buffer.concat([png, Buffer.from([1])])), /ending/);
  assert.match(pngRgbaSha256(png), /^[a-f0-9]{64}$/);
});

test("pixel proof accepts recompressed PNG bytes but detects changed pixels", () => {
  function repack(changePixel) {
    const chunks = [png.subarray(0, 8)];
    for (let offset = 8; offset < png.length;) {
      const size = png.readUInt32BE(offset), end = offset + size + 12;
      if (png.toString("ascii", offset + 4, offset + 8) !== "IDAT") chunks.push(png.subarray(offset, end));
      else {
        const raw = inflateSync(png.subarray(offset + 8, end - 4));
        if (changePixel) raw[1] ^= 1;
        const compressed = deflateSync(raw, { level: 0 });
        const chunk = Buffer.alloc(compressed.length + 12);
        chunk.writeUInt32BE(compressed.length); chunk.write("IDAT", 4); compressed.copy(chunk, 8);
        let crc = 0xffffffff;
        for (const byte of chunk.subarray(4, chunk.length - 4)) {
          crc ^= byte;
          for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
        }
        chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
        chunks.push(chunk);
      }
      offset = end;
    }
    return Buffer.concat(chunks);
  }
  const optimized = repack(false);
  assert.notEqual(sha256(optimized), sha256(png));
  assert.equal(pngRgbaSha256(optimized), pngRgbaSha256(png));
  assert.notEqual(pngRgbaSha256(repack(true)), pngRgbaSha256(png));
});

test("offline bundle validation permits content-addressed files shared by multiple names", () => {
  const f = fixture();
  try { assert.deepEqual(validateBundledEmoji(f.root, { expectedCount: 3 }), { entries: 3, files: 1, bytes: png.length }); }
  finally { f.cleanup(); }
});

test("offline validation rejects absent coverage and version URI mismatch", () => {
  const f = fixture();
  try {
    assert.throws(() => validateBundledEmoji(f.root), /2366/);
    f.manifest.entries[0].url = f.manifest.entries[0].url.replace("v=15", "v=16"); f.writeManifest();
    assert.throws(() => validateBundledEmoji(f.root, { expectedCount: 3 }), /Missing exact baseline/);
  } finally { f.cleanup(); }
});

test("offline validation rejects file corruption, source/sample mismatch and unindexed images", () => {
  const f = fixture();
  try {
    const path = resolve(f.root, "public", f.manifest.entries[0].assetPath);
    writeFileSync(path, "not an image");
    assert.throws(() => validateBundledEmoji(f.root, { expectedCount: 3 }), /digest\/size/);
    writeFileSync(path, png);
    f.manifest.provenance.siteSamples[0].sha256 = "c".repeat(64); f.writeManifest();
    assert.throws(() => validateBundledEmoji(f.root, { expectedCount: 3 }), /Site sample mismatch/);
    f.manifest.provenance.siteSamples[0].sha256 = sha256(png); f.writeManifest();
    writeFileSync(resolve(f.root, "public/emoji/files/extra.png"), png);
    assert.throws(() => validateBundledEmoji(f.root, { expectedCount: 3 }), /Unindexed/);
    rmSync(resolve(f.root, "public/emoji/files/extra.png"));
    delete f.manifest.provenance; f.writeManifest();
    assert.throws(() => validateBundledEmoji(f.root, { expectedCount: 3 }), /provenance/);
  } finally { f.cleanup(); }
});
