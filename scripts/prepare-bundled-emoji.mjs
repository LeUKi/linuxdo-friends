import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { BUNDLED_EMOJI_BASELINE_COUNT, normalizeBundleCatalog, normalizeBundleUrl, pngRgbaSha256, sha256, validateBundledEmoji, validatePng } from "./validate-bundled-emoji.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cache = resolve(root, ".omx/bundled-emoji-source");
const checkpointPath = resolve(cache, "checkpoint.json");
const baselinePath = resolve(root, "public/emoji/catalog-baseline.json");
const assetDir = resolve(root, "public/emoji/files");
const options = argumentsOf(process.argv.slice(2));
const stage = options.stage ?? "all";
const delay = Number(options.delay ?? 1000);
if (!["all", "custom", "standard", "finalize"].includes(stage) || !Number.isFinite(delay) || delay < 500) throw new Error("Use --stage all/custom/standard/finalize and --delay >= 500 ms");
mkdirSync(cache, { recursive: true });
mkdirSync(assetDir, { recursive: true });
const inputCatalog = options.catalog ? resolve(options.catalog) : baselinePath;
const rawCatalog = JSON.parse(readFileSync(inputCatalog, "utf8"));
const catalog = normalizeBundleCatalog(rawCatalog);
if (catalog.length !== BUNDLED_EMOJI_BASELINE_COUNT) throw new Error(`Baseline changed: expected ${BUNDLED_EMOJI_BASELINE_COUNT} unique resources, found ${catalog.length}. Review the new snapshot before changing this gate.`);
const catalogHash = sha256(Buffer.from(JSON.stringify(catalog)));
writeJson(baselinePath, Object.fromEntries([...new Set(catalog.map((entry) => entry.group))].map((group) => [group, catalog.filter((entry) => entry.group === group).map(({ name, url }) => ({ name, url }))])));
const checkpoint = existsSync(checkpointPath) ? JSON.parse(readFileSync(checkpointPath, "utf8")) : { schemaVersion: 1, files: {} };
if (checkpoint.schemaVersion !== 1 || !checkpoint.files) throw new Error("Invalid preparation checkpoint");
const existingManifestPath = resolve(root, "src/data/bundledEmoji.json");
if (!Object.keys(checkpoint.files).length && existsSync(existingManifestPath)) {
  const existing = JSON.parse(readFileSync(existingManifestPath, "utf8"));
  for (const entry of existing.entries ?? []) if (catalog.some((current) => current.url === entry.url && current.name === entry.name)) checkpoint.files[entry.url] = entry;
}
if (checkpoint.resumeAfter && Date.parse(checkpoint.resumeAfter) > Date.now()) throw new Error(`Previous server refusal requires waiting until ${checkpoint.resumeAfter}: ${checkpoint.error}`);
const saveCheckpoint = () => writeJson(checkpointPath, checkpoint);

function reusable(entry) {
  const previous = checkpoint.files[entry.url];
  if (!previous) return false;
  try {
    const data = readFileSync(resolve(root, "public", previous.assetPath));
    return data.length === previous.byteLength && sha256(data) === previous.sha256;
  } catch { return false; }
}

function saveImage(entry, bytes, source, persist = true) {
  validatePng(bytes);
  const digest = sha256(bytes);
  const assetPath = `emoji/files/${digest}.png`;
  const path = resolve(root, "public", assetPath);
  if (!existsSync(path)) atomicWrite(path, bytes);
  checkpoint.files[entry.url] = { ...entry, assetPath, sha256: digest, byteLength: bytes.length, source };
  if (persist) saveCheckpoint();
}

async function requestBytes(url, maximum = 8 * 1024 * 1024) {
  let response;
  try { response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(60_000), headers: { Accept: "*/*" } }); }
  catch (error) { throw new Error(`Network failure for ${url}: ${error.message}${error.cause ? ` (${error.cause.code ?? error.cause})` : ""}`); }
  const type = response.headers.get("content-type") ?? "";
  if (response.status === 403 || response.status === 429 || response.headers.get("cf-mitigated") === "challenge" || (!response.ok && response.headers.has("retry-after"))) {
    const retryHeader = response.headers.get("retry-after");
    const parsed = retryHeader && /^\d+$/.test(retryHeader) ? Number(retryHeader) * 1000 : retryHeader ? Date.parse(retryHeader) - Date.now() : 0;
    const until = Math.min(8_640_000_000_000_000, Date.now() + Math.max(24 * 60 * 60 * 1000, parsed > 0 ? parsed : 0));
    checkpoint.resumeAfter = new Date(until).toISOString();
    checkpoint.error = `HTTP ${response.status} for ${url}`;
    saveCheckpoint();
    await response.body?.cancel();
    throw new Error(`${checkpoint.error}; stopped until ${checkpoint.resumeAfter}`);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  if (Number(response.headers.get("content-length")) > maximum) throw new Error(`Resource exceeds maximum size: ${url}`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error(`Empty response: ${url}`);
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximum) throw new Error(`Resource exceeds maximum size: ${url}`);
      chunks.push(Buffer.from(value));
    }
  } catch (error) { await reader.cancel().catch(() => undefined); throw error; }
  finally { reader.releaseLock(); }
  const data = Buffer.concat(chunks);
  if (type.includes("text/html") || /^\s*(<!doctype|<html)/i.test(data.subarray(0, 200).toString("utf8"))) {
    checkpoint.resumeAfter = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    checkpoint.error = `HTML/challenge response for ${url}`;
    saveCheckpoint();
    throw new Error(checkpoint.error);
  }
  return data;
}

