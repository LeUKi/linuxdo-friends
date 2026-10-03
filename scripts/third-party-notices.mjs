import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

export function createThirdPartyNotices(root = process.cwd()) {
  const lock = JSON.parse(readFileSync(resolve(root, "package-lock.json"), "utf8"));
  const sections = [
    "Third-party software notices",
    "This file includes the licenses of the locked production dependency tree, including transitive and type-only packages. Emoji attribution is provided separately in emoji/README.md and emoji/LICENSE-twemoji-graphics.txt."
  ];
  for (const [path, entry] of Object.entries(lock.packages).sort(([left], [right]) => left.localeCompare(right, "en"))) {
    if (!path || entry.dev) continue;
    const directory = resolve(root, path);
    const pkg = JSON.parse(readFileSync(resolve(directory, "package.json"), "utf8"));
    if (pkg.version !== entry.version) throw new Error(`Dependency version mismatch: ${path}`);
    const files = readdirSync(directory).filter((file) => /^(licen[cs]e|copying|notice)(\.|$)/i.test(file)).sort();
    if (!files.length) throw new Error(`Missing license text for ${pkg.name}`);
    sections.push(`${pkg.name} ${pkg.version} (${pkg.license ?? "see license below"})\n${"-".repeat(72)}`);
    for (const file of files) {
      const text = readFileSync(resolve(directory, file), "utf8").trim();
      if (!text) throw new Error(`Empty license text: ${path}/${file}`);
      sections.push(`${file}\n\n${text}`);
    }
  }
  return `${sections.join("\n\n")}\n`;
}
