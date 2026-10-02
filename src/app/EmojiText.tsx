import { Fragment, useMemo } from "react";
import { EmojiImage } from "./EmojiImage";
import { useEmojiCatalog } from "./emojiCatalogStore";

export function EmojiByName({ name, showName = false, label = name, variant = "inline" }: {
  name: string;
  showName?: boolean;
  label?: string;
  variant?: "inline" | "reaction";
}) {
  const { entriesByName } = useEmojiCatalog();
  const entry = entriesByName.get(name) ?? { name };
  return <span className="emoji-named"><EmojiImage entry={entry} variant={variant} lazy decorative={showName} fallbackText={showName ? "◇" : label} />{showName ? <span className="emoji-name-label">{label}</span> : null}</span>;
}

/** Matches complete known names, including adjacent shortcodes and non-ASCII aliases. */
export function splitEmojiText(text: string, names: ReadonlyMap<string, unknown>): ({ text: string } | { name: string })[] {
  const parts: ({ text: string } | { name: string })[] = [];
  let copied = 0;
  let start = text.indexOf(":");
  while (start >= 0) {
    const end = text.indexOf(":", start + 1);
    if (end < 0) break;
    const name = text.slice(start + 1, end);
    if (names.has(name)) {
      if (start > copied) parts.push({ text: text.slice(copied, start) });
      parts.push({ name });
      copied = end + 1;
      start = text.indexOf(":", copied);
    } else start = end;
  }
  if (copied < text.length) parts.push({ text: text.slice(copied) });
  return parts;
}

export function EmojiText({ text }: { text: string }) {
  const { entriesByName } = useEmojiCatalog();
  const parts = useMemo(() => splitEmojiText(text, entriesByName), [text, entriesByName]);
  return <>{parts.map((part, index) => "text" in part ? <Fragment key={index}>{part.text}</Fragment> : <EmojiImage key={index} entry={entriesByName.get(part.name)!} variant="inline" lazy fallbackText={`:${part.name}:`} />)}</>;
}
