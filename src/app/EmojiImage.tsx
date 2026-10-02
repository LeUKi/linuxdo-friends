import { useEffect, useRef, useState } from "react";
import { acquireEmojiImage, emojiImageEntryKey, emojiImageStatusText, type EmojiImageEntry, type EmojiImageSnapshot } from "./emojiImageResources";

export function useEmojiImage(entry: EmojiImageEntry, enabled = true) {
  const key = emojiImageEntryKey(entry);
  const [image, setImage] = useState<{ key: string; snapshot: EmojiImageSnapshot }>({ key, snapshot: { status: "loading", stale: false } });
  const lease = useRef<ReturnType<typeof acquireEmojiImage> | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const resource = acquireEmojiImage(entry, () => setImage({ key, snapshot: resource.getSnapshot() }));
    lease.current = resource;
    setImage({ key, snapshot: resource.getSnapshot() });
    return () => { lease.current = null; resource.release(); };
  }, [key, entry.name, entry.url, enabled]);
  const snapshot: EmojiImageSnapshot = enabled && image.key === key ? image.snapshot : { status: "loading", stale: false };
  return { snapshot, reportError: (src?: string) => lease.current?.reportError(src) };
}
export function EmojiImage({ entry, className = "", variant, fallbackText, decorative = false, lazy = false }: {
  entry: EmojiImageEntry;
  className?: string;
  variant?: "inline" | "reaction";
  fallbackText?: string;
  decorative?: boolean;
  lazy?: boolean;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(() => !lazy || typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (visible || !lazy || !host.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setVisible(true);
      observer.disconnect();
    }, { rootMargin: "160px" });
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [lazy, visible]);
  const { snapshot, reportError } = useEmojiImage(entry, !lazy || visible);
  const description = `${entry.name}：${emojiImageStatusText(snapshot)}`;
  return <span ref={host} className={`emoji-local-image${variant ? ` emoji-${variant}` : ""}${snapshot.stale ? " is-stale" : ""} ${className}`.trim()} data-image-status={snapshot.status} data-image-stale={snapshot.stale} data-image-origin={snapshot.origin} aria-hidden={decorative || undefined} aria-label={decorative ? undefined : description} title={description}>
    {snapshot.src ? <img src={snapshot.src} alt={decorative ? "" : entry.name} decoding="async" onError={() => reportError(snapshot.src)} /> : <span className="emoji-local-placeholder">{fallbackText !== undefined ? snapshot.status === "loading" ? "…" : fallbackText : emojiImageStatusText(snapshot)}</span>}
  </span>;
}
