export function isCloudflareChallengeTitle(title: string): boolean {
  return /^just a moment(?:\.{3}|…)?$/i.test(title.trim());
}

export function isCloudflareChallengeElement(tagName: string, attribute: (name: string) => string | null): boolean {
  const id = attribute("id");
  if (id === "challenge-error-text" || id === "challenge-running") return true;
  const tag = tagName.toLowerCase();
  if (tag !== "script" && tag !== "form") return false;
  const source = attribute(tag === "script" ? "src" : "action");
  if (!source) return false;
  try {
    const path = new URL(source, "https://linux.do").pathname;
    if (tag === "form") return path.startsWith("/cdn-cgi/challenge-platform/");
    // Precursor/JSD and embedded Turnstile scripts also run on ordinary pages.
    return /^\/cdn-cgi\/challenge-platform\/(?:[^/]+\/)*orchestrate\/chl_page(?:\/|$)/.test(path);
  } catch {
    return false;
  }
}
