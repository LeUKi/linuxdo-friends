import { describe, expect, it } from "vitest";
import type { ActivityItem } from "../shared/types";
import { activityDisplayText, displayTextFromHtmlish, withActivityDisplayText } from "./activityDisplay";

const item: ActivityItem = { id: "1", username: "friend", kind: "reply", title: "original", excerpt: "body" };

describe("activity display text", () => {
  it("preserves emoji order, adjacent emoji and literal Unicode text without loading image URLs", () => {
    expect(displayTextFromHtmlish('<p>推荐<img alt=":+1:" src="https://untrusted.test/photo"><img alt=":中文_表情:">🙂 thanks</p>'))
      .toBe("推荐:+1::中文_表情:🙂 thanks");
    expect(displayTextFromHtmlish('<p>hello <img alt=":heart:"> world!</p>')).toBe("hello :heart: world!");
    expect(displayTextFromHtmlish("hello :heart: world!")).toBe("hello :heart: world!");
  });

  it("accepts explicitly marked emoji name attributes and decodes their entities", () => {
    expect(displayTextFromHtmlish('<img CLASS="emoji emoji-custom" title="&#58;hugs&#58;"><img class=emoji alt="&#43;1"><img class="emoji" data-emoji-name="中文_表情">'))
      .toBe(":hugs::+1::中文_表情:");
    expect(displayTextFromHtmlish('<img alt="&colon;face_savoring_food&colon;" data-tooltip="quoted > value">')).toBe(":face_savoring_food:");
  });

  it("does not infer emoji from arbitrary photos, URLs or malformed names", () => {
    const html = '<img alt="photo" title=":hugs:" src="/images/emoji/hugs.png"><img class="not-emoji" alt="heart"><img class="emoji" alt="a b"><img alt=":a/b:"><img class="emoji" alt="&lt;script&gt;">';
    expect(displayTextFromHtmlish(html)).toBeUndefined();
    expect(displayTextFromHtmlish('<script><img alt=":heart:"></script><style>.x{}</style><!-- <img alt=":hugs:"> -->visible'))
      .toBe("visible");
  });

  it("cleans HTML without DOM APIs and preserves ordinary text and harmless entities", () => {
    expect(displayTextFromHtmlish('<p>hello&nbsp;<strong>world</strong>&hellip;</p>')).toBe("hello world...");
    expect(displayTextFromHtmlish("&#x110000; &#xD800;")).toBe("&#x110000; &#xD800;");
    expect(displayTextFromHtmlish(undefined)).toBeUndefined();
  });

  it("stores only display differences without mutating original matching fields", () => {
    expect(withActivityDisplayText(item, { title: "original", excerpt: "body" })).toBe(item);
    const enriched = withActivityDisplayText(item, { title: "original", excerpt: 'body<img alt=":hugs:">' });
    expect(enriched).toEqual({ ...item, displayText: { excerpt: "body:hugs:" } });
    expect(item).not.toHaveProperty("displayText");
    expect(activityDisplayText(enriched, "excerpt")).toBe("body:hugs:");
    expect(activityDisplayText(enriched, "title")).toBe("original");
  });

  it.each([undefined, null, [], "bad", { excerpt: 1 }, { excerpt: {} }, { excerpt: "" }, { excerpt: " " }, { excerpt: '<img alt=":hugs:">' }])(
    "falls back to the original text for invalid persisted display data: %j",
    (displayText) => {
      expect(activityDisplayText({ ...item, displayText } as ActivityItem, "excerpt")).toBe("body");
    }
  );

  it("uses the first nonempty display source, including emoji-only cooked content", () => {
    expect(withActivityDisplayText(item, { boostText: [undefined, '<p><img alt=":heart:"></p>'] }).displayText)
      .toEqual({ boostText: ":heart:" });
    expect(withActivityDisplayText(item, { boostText: ["raw text", '<img alt=":heart:">'] }).displayText)
      .toEqual({ boostText: "raw text" });
  });
});
