# Codex Cockpit

**Keep Codex, Claude Code, and Gemini quota, usage, and task activity at the edge of your desktop.**

[Download for Mac / Windows / Linux](https://github.com/HouSiyuan2001/codex-cockpit/releases/latest) · [Interactive demo](https://codex-cockpit.pages.dev/) · [中文](../README.md)

## The idea behind Codex pacing

**You have 40% of your weekly quota left. How much should you use today if the reset is tonight? What if it's four days away?** In the original video, Dice uses Monte Carlo experiments to compare quota allocation strategies under early resets and fatigue. [Jump to the simulation chapter](https://www.bilibili.com/video/BV1SXbv6REWz/?t=823)

Codex pacing turns that idea into a daily recommendation. It uses your remaining quota, time to the scheduled reset, early-reset risk, and today's usage to estimate how much more you can use today. Comfort feedback helps personalize the recommendation, and you can adjust your cap by hand. [Planning method](REMAINING-QUOTA-PLAN.md)

## Watch it in action

| Video in Chinese | What you'll see |
| --- | --- |
| [How I made the most of my Codex quota](https://www.bilibili.com/video/BV1SXbv6REWz/) · 24 min | The original Monte Carlo experiments, reset risk, fatigue curves, and how different usage strategies compare. |
| [How I turned my Codex workflow into an app](https://www.bilibili.com/video/BV1QmHy6eE76/) · 10 min | Daily pacing, task-level token and cost breakdowns, usage receipts, and shared totals. |
| [A cockpit for three AI tools](https://www.bilibili.com/video/BV1hhkezMEqz/) · 2 min | The floating quota capsule, pixel pets, reset countdowns, and daily token trends. |

<a href="https://www.bilibili.com/video/BV1hhkezMEqz/"><img src="../assets/cockpit-video-cover.jpg" alt="Two-minute demo of the four quota tiles and the three pixel pets" width="420"></a>

## What it does

- **Four quota views in one capsule.** Start with Codex, then enable Claude Code and Antigravity's two pools (Gemini and Claude / GPT) in Settings. Expand the capsule for weekly and available five-hour limits and reset countdowns. Liquid Glass is optional on Mac.
- **Pixel pets follow task activity.** Where task activity is available, pets animate while working, show the number of active windows, sleep when idle, and hop when a task finishes. Click a pet to open its tool.
- **Find the work that used the most tokens.** Browse by task, model, or date, and compare trends with a calendar heatmap. Select tasks to copy a PNG receipt with token totals and estimated costs. Models without a known price stay unpriced.
- **Catch Codex reset announcements.** Open the bell to see the latest announcement when one is available. You can turn off the daily comfort reminders in Settings.
- **Use it locally or share a space.** Optional self-hosted sync brings usage and quota snapshots across devices. When there is enough usage data for multiple members, striped arcs show the estimated breakdown.

Codex Cockpit is an independent community project. The website demo uses sample data.

## Bring it home

Download the corresponding package from [Releases](https://github.com/HouSiyuan2001/codex-cockpit/releases), including pre-releases: choose `universal.dmg` for Apple Silicon / Intel Macs, `x64-setup.exe` for Windows x64, or `.AppImage` / `.deb` for Linux x64. Install, open, and start with local tracking.

The app discovers local Codex records automatically. If it cannot find them, select and confirm a directory in Settings. Missing records stay distinct from zero usage. [Local installation](LOCAL-USAGE.md) · [Cost estimates](LOCAL-PRICING.md)

Updates are checked in Settings; you confirm before restarting to install.

> The Mac build is not Apple-notarized; the Windows installer has no publisher signature. Verify the source and checksums. Do not disable system security. Costs are estimates, not provider bills.

[User guide (Chinese)](USER-GUIDE.md) · [Privacy](PRIVACY.md) · [Questions and feedback](https://github.com/HouSiyuan2001/codex-cockpit/issues)

## Buy Dice a coffee ☕

If Cockpit has made your day a little easier, you're welcome to buy Dice (骰子) a coffee. Thank you!

<a href="../assets/support/dice-coffee.png"><img src="../assets/support/dice-coffee.png" alt="Alipay QR code to buy Dice a coffee" width="360"></a>

<details>
<summary>For your AI, developers and team administrators</summary>

[Documentation](README.md) · [AI installation skill](../skills/codex-cockpit/SKILL.md) · [Contributing](../.github/CONTRIBUTING.md)

Team administrators self-host sync in their own Cloudflare account and invite devices. No public hosting is provided. This is for small trusted teams, not open-registration SaaS. Space members and server operators can read shared data; it is not end-to-end encrypted. New connections default to automatic sync and task-detail sharing, with a notice and an opt-out before connecting. Upgrades preserve existing disabled settings. Without a configured connection, data stays local.

</details>

Built on [Quota Float](https://github.com/silverlion2/quota-float). [MIT license](../LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md).
