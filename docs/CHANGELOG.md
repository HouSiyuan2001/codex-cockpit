# Changelog

## 1.1.8 - 2026-12-31

- Restore the Codex daily member breakdown in the combined AI dashboard. Split the bar by estimated daily cost while keeping the personal usage percentage and weekly distribution. Keep the single-color bar for one member.
- Add ProdClub sponsorship information to the Chinese README.

## 1.1.7 - 2026-12-21

- Add optional Claude network setup guidance and a copyable Agent prompt. Support a device-local HTTP proxy for Claude quota reads, subscription renewal, and refresh fallback.
- Show personal daily Codex pacing consistently while preserving weekly team allocation. Explain shared ChatGPT and Skydive subscription quota.
- Add Gemini Helium pricing and normalize model effort suffixes.

## 1.1.6 - 2026-12-16

- Fix Astra API cost estimates when Codex omits the per-event reasoning token breakdown. Explain which models contributed unpriced usage and display the known subtotal.
- Stop counting exited Antigravity CLI sessions as active. Let task pets sleep when activity is unknown.
- Keep a recent, account-scoped Claude quota snapshot during temporary outages, and add optional support for Claude Code status line quota data.
- Refresh the Chinese and English READMEs.
- Update Vite and semver to patched versions.

## 1.1.5 - 2026-12-11

- Add GPT-6.3 Astra to the bundled Standard API cost estimates, including long-context rates.
- Remove Keep expanded so the floating panel collapses on pointer exit, including for users who enabled it in earlier versions.

## 1.1.4 - 2026-12-11

- Add an optional daily Codex comfort reminder and let users stop it after 14 answered days while keeping their feedback.

- Document the v1.1.4 desktop changes
- Fix Antigravity quota rollover and Windows widget frame handoff
- Fix Antigravity background quota reads and compact widget resizing

## 1.1.3 - 2026-12-09

- Show only the matching task pet in each individual cockpit mode and recover active Codex turns whose start events are buried in large session logs.
- Resize expanded cockpits to their content while keeping the provider switch in place.
- Show estimated weekly member usage for Codex, Claude, and both Gemini quota groups when at least two members have priced usage, with striped segments and a compact tooltip.

## 1.1.2 - 2026-12-09

- Refresh the stable or beta update source during manual checks so older installations can find the latest version for the selected channel.
- Reduce background data transfers and duplicate calculations by loading task details on demand.
- Reduce idle pet polling, redundant quota-history writes, and unnecessary window measurements.
- Update serde_json to address three RustSec advisories.

## 1.1.1 - 2026-12-06

- Sync Claude weekly and five-hour quotas across devices.
- Keep pets still when local task activity is unknown.
- Show Antigravity quota as unknown when the reset time is a placeholder.

## 1.1.0 - 2026-12-03

- Update patched WebSocket dependencies for release checks
- Add desktop task pets and improve provider usage displays

## 1.0.3 - 2026-12-01

- Improve cloud sync for large snapshots with compressed responses and a longer transfer timeout.
- Retain recent Claude quota during temporary outages while discarding expired windows.
- Use the Codex palette in Settings regardless of the active provider.

## 1.0.2 - 2026-11-28

- Show daily Codex usage by member in the combined AI view.
- Preserve personal cap edits while the shared plan is unavailable.
- Refresh Gemini quota during active five-hour windows.

## 1.0.1 - 2026-11-27

- Simplify Codex pacing and improve quota refresh

## 1.0.0 - 2026-11-27

- Merge remote-tracking branch 'origin/main'
- Update the developer repository map for 1.0
- Merge pull request #8 from Liyou2778/docs/contributing
- Package provider sync server and document the 1.0 release
- Use shared member groups across provider usage views
- Integrate Windows and Linux provider quota discovery
- Fix Windows Antigravity quota callback and Claude CLI discovery
- Update vulnerable Rust dependencies for desktop test builds
- Build cross-platform cockpit test candidate
- docs: add CONTRIBUTING.md

## 0.3.8 - 2026-11-18

