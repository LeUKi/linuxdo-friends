import { describe, expect, it } from "vitest";
import { bundledEmojiEntries, getBundledEmojiByName, getBundledEmojiByUrl } from "./bundledEmoji";

describe("bundled emoji baseline", () => {
  it("covers every unique name in the verified site snapshot", () => {
    expect(bundledEmojiEntries).toHaveLength(2366);
    expect(new Set(bundledEmojiEntries.map((entry) => entry.name)).size).toBe(2366);
    expect(bundledEmojiEntries.filter((entry) => entry.url?.includes("/images/emoji/twemoji/"))).toHaveLength(1894);
    expect(bundledEmojiEntries.filter((entry) => entry.url?.includes("linuxdo-uploads.s3.ldstatic.com"))).toHaveLength(472);
  });

  it("indexes actual files with digests, byte sizes and exact versioned URLs", () => {
    for (const entry of bundledEmojiEntries) {
      const record = getBundledEmojiByName(entry.name)!;
      expect(record).toMatchObject(entry);
      expect(record.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(record.assetPath).toBe(`emoji/files/${record.sha256}.png`);
      expect(record.byteLength).toBeGreaterThan(0);
      expect(getBundledEmojiByUrl(entry.url!)).toBe(record);
    }
  });

  it("does not treat an old same-name image as an exact new URI match", () => {
    const heart = getBundledEmojiByName("heart")!;
    expect(getBundledEmojiByUrl("/images/emoji/twemoji/heart.png?v=15")).toBe(heart);
    expect(getBundledEmojiByUrl("/images/emoji/twemoji/heart.png?v=16")).toBeUndefined();
    expect(getBundledEmojiByUrl("/images/emoji/twemoji/heart.png")).toBeUndefined();
    expect(getBundledEmojiByUrl(`${heart.url}&extra=1`)).toBeUndefined();
    expect(getBundledEmojiByName("heart")).toBe(heart);
  });

  it("uses proper URL normalization for protocol-relative CDN and Unicode names", () => {
    const custom = getBundledEmojiByName("bili_001")!;
    expect(getBundledEmojiByUrl(custom.url.replace("https:", ""))).toBe(custom);
    expect(getBundledEmojiByUrl("/images/emoji/twemoji/piñata.png?v=15")).toBe(getBundledEmojiByName("piñata"));
    expect(getBundledEmojiByUrl("https://linux.do//linuxdo-uploads.s3.ldstatic.com/a.png")).toBeUndefined();
  });

  it("returns no image for unknown names or unsafe origins", () => {
    expect(getBundledEmojiByName("new_future_emoji")).toBeUndefined();
    expect(getBundledEmojiByUrl("https://evil.example/images/emoji/twemoji/heart.png?v=15")).toBeUndefined();
    expect(getBundledEmojiByUrl("javascript:alert(1)")).toBeUndefined();
  });
});
