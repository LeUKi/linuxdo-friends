# Design

## Source of truth

- Status: Active
- Last refreshed: 2026-10-02
- Primary product surfaces: Chrome side panel, options/settings page, linux.do profile page integration, linux.do user card integration, and read-only topic-detail post metadata integration.
- Evidence reviewed: `README.md`; `docs/privacy-policy.md`; `docs/chrome-web-store-submission.md`; `docs/linuxdo-friends-extension-feasibility.md`; `src/app/FriendsApp.tsx`; `src/app/FriendManagement.tsx`; `src/content/contentScript.ts`; `src/styles/app.css`; `src/shared/types.ts`; `src/domain/configTransfer.ts`.

## Brand

- Personality: Quiet, practical, community-native, and work-focused.
- Trust signals: Local-first storage, explicit refresh behavior, clear optional integrations, no Cloudflare bypass, no Cookie export, no remote linux.do proxy.
- Avoid: Tracker/monitor language, marketing-heavy visuals, decorative gradients/orbs, crowded chrome, and UI that implies hidden surveillance.

## Product goals

- Goals: Help users maintain a focused linux.do friend view, understand recent public activity, and keep personal relationship context through notes.
- Non-goals: Real-time online tracking, non-friend note management, note search, grouping changes, pinning changes, notes in topic lists/search/notifications/chat/directories/reaction overlays/quotes/mentions, or new cloud-sync timing.
- Success signals: Users can scan friends quickly, edit notes from the surfaces where friend context appears, and long notes never disturb surrounding layouts.

## Personas and jobs

- Primary personas: linux.do users who maintain a set of important followed accounts.
- User jobs: Promote followed users into friends, refresh visible public activity, review friend status, add or clear short private notes, and migrate settings between browser profiles.
- Key contexts of use: Narrow browser side panel, full settings page, active linux.do user profile pages, transient linux.do user hover cards, topic-detail post headers, light and dark linux.do themes.

## Information architecture

- Primary navigation: The side panel is the main daily surface; the options page owns configuration and full friend management; linux.do page injections provide contextual actions.
- Core routes/screens: Friends list, activity feed, Lao Finds, settings scope management, cloud backup settings, profile action area, user card action area, and `/t/...` post author metadata.
- Content hierarchy: Identity first; profile and user-card surfaces place a dedicated editable note row below identity, topic posts place a non-empty read-only note directly after the display-name link, and the compact quick-add list keeps notes behind a stateful pencil control to preserve row width.

## Design principles

- Principle 1: Preserve the host page and extension layout before adding context.
- Principle 2: Make private user-owned data visible only where it helps the current task. Topic post notes can appear in screenshots or screen sharing, so their exposure must stay limited to the approved `/t/...` author-name surface.
- Tradeoffs: Notes are constrained to a single preview line instead of expanding cards. Full text is available through overflow-only preview, while editing remains on the adjacent pencil control.

## Visual language

- Color: Reuse existing CSS variables and the restrained teal accent already used by the extension. Injected profile, user-card, and topic-post note text uses `var(--accent-strong)`; empty profile/user-card placeholders use a 64% accent mix. Side-panel/settings notes remain muted and full-note tooltips retain the normal strong text color.
- Typography: Match existing system UI sizing; use compact labels inside side panels, rows, menus, and injected controls.
- Spacing/layout rhythm: Keep dense but readable rows with predictable gaps and stable action positions.
- Shape/radius/elevation: Keep cards, controls, and modals at 8px radius or less unless an existing component already has a narrower rule; use elevation sparingly for overlays.
- Motion: Keep motion subtle and disable nonessential animation under `prefers-reduced-motion`.
- Imagery/iconography: Use the existing extension icon language and lucide icons for in-extension controls where available; use text-compatible injected controls on linux.do surfaces.

## Components