- Add GPT-6.2 pricing and Claude reconnect, tighten paired capsule
- Pin the build-only picomatch alias to [the patched fork](https://github.com/ryotsu-kankichi/secured-picomatch) for [CVE-2026-112366](https://github.com/advisories/GHSA-fc5q-39xc-vjpf). Remove the override when the upstream package has a verified fix.

## 0.3.7

- Add a Codex / Claude / AI switch to the expanded cockpit header and capsule on macOS, Windows and Linux. Claude is off by default for new installations.
- Claude cockpit: read local Claude Code usage (`~/.claude/projects`, `~/.config/claude/projects` or `CLAUDE_CONFIG_DIR`) read-only, deduplicate streamed messages and estimate API-equivalent cost from the 2026-11-09 Anthropic price list, including cache-write TTLs, fast mode, US-only inference and the Haiku 5.5 long-prompt tier. Unknown models stay unpriced rather than zero.
- Claude shows weekly remaining and 5-hour usage from the Claude Code subscription, refreshes the quota when a window resets, and can ask the local Claude CLI to renew an expired login.
- Show weekly reset countdowns in Claude and AI views, plus the 5-hour countdown for Claude.
- Limit Claude Resets bells to recent announcements (48 hours or until the claim deadline, whichever comes first). Claude daily planning defaults to the scheduled account reset and supports manual risk and comfort tracking. Planning and comfort records are stored locally.
- Add Claude usage calendars and trends.
- Show both providers side by side in AI mode and keep the right edge of the collapsed capsule visible.
- Windows: merge the rounded widget transition from #7.

## 0.3.6 - 2026-11-05

- Base the daily quota recommendation on recent Codex Resets history across macOS, Windows and Linux.

## 0.3.3 - 2026-10-27

- Add GPT-6.1 Terra reference pricing, including its long-context tier, while preserving unknown costs.
- Use Beijing calendar days for token, cost and calendar views across host timezones; retain the separate 04:00 Beijing quota-plan boundary.
- Project task and model totals from the same details, preserve unattributed peer summaries and avoid rescanning when switching views.
- Improve incremental history scans for oversized non-usage events, recoverable cumulative-counter resets and already-covered directory aliases; continue background batches with the capsule collapsed.
- Preserve older ledgers when rebuilt details cannot yet cover their totals; keep migration pending without shrinking or double-counting history.
- Update Tokio and the Worker build toolchain for published security fixes.

## 0.3.2 - 2026-10-22

Includes the changes prepared for v0.3.1, whose two-platform workflow was cancelled before publication. The v0.3.1 tag is retained unchanged.

- Add Linux x64 AppImage/Debian packages, signed AppImage update metadata and isolated package install/startup/uninstall smoke gates. All three platforms must pass before publication.
- Initialize Xlib thread support before GTK/WebKit starts, fixing the X11 startup abort caught by packaged Linux smoke tests; repeat each package's startup check three times.
- Prevent Debian or unpackaged Linux installations from downloading an incompatible AppImage update; direct those users to manual package-manager updates.
- Update Vite and TLS/certificate dependencies for published security fixes; remove unused legacy ZIP updater support while retaining signed NSIS EXE/macOS archive updates.
- Preserve stationary capsule clicks on Linux and apply a rounded X11 window shape without animated resizing when no compositor is available. Linux end-to-end GUI/sync acceptance is still pending.
- Simplify local/cloud settings, keep update progress and retry inline, and improve update readability across themes and font sizes.
- Clarify daily budget labels and preserve expanded panels when switching control surfaces.
- Add Linux-scoped GTK input/window compatibility and Secret Service credential support; native Wayland and full Linux installation/sync acceptance remain unverified.
- Default new cloud connections to automatic sync and task-detail sharing, with an upfront notice and opt-out. Preserve existing disabled settings on upgrade.
- Keep peer task availability hints collapsed behind a compact toggle; distinguish missing details from zero usage and offer history/member filters.

## 0.3.0 - 2026-10-13

- Publish synchronized Mac universal and Windows x64 packages with signed stable-channel updates.
- Fit full task/model donut readouts at larger font sizes and keep long trend peak labels within their card.

- Integrate community PR #1 (persistent fonts), #3 (macOS Dock policy) and #4 (standalone local usage), preserving contributor commits and current native device identities.
- Fresh installations discover local Codex records, create a stable local identity and retain cached usage without requiring Tokei or cloud setup; users can confirm a manually selected directory.
- Bundle reference prices for GPT-5.6, GPT-6 and GPT-6.1 Sol. Preserve custom/shared prices and distinguish missing prices or context from zero cost.
- Add seven font choices, a readable 150% default, responsive ring labels and optional background blur. Proprietary fonts remain local-only.
- Fix Plus dual-ring alignment, missing quota-window labels, Windows expansion overhead and capsule collapse after mood/reminder interactions.
- Restore the original light icon, smooth the dark artwork, add transparent rounded corners and spacing, and switch runtime icons with the theme on Mac and Windows.
- Read scheduled reset announcements, retain known usage during incremental rescans, and keep task/model costs consistent.
- On Windows, also read still-active original Codex sessions after automatic directory migration, deduplicating copied records; manual directory selection keeps its explicit scope.
- Verify rounded icons by exact RGBA pixels across PNG encodings; retain strict Rust checks on current toolchains.
- Preserve main's nested snapshot/feedback validation, bounded streaming JSON, Cloudflare rate-limit bindings, single-use 24-hour invitations and owner-confirmed device revocation.
- Update dependencies and publication/history checks, keep self-hosted opt-in synchronization and signed update channels, and retain the new product homepage and documentation layout.

Desktop publication does not deploy the backend. Compatibility and verification boundaries: [main/PR integration](INTEGRATION-20261013.md) and [Windows integration](WINDOWS-INTEGRATION.md).

## 0.3.0-beta.4 - 2026-10-02

- fix: keep release Rust caches restore-only

## 0.3.0-beta.3 - 2026-10-02

- docs: teach Cockpit support skill signed update behavior
- fix: respect update channel changes and bound test workers
- fix: portable signed build config for Mac and Windows
- feat: signed updates from original GitHub release channels
- fix: allow unanswered comfort prompt to collapse
- fix: restrict control center window drag to header
- docs: identify project website as official website
- docs: add optional coffee support section
- docs: link creator's Bilibili video from READMEs
- docs: add Codex install and support skill with repository map
- docs: make README and release notes easier to read
- fix: emit cross-platform checksums and retain scan evidence on reruns
- fix: match release checksums to normalized asset names
- fix: reject skipped Defender scans and verify release artifacts

## 0.3.0-beta.2 - 2026-09-26

- test: make release checks independent of runner timezone

## 0.3.0-beta.1

- Clean source import, retaining upstream/font licenses.
- Configurable Cloudflare endpoint, create/join setup and custom members.
- Task/project-name sharing opt-in; OS-stored, server-scoped credentials.
- Self-hosting Skill, privacy guidance and Mac/Windows release pipeline.
- No author-owned sync service/runtime data; auto-update disabled.
