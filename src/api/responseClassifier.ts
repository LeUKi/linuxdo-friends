import type { RefreshFailureReason } from "../shared/types";
import { isCloudflareChallengeElement, isCloudflareChallengeTitle } from "../shared/cloudflareChallenge";

export type ClassifiedResponse =
  | { ok: true; json: unknown }
  | { ok: false; reason: RefreshFailureReason; message: string };

export async function classifyFetchResponse(response: Response): Promise<ClassifiedResponse> {
  const text = await response.text();
  if (hasCloudflareChallengeHeader(response)) {
    return { ok: false, reason: "challenge", message: "遇到浏览器验证页面，已停止请求。" };
  }
  if (response.ok) {
    try {
      return { ok: true, json: JSON.parse(text) };
    } catch {
      // Non-JSON success responses are classified below.
    }
  }
  if (looksLikeChallengeHtml(text, response.headers.get("content-type"))) {
    return { ok: false, reason: "challenge", message: "遇到浏览器验证页面，已停止请求。" };
  }
  if (response.status === 403) {
    return { ok: false, reason: "blocked", message: "linux.do 拒绝了本次请求，已停止重试。" };
  }
  if (response.status === 429) {
    return { ok: false, reason: "rate_limited", message: "linux.do 返回限流，已停止重试。" };
  }
  if (!response.ok) {
    return { ok: false, reason: "network_error", message: `请求失败：${response.status}` };
  }
  return { ok: false, reason: "invalid_response", message: "响应不是可解析的 JSON。" };
}

export function looksLikeChallengeHtml(text: string, contentType: string | null = null): boolean {
  const html = text.trimStart().slice(0, 4000);
  if (!looksLikeHtml(html.toLowerCase(), contentType)) return false;
  // Workers have no DOMParser. Inspect actual opening tags, skipping comments and
  // raw-text element contents so quoted examples in scripts/body are not signals.
  const tags = /<!--[\s\S]*?(?:-->|$)|<([a-z][\w:-]*)\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi;
  for (let match = tags.exec(html); match; match = tags.exec(html)) {
    if (!match[1]) continue;
    const tag = match[1].toLowerCase();
    const attributes = readAttributes(match[2]);
    if (isCloudflareChallengeElement(tag, (name) => attributes.get(name) ?? null)) return true;
    if (/^(?:script|style|title|textarea|xmp|iframe|noembed|noframes)$/.test(tag)) {
      const close = new RegExp(`</${tag}\\s*>`, "gi");
      close.lastIndex = tags.lastIndex;
      const ending = close.exec(html);
      const contentEnd = ending?.index ?? html.length;
      if (tag === "title" && isCloudflareChallengeTitle(html.slice(tags.lastIndex, contentEnd))) return true;
      tags.lastIndex = ending ? close.lastIndex : html.length;
    }
  }
  return false;
}

function readAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const pattern = /([^\s=/'"<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of source.matchAll(pattern)) {
    const name = match[1].toLowerCase();
    if (!attributes.has(name)) attributes.set(name, match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attributes;
}

function hasCloudflareChallengeHeader(response: Response): boolean {
  return response.headers.get("cf-mitigated")?.trim().toLowerCase() === "challenge";
}

function looksLikeHtml(lowered: string, contentType: string | null): boolean {
  const normalizedContentType = contentType?.toLowerCase() ?? "";
  return normalizedContentType.includes("text/html") || normalizedContentType.includes("application/xhtml+xml") || /^<!doctype\s+html\b/.test(lowered) || /^<html\b/.test(lowered);
}