- Existing components to reuse: `FriendsApp`, `FriendCandidateList`, `ActivityScopeSelect`, `UserIdentityRow`, shared modal/button/list styling, and content-script Shadow DOM roots.
- New/changed components: `FriendNotePreview` for constrained one-line note display; `FriendNoteEditButton` for the shared pencil, full-note tooltip, and edit trigger across extension and injected surfaces; one shared fixed-position tooltip portal; one shared note editor dialog reused by settings, the side-panel quick-add list, profile, and user-card surfaces; one profile/user-card note row containing preview or placeholder plus an adjacent pencil control; one read-only topic-post preview root per visible floor.
- Overlay ownership: The linux.do user-menu panel owns a Shadow DOM overlay host mounted as a direct `.user-menu` child, outside `.panel-body-contents`, so in-panel menus and quick-add note tooltips avoid the native list clipping while still appearing inside the website menu event path. Page-level note tooltip and dialog hosts remain body-level Shadow DOM roots and continue to synchronize linux.do theme tokens.
- Variants and states: Side panel and user card note previews cap at `240px`; settings cap at `280px`; profile caps at `420px`; topic-post previews cap at `min(160px, 40vw)`. Page-injected profile, user-card, and topic-post notes use `var(--accent-strong)`, while plugin surfaces keep their muted hierarchy. Every preview variant uses `min-width: 0`, `width: fit-content`, and single-line ellipsis without resizing parent grids or card height. Profile and user-card note rows sit inside the identity names container on their own line. Their pencils keep the existing subtle default and accent hover/focus styling, and always show a non-empty note in full on hover or focus. Topic-post notes appear only for non-empty friend notes after `.full-name > a[data-user-card]`, with no placeholder, separator, background, pencil, or edit action. The side-panel quick-add list never renders note text inline: existing friends get a fixed pencil beside Remove, with `var(--text-strong)` when a note exists and `var(--text-subtle)` when empty.
- Token/component ownership: Keep reusable React UI in `src/app/` or adjacent shared UI helpers; keep content-script-only DOM/CSS behavior isolated inside `src/content/`; use `src/styles/app.css` and existing CSS variables for extension surfaces.

## Accessibility

- Target standard: Keyboard-usable, readable, and nonblocking for Chrome extension and injected linux.do surfaces.
- Keyboard/focus behavior: Note previews show the full-text overlay on focus only when truncated; quick-add, profile, and user-card pencils show any existing note in full on hover or focus; Escape closes overlays and editors; Enter saves in the note editor.
- Contrast/readability: Maintain existing light/dark theme contrast. Page-injected note previews use the synchronized accent token; plugin previews and full-note tooltips preserve their quieter, high-readability text colors.
- Screen-reader semantics: Preview text remains text; topic-post notes stay read-only; edit controls expose a clear note-editing label; dialogs announce title, validation, character count, and error state.
- Reduced motion and sensory considerations: Do not animate note preview, tooltip, or editor in a way required for comprehension.

## Responsive behavior

- Side-panel header: Keep the brand and version together in a stable left column and status controls in a shrinkable right column. The dredging capsule and Stop button share a 28px action row that fits its content, aligns right, and shrinks within the available width; short statuses do not stretch to fill the row. Stop errors and page cancellation warnings occupy their own full-width row before the tabs. At less than 320px of available content width, stack the header explicitly. Empty feedback consumes no space. These header rules do not alter the in-page or settings header.
- Supported breakpoints/devices: Chrome side panel width, full options page desktop width, narrow browser windows, linux.do desktop hover, and touch-capable devices.
- Layout adaptations: Long Chinese text, continuous English, emoji, and long URLs stay within the configured surface width and use single-line ellipsis in preview. Topic notes must not change floor-header height.
- Touch/hover differences: Desktop hover and keyboard focus can show overflow text, and editable note pencils always show an existing note in full. Touching an editable pencil opens the editor directly; other touch previews open full text on tap and close on outside tap or Escape.

## Interaction states

