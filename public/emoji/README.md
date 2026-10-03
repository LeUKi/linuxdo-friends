# Bundled linux.do emoji resources

This directory contains original PNG files referenced by the linux.do emoji
catalog snapshot saved on 2026-09-29 at 05:00:41 UTC. The normalized baseline contains 2,366 unique
names/URIs: 1,894 standard Twemoji resources and 472 site custom resources
(120 Bilibili, 40 Xiaohongshu, 113 Tieba, 199 Lark). Files are addressed by their
SHA-256 digest; multiple entries may share identical bytes.

The standard resources are extracted from the official `discourse-emojis`
release pinned in the public linux.do Discourse build's `Gemfile.lock`.
`src/data/bundledEmoji.json` records the site commit, official archive checksum,
and hashes of three PNGs fetched normally from an already open linux.do page.
These site samples must match the corresponding upstream files before exact
site URI mappings can be generated. When Cloudflare Polish losslessly rewrites
a PNG, the captured response's original-size header and a full decoded RGBA
pixel digest establish equivalence; the small response proof is included under
`provenance/` so ordinary offline validation can repeat that comparison. For
the baseline `heart` image, the original PNG is 498 bytes, the optimized response
is 497 bytes, and all 72×72 RGBA pixels are identical. The `?v=15` query is preserved as part of
each resource's identity; it is not inferred from a Unicode version number.

Custom images are copied without conversion from the exact public CDN URLs in
the site's catalog. Their original URLs, names, groups, SHA-256 digests and byte
lengths are recorded in the bundled manifest. Site custom artwork is not part
of the upstream Twemoji asset license.

## Sources and attribution

- Discourse emoji collection: https://github.com/discourse/discourse-emojis
- Site build: https://github.com/discourse/discourse/tree/3b6713ef7768d10cee4f11d033e37f66a1ccad5c
- Official archive: https://rubygems.org/downloads/discourse-emojis-1.0.46.gem
- Twemoji graphics: https://github.com/jdecked/twemoji (CC BY 4.0; see
  `LICENSE-twemoji-graphics.txt`). Copyright 2014–2021 Twitter and subsequent
  Twemoji contributors. The Discourse wrapper code is MIT licensed.
- Public site directory: https://linux.do/emojis.json

Copyright questions and resource reports: see [COPYRIGHT.md](./COPYRIGHT.md).

## Rebuilding the bundle

Ordinary builds never access the network. They validate every entry, file size,
SHA-256 digest and PNG chunk checksum before copying this directory.

Preparation is a separate, explicitly invoked operation:

```sh
node scripts/prepare-bundled-emoji.mjs --stage all --catalog public/emoji/catalog-baseline.json --site-commit 3b6713ef7768d10cee4f11d033e37f66a1ccad5c --site-samples public/emoji/provenance/site-samples.json
node scripts/validate-bundled-emoji.mjs
```

The site samples are an array of `{url, sha256, byteLength}` records from three
distinct standard images, obtained through normal browser requests. Refresh
them when changing the baseline or upstream version. A new CDN variant can be
provided using `--site-proof <captured-response.json>` containing the normal
page response's `url`, `status`, `headers` and `dataUrl` (directly or inside a
CDP `result.value` wrapper). No pixel mismatch is accepted. Preparation downloads
one pinned official archive, then requests custom PNGs sequentially with a
one-second delay. It resumes verified files from `.omx/bundled-emoji-source`,
stops on HTML, Cloudflare, HTTP 403/429 or server Retry-After, and records the
earliest permissible resume time. It does not open challenge pages, replay
cookies, use a proxy, or contact arbitrary image hosts.

Run preparation stages sequentially; they share a checkpoint. `--stage custom`
and `--stage standard` can prepare their portions, then `--stage finalize`
requires full baseline coverage and publishes the manifest. Do not publish
an incomplete manifest or substitute an image with a different resource URI.
