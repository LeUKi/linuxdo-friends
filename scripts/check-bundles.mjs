import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import { Script } from "node:vm";

const repo = process.cwd();
const requestedRoots = process.argv.slice(2);
const defaultRoots = ["dist-chrome", "dist-firefox"];
const roots = (requestedRoots.length ? requestedRoots : defaultRoots)
  .map((root) => resolve(repo, root));

const dndPattern = /node_modules\/@dnd-kit\//;
const codeMirrorPattern = /node_modules\/(?:@codemirror|@lezer)\//;
const floatingPattern = /node_modules\/@floating-ui\//;
const virtualPattern = /node_modules\/@tanstack\/(?:react-virtual|virtual-core)\//;
const dependencyPattern = /node_modules\/(?:@dnd-kit|@codemirror|@lezer|@floating-ui|@tanstack)\//;
const virtualStylePatterns = [
  /\.virtual-activity-list\s*\{/,
  /\.virtual-activity-spacer\s*\{/,
  /\.virtual-activity-row\s*\{/
];

function read(root, path) {
  return readFileSync(resolve(root, path), "utf8");
}

function requireFile(root, path) {
  const full = resolve(root, path);
  if (!existsSync(full)) throw new Error(`Missing build file: ${relative(repo, full)}`);
  return full;
}

function resolveImport(from, specifier, root) {
  if (specifier.startsWith("/")) return resolve(root, specifier.slice(1));
  if (specifier.startsWith("assets/")) return resolve(root, specifier);
  if (specifier.startsWith(".")) return resolve(dirname(from), specifier);
  return null;
}

function closure(entry, root) {
  const seen = new Set();
  const pending = [entry];
  while (pending.length) {
    const path = pending.pop();
    if (!path || seen.has(path) || !existsSync(path)) continue;
    seen.add(path);
    const text = readFileSync(path, "utf8");
    const specs = [
      ...text.matchAll(/(?:from\s*|import\s*|import\()\s*["']([^"']+\.js)["']/g),
      ...text.matchAll(/["'`](\/?assets\/[^"'`]+\.js)["'`]/g)
    ].map((match) => match[1]);
    for (const specifier of specs) {
      const next = resolveImport(path, specifier, root);
      if (next) pending.push(next);
    }
  }
  return seen;
}

function entryFromHtml(root, htmlPath) {
  const html = read(root, htmlPath);
  const match = html.match(/<script\b[^>]*\bsrc="([^"]+\.js)"/);
  if (!match) throw new Error(`No script entry found in ${htmlPath}`);
  return resolve(root, match[1].replace(/^\//, ""));
}

function sourceMapFor(root, jsPath) {
  const relativePath = relative(root, jsPath);
  const mapPath = resolve(root, `${relativePath}.map`);
  if (!existsSync(mapPath)) throw new Error(`Missing source map for ${relativePath}`);
  const map = JSON.parse(readFileSync(mapPath, "utf8"));
  return {
    file: relativePath,
    sources: (map.sources ?? []).map((source) => source.replaceAll("\\", "/"))
  };
}

function assetMaps(root) {
  const assets = resolve(root, "assets");
  if (!existsSync(assets)) return [];
  return readdirSync(assets)
    .filter((name) => name.endsWith(".js.map"))
    .map((name) => {
      const map = JSON.parse(readFileSync(resolve(assets, name), "utf8"));
      return {
        file: `assets/${name.replace(/\.map$/, "")}`,
        sources: (map.sources ?? []).map((source) => source.replaceAll("\\", "/"))
      };
    });
}

function dependencySources(map, pattern) {
  return map.sources.filter((source) => pattern.test(source));
}

function assertSettingsOnly({ name, maps, options, side, background, pattern }) {
  for (const map of maps) {
    const found = dependencySources(map, pattern);
    if (!found.length) continue;
    const builtFile = resolve(map.root, map.file);
    if (!options.has(builtFile) || side.has(builtFile) || background.has(builtFile)) {
      throw new Error(`${name} bundle leak ${map.browser}: ${map.file}`);
    }
  }
}

for (const root of roots) {
  const browser = basename(root).replace(/^dist-?/, "") || "dist";
  const contentScript = requireFile(root, "content-script.js");
  const contentText = readFileSync(contentScript, "utf8");
  new Script(contentText, { filename: relative(repo, contentScript) });

  const options = closure(entryFromHtml(root, "src/options/index.html"), root);
  const side = closure(entryFromHtml(root, "src/side-panel/index.html"), root);
  const background = closure(requireFile(root, "service-worker.js"), root);
  const cloud = closure(requireFile(root, "cloud-save-complete.js"), root);

  const maps = [
    ...assetMaps(root),
    sourceMapFor(root, contentScript),
    sourceMapFor(root, requireFile(root, "service-worker.js")),
    sourceMapFor(root, requireFile(root, "cloud-save-complete.js"))
  ].map((map) => ({ ...map, root, browser }));

  assertSettingsOnly({ name: "dnd-kit", maps, options, side, background, pattern: dndPattern });
  assertSettingsOnly({ name: "CodeMirror", maps, options, side, background, pattern: codeMirrorPattern });

  for (const map of maps) {
    const floatingSources = dependencySources(map, floatingPattern);
    if (floatingSources.length && background.has(resolve(root, map.file))) {
      throw new Error(`Floating UI background leak ${browser}: ${map.file}`);
    }
    if (dependencySources(map, virtualPattern).length && (background.has(resolve(root, map.file)) || cloud.has(resolve(root, map.file)))) {
      throw new Error(`TanStack Virtual non-UI leak ${browser}: ${map.file}`);
    }
  }

  const contentMap = sourceMapFor(root, contentScript);
  if (dependencySources(contentMap, dndPattern).length) throw new Error(`dnd-kit content leak ${browser}`);
  if (dependencySources(contentMap, codeMirrorPattern).length) throw new Error(`CodeMirror content leak ${browser}`);
  const virtualFrontendPresent = dependencySources(contentMap, virtualPattern).length > 0;
  const virtualStylesInline = virtualStylePatterns.every((pattern) => pattern.test(contentText));
  if (virtualFrontendPresent && !virtualStylesInline) {
    throw new Error(`Virtual list CSS missing from content script ${browser}: expected embedded .virtual-activity-list/.virtual-activity-spacer/.virtual-activity-row rules`);
  }

  const dependencyMaps = maps
    .filter((map) => map.sources.some((source) => dependencyPattern.test(source)))
    .map((map) => ({
      file: map.file,
      dnd: dependencySources(map, dndPattern).length,
      codeMirror: dependencySources(map, codeMirrorPattern).length,
      floating: dependencySources(map, floatingPattern).length,
      virtual: dependencySources(map, virtualPattern).length
    }));

  const workers = existsSync(resolve(root, "assets"))
    ? readdirSync(resolve(root, "assets")).filter((name) => /^dredgeRuleTest\.worker-.*\.js$/.test(name))
    : [];

  console.log(
    browser,
    JSON.stringify({
      root: relative(repo, root),
      classicContent: true,
      dndSettingsOnly: true,
      codeMirrorSettingsOnly: true,
      floatingSharedNoBackground: true,
      virtualFrontendOnly: true,
      virtualStylesInline,
      dependencyMaps,
      worker: workers[0] ?? null
    })
  );
}