- Activity cancellation: The side-panel running indicator and settings running notice expose the same Stop action, even when no request targets remain. Stop cancels the current round and turns off automatic dredging, preserves committed collection, and never advances the start watermark. Confirmed stops update the controls without a success notification. Pending reads cannot restore a stopped run. Confirmation is bounded to 5 seconds; an unconfirmed stop remains retryable.
- Slow activity requests: Each fetch, including body reading, has a 30-second deadline; the page-message bridge has a 35-second deadline and forwards cancellation by request ID. The status menu identifies the current user/type, request channel and elapsed wait before a request completes, with slow-response guidance after 15 seconds. Completion notifications have a separate 30-second total budget; optional delivery failure does not roll back collection.
- Page connection: Ordinary Cloudflare precursor/JSD scripts and embedded Turnstile widgets do not mean the page is awaiting verification. Heartbeats and read-only status probes use explicit challenge-page markers. Missing or expired heartbeats offer a connection check: an existing healthy script reconnects without reload; only an unavailable script is refreshed after the user's click. A known challenge page is activated without refreshing it. Opening a page alone never claims that verification is required or that connection has succeeded.
- Browser sidebar: Page clicks invoke the native sidebar API immediately after synchronous message validation, before state migration or other asynchronous work. Chrome uses the sender tab/window; callers without that context receive toolbar guidance. Browser gesture rejection is shown as a sidebar-opening error, independently of page connection state.
- Loading: Keep existing row and action loading states; do not block note viewing during unrelated refresh work.
- Empty: Empty or whitespace-only profile/user-card notes show `视奸备注` in `color-mix(in srgb, var(--accent-strong) 64%, var(--text-subtle))` with an adjacent subdued pencil; either opens the editor. The quick-add list shows only a subdued pencil and no placeholder or empty tooltip. Topic posts render nothing for empty notes or username-only identities. Clearing a note is valid.
- Error: Failed save keeps the editor open with the draft and an error message.
- Success: Saved notes immediately update local state and archive-difference indicators through existing state flow.
- Disabled: Disable save while submitting or when the user is no longer a friend.
- Offline/slow network, if applicable: Note saves are local/background state updates; cloud upload timing remains unchanged and should not run on each keystroke or save.

## Content voice

- Tone: Short, direct Chinese UI copy that fits compact controls.
- Terminology: Use "佬朋友", "备注", "保存", "取消", "清除", "视奸", and "云存档" consistently with existing UI.
- Microcopy rules: Prefer action labels over explanations; use `视奸备注` only as the empty contextual editing prompt; show validation and save errors only when action is required.

## Implementation constraints

- Framework/styling system: TypeScript, React, Jotai, MV3 content scripts, Vite, and repo CSS variables.
- Design-token constraints: Reuse the existing token layer and local components. The dredge editor may use the explicitly approved drag-and-drop and floating-position dependencies described below; this does not introduce another design system.
- Performance constraints: Preview overflow detection should be measurement-based (`scrollWidth > clientWidth`) and event-driven, not continuous polling; editable pencils do not measure overflow because their tooltip intentionally shows any non-empty note in full.
- Compatibility constraints for the friend-note feature: Keep config schema v1, `FriendUser.note`, config export/import, and cloud archive payload shape unchanged. Do not add permissions, background commands, or remote services for notes.
- Test/screenshot expectations: Verify note constraints across the side-panel friend list and quick-add manager, settings, profile, user card, and topic-post author names; confirm editable pencils expose full notes on hover/focus, the quick-add list stays compact, and excluded dense surfaces remain untouched; verify content-script bundle stays self-contained with no top-level import/export remnants.

### Virtual activity lists

