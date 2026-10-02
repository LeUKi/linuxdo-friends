import { tokenizeDredgeExpression } from "../domain/dredgeExpression";

export interface EmojiStringContext { from: number; to: number; query: string; value: string; position: number }
const comparisons = new Set(["==", "!=", "===", "!=="]);
function decodePrefix(raw: string): string {
  try { return JSON.parse(`"${raw}"`) as string; }
  catch {
    // IME text or a partially typed JSON escape remains an editable search draft.
    const complete = raw.replace(/\\(?:u[0-9a-f]{0,3})?$/i, "");
    try { return JSON.parse(`"${complete}"`) as string; } catch { return raw; }
  }
}
export function emojiStringContext(source: string, position: number): EmojiStringContext | null {
  const tokens = tokenizeDredgeExpression(source).filter((token) => token.kind !== "whitespace");
  const index = tokens.findIndex((token) => (token.kind === "string" || token.kind === "invalid") && token.text.startsWith('"') && token.from < position && position <= token.to);
  if (index < 0) return null;
  const token = tokens[index];
  const trailingSlashes = /\\*$/.exec(token.text.slice(0, -1))?.[0].length ?? 0;
  const closed = token.text.length > 1 && token.text.endsWith('"') && trailingSlashes % 2 === 0;
  if (closed && position === token.to) return null;
  const text = (at: number) => tokens[at]?.text;
  const left = comparisons.has(text(index - 1)) && text(index - 2) === ")" && text(index - 3) === "(" && text(index - 4) === "emoji";
  const right = comparisons.has(text(index + 1)) && text(index + 2) === "emoji" && text(index + 3) === "(" && text(index + 4) === ")";
  if (!left && !right) return null;
  const content = token.text.slice(1, closed ? -1 : undefined);
  return { from: token.from, to: token.to, position, query: decodePrefix(source.slice(token.from + 1, position)), value: decodePrefix(content) };
}
export function emojiStringReplacement(context: EmojiStringContext, name: string) {
  return { from: context.from, to: context.to, insert: JSON.stringify(name) };
}
