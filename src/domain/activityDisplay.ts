import type { ActivityItem } from "../shared/types";

export type ActivityDisplayField = "title" | "topicTitle" | "excerpt" | "boostText";

const displayFields: ActivityDisplayField[] = ["title", "topicTitle", "excerpt", "boostText"];
const htmlTag = /<!--[\s\S]*?(?:-->|$)|<\/?[a-z][^>]*>/i;
const emojiName = /^[^\s\p{C}:<>&"'`=\\/]+$/u;

/** Display metadata is optional and untrusted when restored from old storage or imports. */
export function activityDisplayText(item: ActivityItem, field: ActivityDisplayField): string | undefined {
  const display = item.displayText;
  const value = display && typeof display === "object" && !Array.isArray(display) ? display[field] : undefined;
  return typeof value === "string" && value.trim() && !htmlTag.test(value) ? value : item[field];
}

/** Keep matching/notification fields intact; store only additional presentation information. */
export function withActivityDisplayText(
  item: ActivityItem,
  sources: Partial<Record<ActivityDisplayField, string | undefined | (string | undefined)[]>>
): ActivityItem {
  const display: NonNullable<ActivityItem["displayText"]> = {};
  for (const field of displayFields) {
    const source = sources[field];
    const candidates = Array.isArray(source) ? source : [source];
    const text = candidates.map(displayTextFromHtmlish).find((value) => value !== undefined);
    if (text !== undefined && text !== item[field]) display[field] = text;
  }
  return Object.keys(display).length ? { ...item, displayText: display } : item;
}

/** A DOM-free extractor shared by background and page requests; image URLs are never read. */
export function displayTextFromHtmlish(value?: string): string | undefined {
  if (!value) return undefined;
  const text = decodeEntities(value
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<img\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, (tag) => imageShortcode(tag) ?? " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]*>/g, " "))
    // A shortcode's leading colon is not punctuation separating two words.
    .replace(/\s+([,.;!?，。；：！？…])/g, "$1")
    .replace(/\s+:(?![^\s:]+:)/g, ":")
    .replace(/\s+/g, " ")
    .trim();
  return text || undefined;
}

function imageShortcode(tag: string): string | undefined {
  const attributes = new Map<string, string>();
  const pattern = /([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of tag.slice(4, -1).matchAll(pattern)) {
    const name = match[1].toLowerCase();
    if (!attributes.has(name)) attributes.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ""));
  }
  const alt = attributes.get("alt");
  if (alt?.startsWith(":") && alt.endsWith(":") && emojiName.test(alt.slice(1, -1))) return alt;
  if (!attributes.get("class")?.split(/\s+/).some((name) => name === "emoji" || name === "emoji-custom")) return undefined;
  for (const name of [alt, attributes.get("title"), attributes.get("data-emoji"), attributes.get("data-emoji-name")]) {
    if (!name) continue;
    const unwrapped = name.startsWith(":") && name.endsWith(":") ? name.slice(1, -1) : name;
    if (emojiName.test(unwrapped)) return `:${unwrapped}:`;
  }
  return undefined;
}

function decodeEntities(value: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "...", colon: ":" };
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    const key = entity.toLowerCase();
    if (!key.startsWith("#")) return named[key] ?? match;
    const code = key.startsWith("#x") ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
    return Number.isFinite(code) && code >= 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : match;
  });
}