- TanStack Virtual (`@tanstack/react-virtual`) owns variable-height windowing with five overscan rows in each direction and an 8px row gap. React 19.2 Activity mounts each feed page on its first visit and retains its finite virtual window afterward. TanStack may enter side-panel and content-script bundles, but never background or cloud-archive scripts; CodeMirror and dnd-kit remain settings-only.
- Reading controllers are local to each mounted interface session. Side-panel and in-page views do not synchronize or persist reading positions. Automatic refresh, dredging, scheduling and shared-state synchronization remain outside Activity; hidden pages freeze their last display inputs and pause their UI effects. Their external overlay subhosts become hidden and inert, and leaving a page closes its popovers while retaining filter/search values.
- The Friends Feed and Lao Finds item streams use a shared virtual-list contract. Each retained page owns its own controller; the parent synchronizes active/inactive state outside React Activity so hidden pages cannot overwrite their saved anchor with the other page's scroll position or collapsed DOM measurements.
- The scroll target is explicit and may be resolved after the root DOM commits. Window and element scrollers are both supported. The virtualizer's scroll margin is the virtual-list root's actual offset in the scroller; top requests use the page section start minus sticky header height and the 8px feed gap. Native browser scroll anchoring stays disabled on the virtual list to avoid double compensation.
- Anchors are stable item keys, never waterline rows. A visible anchor records its key and relative offset from the sticky viewport. Updates near the top keep the page at the top; deeper prepends, refreshes, Activity hide/show cycles, and same-size row changes preserve the recorded anchor within a narrow pixel tolerance. If the anchor is removed, restore to the next surviving item from the old order, then the previous survivor. Empty lists clear the record.
- Measurements accept only positive visible sizes while the page is active. Hidden, zero-size, or inactive measurements return the cached positive height or the estimate. Width changes clear cached row heights and force virtualizer remeasurement before restoring from the existing anchor.
- First visits, filter changes, friend-to-feed jumps and clicking the already active feed tab request the list top. Updates within 32px of the list start remain at the top; otherwise restoration follows the first visible activity and its offset, without smooth scrolling. Waterline buttons keep their existing top action. Native browser find only searches mounted content; no full-history search is introduced.
- Focus is part of the virtualization contract. The focused row and adjacent logical row stay mounted for Tab/Shift+Tab traversal; virtual-boundary Tab prevents the native move only when the adjacent logical row must be mounted and focused. Removing a focused item moves focus to the equivalent action on the adjacent logical row, including inside Shadow DOM roots; real list boundaries fall through to normal browser focus behavior. Pending focus or restore animation frames are generation-guarded and cancelled by unmount or direct user wheel, touch, pointer, or keyboard input.

## Open questions

- None for the friend-note feature as of 2026-08-18.


## Dredge expression editors and emoji catalog

### Dredge interval, rule switches and request estimates

- The interval uses a draft numeric field and seconds/minutes selector, from 10 seconds to 720 minutes (20 minutes by default). Existing integer minute values remain displayed in minutes. Blur or Enter commits a valid draft; empty/invalid input remains editable with an inline error. Below 60 seconds, show the existing yellow warning about verification and rate limiting. Persist fractional minutes in the existing field; keep configuration v3 and rules v4.
- Rule rows use the existing switch style with 已启用/已停用 and pending/error states. Automatic dredging may stay enabled while an idle rule is toggled; the entire running round locks toggles, including gaps between scope requests. Editing rule conditions retains its existing lock. Toggle help explains that the dredge start time resets to now while historical collections remain.
- A narrow backend queue serializes whole-round registration/completion/cancellation and rule toggles; it never holds network requests. The backend derives the latest request plan when registering a round, merges session patches, and rejects stale run completion. Reading session state does not write it back.
- Above the rules, show the current scope's deduplicated 每轮预计 N 次请求. Row counts use the formal rules-mode planner, respect friend activity permissions and ignore local expression selectivity. Disabled allow rules show their potential count; block rules say 本地屏蔽，不额外请求. More than 10 requests triggers the shared yellow warning; estimates exclude retries and fallbacks. In full mode, use the full scope total and label row counts as rules-mode references, explaining that disabling rules cannot reduce full-scope requests.