async function prepareStandard() {
  const siteCommit = options["site-commit"];
  if (!siteCommit || !/^[a-f0-9]{40}$/.test(siteCommit) || !options["site-samples"]) throw new Error("Standard assets require --site-commit from the site generator and --site-samples with three normally fetched site image hashes");
  const lockUrl = `https://raw.githubusercontent.com/discourse/discourse/${siteCommit}/Gemfile.lock`;
  const lock = (await requestBytes(lockUrl)).toString("utf8");
  const gemVersion = /^    discourse-emojis \(([0-9.]+)\)$/m.exec(lock)?.[1];
  const gemSha256 = /^  discourse-emojis \([0-9.]+\) sha256=([a-f0-9]{64})$/m.exec(lock)?.[1];
  if (!gemVersion || !gemSha256) throw new Error("Site commit does not expose a pinned emoji gem and checksum");
  const gemUrl = `https://rubygems.org/downloads/discourse-emojis-${gemVersion}.gem`;
  const gemPath = resolve(cache, `discourse-emojis-${gemVersion}.gem`);
  if (!existsSync(gemPath) || sha256(readFileSync(gemPath)) !== gemSha256) {
    console.log(`Downloading one official archive: ${gemUrl}`);
    const archive = await requestBytes(gemUrl, 150 * 1024 * 1024);
    if (sha256(archive) !== gemSha256) throw new Error("Official gem checksum does not match the site's Gemfile.lock");
    atomicWrite(gemPath, archive);
  }
  const extracted = resolve(cache, `gem-${gemVersion}`);
  mkdirSync(extracted, { recursive: true });
  runTar(["-xf", gemPath, "-C", extracted, "data.tar.gz"]);
  runTar(["-xzf", resolve(extracted, "data.tar.gz"), "-C", extracted]);
  const emojiDir = resolve(extracted, "dist/emoji/twemoji");
  const readStandard = (entry) => {
    const file = realpathSync(resolve(emojiDir, `${entry.name}.png`));
    if (relative(extracted, file).startsWith("..")) throw new Error(`Unsafe upstream symlink: ${entry.name}`);
    return readFileSync(file);
  };
  const siteSamples = JSON.parse(readFileSync(resolve(options["site-samples"]), "utf8"));
  if (!Array.isArray(siteSamples) || new Set(siteSamples.map((sample) => sample.url)).size < 3) throw new Error("At least three distinct site image samples are required");
  let siteProof;
  if (options["site-proof"]) {
    siteProof = JSON.parse(readFileSync(resolve(options["site-proof"]), "utf8"));
    while (siteProof && !siteProof.dataUrl) siteProof = siteProof.result ?? siteProof.value;
  }
  for (const sample of siteSamples) {
    sample.url = normalizeBundleUrl(sample.url);
    const entry = catalog.find((item) => item.url === sample.url);
    if (!entry || !entry.url.includes("/images/emoji/twemoji/")) throw new Error(`Sample is not a baseline Twemoji: ${sample.url}`);
    const bytes = readStandard(entry);
    if (sha256(bytes) !== sample.sha256 || bytes.length !== sample.byteLength) {
      let proof;
      let cfPolished;
      if (siteProof?.status === 200 && normalizeBundleUrl(siteProof.url) === sample.url && siteProof.dataUrl.startsWith("data:image/png;base64,")) {
        proof = Buffer.from(siteProof.dataUrl.split(",", 2)[1], "base64");
        cfPolished = siteProof.headers?.["cf-polished"];
      } else if (/^emoji\/provenance\/[a-f0-9]{64}\.png$/.test(sample.verificationAssetPath ?? "")) {
        proof = readFileSync(resolve(root, "public", sample.verificationAssetPath));
        cfPolished = sample.cfPolished;
      }
      if (!proof || Number(/\borig_size=(\d+)\b/.exec(cfPolished ?? "")?.[1]) !== bytes.length) throw new Error(`Site/upstream PNG bytes differ: ${entry.name}. A genuine lossless CDN response proof is required.`);
      const pixels = pngRgbaSha256(bytes);
      if (sha256(proof) !== sample.sha256 || proof.length !== sample.byteLength || pngRgbaSha256(proof) !== pixels) throw new Error(`Site/upstream pixels differ: ${entry.name}. No exact URI mapping will be generated.`);
      sample.cfPolished = cfPolished;
      sample.rgbaSha256 = pixels;
      sample.verificationAssetPath = `emoji/provenance/${sample.sha256}.png`;
      atomicWrite(resolve(root, "public", sample.verificationAssetPath), proof);
      console.log(`Verified original PNG pixels against lossless CDN variant: ${entry.name}`);
    }
  }
  const entries = catalog.filter((entry) => entry.url.includes("/images/emoji/twemoji/"));
  for (const entry of entries) saveImage(entry, readStandard(entry), { kind: "discourse-gem", version: gemVersion }, false);
  checkpoint.provenance = { siteCommit, siteGenerator: options["site-generator"] ?? `Discourse build ${siteCommit}`, gemVersion, gemUrl, gemSha256, lockUrl, siteSamples };
  writeJson(resolve(root, "public/emoji/provenance/site-samples.json"), siteSamples);
  saveCheckpoint();
  console.log(`Verified ${entries.length} standard images against the pinned gem and ${siteSamples.length} site samples`);
}