- A rule selects source users, then one or more typed condition groups. Every condition group is exactly one of topic, reply, Boost, reaction or like. Groups are alternatives; same-type groups are allowed. Visual and code modes edit only the current group's content conditions. A group's type is a persistent boundary even around negation; request planning uses group types directly.
- New rules require an explicit user choice and at least one condition group. `全部佬朋友（包括以后新增）` selects all visible users as well as future friends. Deselecting one changes to an explicit list of the remaining current friends; individually selecting every friend never enables future inclusion. Empty user selection stays incomplete. Search does not change selection; legacy usernames remain visible and recoverable. Block rules say `屏蔽对象` and do not broaden fetching.
- Basic metadata is followed by source users, `匹配条件` and local verification. Each typed card is a `条件组` with a type heading, a Visual/Code segmented switch, a trash icon and a more menu. Inner groups are `子条件组`. The top of the list always uses the same toolbar: primary `＋ 添加条件组 ▾`, secondary `添加模板 ▾`; empty and non-empty states share this placement, so templates are never expanded as empty-state cards and no duplicate add control appears below the list. One complete `添加条件` menu offers contextual fields and subgroups. Ordinary rows remain compact with a drag handle, field, operator, value, trash icon and menu; only subgroups are indented. Controls are approximately 40px tall and wrap without horizontal page scrolling at 360px.
- Empty condition groups mean `匹配全部回复`, `匹配全部 Boost`, and so on. Deleting their last condition preserves this explicit type boundary. Removing the last group returns an incomplete rule. `添加全部类型` creates five separate unrestricted groups. Copy, reorder and duplicate remain available, with labels such as `复制条件组` and `复制为 Boost 条件组`; copying to a different type retains all content and requires acknowledgement of incompatible specialized fields rather than silently deleting them.
- Contextual summary fields say 首帖摘要, 回复摘要 or 关联帖子摘要. Boost always keeps its English name; use `Boost 附言`. Topic ID and title stay common. `kind()` and unusual legal function combinations remain editable as advanced conditions. No user-identity or source functions are introduced.
- Templates are append-only through `添加模板 ▾`: 帖子回复含关键词, 回应指定表情 and Boost 内容筛选. Required values remain unfinished placeholders and selected users never change. No constant meaning preview, duplicate scope summary or old unrestricted-expression hint remains inside the editor; list summaries retain concise descriptions.
- Actions use buttons, mutually exclusive modes use segmented controls, disclosures use arrow headings, menus share one trigger and floating style. Undo/redo use Lucide icons with text. The trash icon is always immediately left of the more menu on typed cards, inner groups and condition rows, and is disabled in read-only mode. Deletion updates the draft immediately, creates one undo step including any empty-group cleanup, and moves keyboard focus to the adjacent row or the add trigger when no adjacent row remains. Session history covers group additions, deletion, order, templates and visual drafts, including unfinished values; text edits merge until blur or structure changes. CodeMirror retains text undo; returning to visual commits one structure edit. Group-operation undo remains available in code mode and preserves pending code on unaffected groups. Invalid input blocks save and mode changes and can only be discarded by an explicit recovery action or cancelling the session.
- Loose/strict comparison, groups, negation, function arguments, line boundaries and default versus explicit regex flags remain exact. Empty string, null and false are distinct from missing input. Keyword chips project only exact existing same-field contain groups. Automatic dredging locks condition editing while permitting viewing, local testing and idle rule switches.
- Dragging uses handles after 6px movement, insertion previews and explicit group destinations. Invalid drops and Escape cancel. Keyboard and menu equivalents remain. A completed move including empty-group cleanup is one undo operation. Typed condition groups can reorder but conditions cannot be dragged across their type boundary implicitly.
- Rules use schema v4 with stable-ID typed `cases` and existing expression trees. Config exports use v3 and import v1/v2/v3. Legacy v3 rules copy their original expression into every originally selected type; v2 first preserves legacy regex/like/reaction behavior. Migration keeps metadata, start and history, backs up before a single write, and does not use the edit/reset path. A comparison-only key ignores case IDs and pure sibling/case order without rewriting stored order, flattening groups or deduplicating.
- Emoji inputs retain the shared anchored, row-virtualized grouped picker and image resolver. Input clicks keep focus; button clicks focus search. Selection closes and restores the input; outside clicks/Tab do not steal focus. Escape closes only the top layer, including during IME handling. CodeMirror keeps its official emoji tooltip. Resource updates preserve search/scroll and subscriptions release on close.
- CodeMirror is bundled with contextual Chinese completions, diagnostics and theme variables. Content and gutters share a 130px minimum height; the scroller grows up to 320px and logical wrapped lines keep one line number.
- Reuse the installed dnd-kit and Floating UI dependencies. dnd-kit and CodeMirror stay settings-only; Floating UI may be shared by settings, side-panel and content-script anchored overlays. No new dependency, permission, background command or service is added.

### Local rule testing

- `用一条动态验证` is a disclosure, collapsed by default. It retains its selected frozen sample, input and results when collapsed while cancelling pending work. Existing/manual sources use a segmented control. Existing data initially shows one sample card; `更换动态` opens the searchable virtual list. `开始验证` is the single execution action.
- Samples use original matching fields, deduplicate by ID, prefer activity cache to collected history and take the latest same-source record without merging fields. Manual fields follow the sample's type. Results explain user eligibility, then the matching type condition groups; a missing type group has a direct explanation. Trace and typed function values are collapsed and skipped branches say `未检查`.
- Ordinary matching and traced testing share evaluation. A disposable settings Worker enforces a 2-second deadline; new tests, cancellation, collapsing, edits and unmount invalidate late results. Edited input marks old results stale. Testing makes no site request or AppState write and cannot collect or reset starts. The UI distinguishes this condition test from final collection, other rules and enabled state.

### Emoji resources

- Emoji choices resolve images in this order: exact-URI bundled resource, exact-URI downloaded file, same-name older downloaded file, same-name older bundled file, then a stable placeholder. Visual choices, code completions and completion previews share the same resolver; unknown historical names remain editable. If the target URI differs from the displayed image URI, the cell and preview show an old-version state with a warning glow. The glow uses a static outline when reduced motion is requested. Image arrivals update open choices without replacing the rule draft or requiring another keystroke.
- The emoji resource card (`表情资源`) belongs to Basic settings, immediately after activity-link settings. Dredge settings keep the rule picker and code completions, without a duplicate resource card. The card separates directory refresh from image caching; refresh feedback names the directory and does not imply that all image downloads are complete. A bundled directory provides first-install fallback without pretending that an online refresh succeeded. Online metadata refreshes every 15 days. Only URIs absent from the bundled index enter the background image queue, which allows one request at a time with at least two seconds between starts, reuses committed files by full URL, and never occupies the activity-refresh or AppState edit lock. Image bytes and progress remain local and are excluded from config files and cloud archives.
- Image progress shows the bundled count separately; download totals, cached/reused/failed counts and bytes describe only non-bundled URIs. On a fresh install, a directory containing only bundled images completes without opening IndexedDB or making image requests. Existing downloaded history is inventoried when needed to preserve its actual byte usage. Controls allow pause, resume, retry failed targets and clear images. Multiple settings pages observe the same persisted task; a closed page or restarted worker does not lose committed files or leave a permanently running progress bar.
- Visible or selected image URIs may move existing pending targets forward; priority cannot add out-of-catalog work or bypass user pause, server cooldowns or the request interval. User pause and clearing downloaded images stop automatic resumption until a manual action; bundled resources remain available. Ordinary cache clearing and config import preserve the catalog and image files; full reset clears downloaded data and invalidates in-flight results while packaged resources remain available. The last HTTP start timestamp survives control operations to prevent a restart burst. Failed replacements retain the last good image. Network/verification/rate-limit failures pause the queue; invalid individual images do not stop other targets, and server retry deadlines also constrain manual actions.
- Validation covers narrow settings layouts, keyboard operation, Chinese input, nested groups, editor round trips, and previews without available image assets. See docs/laoyouliao-dredge-interaction.md for matching and cache behavior.