async function prepareCustom() {
  const entries = catalog.filter((entry) => new URL(entry.url).hostname === "linuxdo-uploads.s3.ldstatic.com");
  let reused = 0;
  let downloaded = 0;
  for (const [index, entry] of entries.entries()) {
    if (reusable(entry)) { reused += 1; continue; }
    const bytes = await requestBytes(entry.url);
    saveImage(entry, bytes, { kind: "site-custom", fetchedAt: new Date().toISOString() });
    downloaded += 1;
    if (downloaded % 20 === 0 || index === entries.length - 1) console.log(`Custom ${index + 1}/${entries.length}; downloaded ${downloaded}, reused ${reused}`);
    if (index !== entries.length - 1) await new Promise((done) => setTimeout(done, delay));
  }
  console.log(`Custom complete: ${downloaded} downloaded, ${reused} reused`);
}

function finalize() {
  if (!checkpoint.provenance) throw new Error("Missing verified upstream provenance");
  const missing = catalog.filter((entry) => !reusable(entry));
  if (missing.length) throw new Error(`Bundle incomplete (${missing.length}): ${missing.slice(0, 12).map((entry) => entry.name).join(", ")}`);
  const entries = catalog.map((entry) => {
    const { assetPath, sha256: digest, byteLength } = checkpoint.files[entry.url];
    return { ...entry, assetPath, sha256: digest, byteLength };
  });
  const keep = new Set(entries.map((entry) => entry.assetPath.split("/").at(-1)));
  for (const file of readdirSync(assetDir)) {
    if (/^[a-f0-9]{64}\.png$/.test(file) && !keep.has(file)) rmSync(resolve(assetDir, file));
  }
  writeJson(resolve(root, "src/data/bundledEmoji.json"), { schemaVersion: 1, catalogUrl: "https://linux.do/emojis.json", catalogSnapshotSavedAt: options["catalog-saved-at"] ?? "2026-09-29T05:00:41.083Z", catalogSha256: catalogHash, provenance: checkpoint.provenance, entries });
  console.log(`Bundle ready: ${JSON.stringify(validateBundledEmoji(root))}`);
}

function runTar(args) {
  const result = spawnSync("tar", args, { stdio: "inherit" });
  if (result.status !== 0) throw new Error("Could not unpack the verified upstream archive");
}
function atomicWrite(path, bytes) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(`${path}.tmp`, bytes); renameSync(`${path}.tmp`, path); }
function writeJson(path, value) { atomicWrite(path, `${JSON.stringify(value, null, 2)}\n`); }
function argumentsOf(args) {
  const output = {};
  for (let index = 0; index < args.length; index += 2) {
    if (!args[index].startsWith("--") || args[index + 1] === undefined) throw new Error(`Missing option value: ${args[index]}`);
    output[args[index].slice(2)] = args[index + 1];
  }
  return output;
}

try {
  if (stage === "standard" || stage === "all") await prepareStandard();
  if (stage === "custom" || stage === "all") await prepareCustom();
  if (stage === "all" || stage === "finalize") finalize();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