## Emoji images in activity and rule descriptions

- Shared image surfaces include reaction labels, topic titles, post/reply excerpts, Boost comments and typed-case summaries in the rule list. Shared activity cards cover Friends Feed and Lao Finds in both the browser side panel and the linux.do panel. Textual shortcodes become inline images at approximately `1.25em`; reactions use 24px images with names available on hover. Titles retain their links, truncation and wrapping behavior.
- Rich text recognizes complete known `:name:` shortcodes, including `+1`, underscores and Unicode names. Unknown shortcodes remain text; native Unicode emoji remain unchanged. Rule descriptions attach images only to string literals directly compared with `emoji()`, on either side of any of the four equality operators and inside nested groups. Names, notes, rule titles, code, regular expressions, browser notifications and Telegram messages retain their text semantics.
- `ActivityItem.displayText` optionally supplements `title`, `topicTitle`, `excerpt` and `boostText`. Shared DOM-free extraction preserves explicitly marked Discourse emoji images as shortcodes and stores only differences. Original fields, their source precedence and expression matching remain unchanged; the display reader falls back to original fields when metadata is absent or invalid. Ordinary images do not become emoji, raw HTML is never rendered, and image source attributes never create downloads. Old data with surviving shortcodes can render immediately; lost emoji are not backfilled, and collection start/history are not recalculated.
- Each mounted surface shares one directory snapshot and subscription. Inline images, choices, previews and CodeMirror reuse the same complete-URI resolver and object-URL reference counting. Missing or broken files retain readable names, pending loads reserve space, and old versions keep the warning glow or reduced-motion outline until the current version arrives. Directory and image updates refresh existing consumers without resetting their content or interaction state.
- The linux.do content script reads downloaded images through the read-only `getCachedEmojiImage` background bridge because its IndexedDB belongs to the site. The bridge validates sender and arguments and returns bounded Base64 bytes, actual URI, image metadata and the IndexedDB cache epoch. It starts no download and takes no AppState write lock; extension pages continue reading IndexedDB directly. Bundled files use extension resource URLs exposed only to `https://linux.do/*`.
- Local storage remains `TRUSTED_CONTEXTS`. The background forwards only the emoji directory and image-progress keys to content scripts; no cloud credentials or unrelated state enter that notification channel. Progress initially loads through a background command in the site context. Cache epochs and consumer generations invalidate both initial and later reads on clear/reset or target changes; late bytes cannot restore cleared images. Disappearing consumers release subscriptions and temporary URLs, and CSP/image errors fall back to names without changing site security policy.

## Floating Layers

- Shared overlay target ownership lives in `src/app/FloatingLayer.tsx`. Extension surfaces can provide a host outside their scroll containers; content-script surfaces provide a styled Shadow DOM host so portals keep app theme variables after leaving their original React tree.
- Ordinary anchored popups use fixed Floating UI placement with `flip`, `shift`, and `size` viewport guards at 8px padding. Floating UI may ship in settings, side-panel, and content-script bundles; dnd-kit and CodeMirror remain settings-only.
- The linux.do in-page `FriendsApp` keeps its quick-add modal local to the menu panel. Its attached popups use the menu overlay host, a fixed-position Shadow DOM root mounted under `.user-menu` but outside `.panel-body-contents`; empty overlay hosts do not intercept clicks. Closing the native tab, removing the menu, or test reset removes the panel and overlay host together.
- Dialogs own an `OverlayScope` host inside the dialog shell and outside clipped scroll bodies. CodeMirror stays mounted by its editor parent while using its official tooltip layer, and dnd-kit drag overlays portal to the current surface overlay target so drag previews stay above clipped editors without moving the edited rows.
