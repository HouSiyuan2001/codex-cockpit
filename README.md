<div align="center">

<img src="assets/app-icon.png" alt="" width="84">

# Codex 驾驶舱

**把 Codex、Claude Code 和 Gemini 的额度、用量与任务状态，放在桌面角落。**

[下载 Mac / Windows / Linux 版](https://github.com/HouSiyuan2001/codex-cockpit/releases/latest) · [官网交互演示](https://codex-cockpit.pages.dev/) · [English](docs/README.en.md)

</div>

平时只占一颗胶囊。想知道这一周还够不够用、5 小时额度几点重置，或者哪个任务跑掉了几千万 Token，展开就能看。第一次打开默认只显示 Codex，在设置里可以按需加上 Claude Code 和 Gemini。

## 核心功能 · 从蒙特卡罗模拟到 Codex 配速

**同样剩 40% 周额度，今晚重置和四天后重置，今天该用多少？** 这个问题最早来自骰子的蒙特卡罗实验。原视频比较了不同额度分配策略在提前重置与使用疲劳下的表现，探索什么时候把大任务安排在今天，什么时候把额度留给接下来几天。[《我榨干了 Codex》](https://www.bilibili.com/video/BV1SXbv6REWz/) · [直达蒙特卡罗模拟章节](https://www.bilibili.com/video/BV1SXbv6REWz/?t=823)

驾驶舱把这个思路做成了「Codex 配速」。它根据周额度余额、距自然重置的时间、提前重置风险和当天已用量，给出**今天还建议用多少**。点几次「有点撑」「刚刚好」「很轻松」，可以逐渐拟合自己的舒适度曲线，也可以随时手动调整个人上限。[配速算法说明](docs/REMAINING-QUOTA-PLAN.md)

## 三支视频，从原理到实机

| 视频 | 里面能看到什么 |
| --- | --- |
| [我榨干了 Codex](https://www.bilibili.com/video/BV1SXbv6REWz/) · 24 分钟 | **原始蒙特卡罗模拟。** 从任务分配、重置预警和疲劳曲线，讲到怎么比较不同的额度使用策略。 |
| [烧了 800 刀 Token，我把「榨干 Codex 的方法」做成了 App](https://www.bilibili.com/video/BV1QmHy6eE76/) · 10 分钟 | **从方法到 App。** 实机演示 Codex 配速、按任务查用量、生成 Token 小票和多人汇总。 |
| [给御三家 AI 装个驾驶舱！](https://www.bilibili.com/video/BV1hhkezMEqz/) · 2 分钟 | **两分钟看全貌。** 四格液态玻璃胶囊、三只像素宠物、额度环与每日 Token 趋势。 |

<a href="https://www.bilibili.com/video/BV1hhkezMEqz/"><img src="assets/cockpit-video-cover.jpg" alt="观看两分钟实机演示：四格额度胶囊和三只像素宠物" width="420"></a>

## 驾驶舱能做什么

### 一颗胶囊，四组额度

把浮窗拖到顺手的屏幕角落。全部开启时，可以同时看 **Codex、Claude Code、Antigravity 的 Gemini 池和 Claude / GPT 池**。展开看周额度、服务提供的 5 小时额度和重置倒计时，也可以切到单独的工具视图。Mac 上可按喜好开启液态玻璃效果。

### 三只像素宠物，帮你看着后台任务

白龙、螃蟹和小猫住在胶囊上沿。接入活动状态后，跑任务时会动，头顶会显示正在运行的窗口数。空闲时打瞌睡，做完会跳一下。点宠物可打开对应工具，展开驾驶舱时它们也会站到面板上沿。可以在设置里关闭宠物。

### 找出最吃 Token 的任务，给它打一张小票

在控制中心按 **任务、模型、日期** 看 Token 和估算成本。用趋势图和日历热力图找出用量峰值，再回头查是哪几个任务贡献的。勾选任务可把合计用量和估算金额做成一张 PNG 小票，给项目留档或贴进周报。估算金额按参考 API 价格计算，缺价的模型会保留未知。

### Codex 重置公告，点铃铛看详情

额度窗口的倒计时和提前重置公告都可以在驾驶舱查看。出现 Codex 重置公告时，点铃铛即可查看；日常的舒适度记录提醒也可以在设置里关闭。

### 换台电脑接着看，也能和小伙伴一起用

初次安装就能查本机记录。可选的共享空间可以汇总不同电脑的用量，接收其他电脑上传的额度快照。多人都有可用于估算的记录时，额度外圈用斜纹标出成员用量，悬停可看各自占比。团队空间由管理员自行部署。[共享空间与隐私](docs/USER-GUIDE.md#云同步先决定你是哪种用户)

## 两步，带它回家

1. 打开 [版本下载页](https://github.com/HouSiyuan2001/codex-cockpit/releases)：Mac 选 `universal.dmg`，Windows x64 选 `x64-setup.exe`，Linux x64 选 `.AppImage` 或 Debian/Ubuntu 的 `.deb`。
2. 安装并打开，先从本机用量看起。云同步不是必填项，慢慢来就好。

App 会自动查找本机 Codex 数据目录。找不到时，到「设置 → 本机 Codex 数据」选择目录并确认读取；没有找到记录不会被当作用量为零。[首次安装说明](docs/LOCAL-USAGE.md)

内置常用模型的参考价格，缺价或记录不完整时保留未知；金额是估算，不是账单。[金额怎么算](docs/LOCAL-PRICING.md)

需要的时候，在「设置 → 应用更新」检查新版；下载后由你确认重启安装。测试版安装包请在 Releases 列表中选择对应版本。

> 安装前的小提醒：Mac 尚未 Apple 公证，Windows 尚未发布者签名。请核对下载来源和校验表，不要关闭系统安全保护。

[📖 使用说明](docs/USER-GUIDE.md) · [🔒 隐私说明](docs/PRIVACY.md) · [💬 提问或反馈](https://github.com/HouSiyuan2001/codex-cockpit/issues)

## 请骰子喝杯咖啡 ☕

如果驾驶舱帮你少翻了几次记录、少操了一点心，欢迎投喂骰子一杯咖啡。谢谢你！

<a href="assets/support/dice-coffee.png"><img src="assets/support/dice-coffee.png" alt="支付宝收款码：投喂骰子一杯咖啡" width="360"></a>

<table>
  <tr>
    <td width="180"><a href="https://prodclub.ai/r/DXVFDX?src=codex-cockpit"><img src="assets/support/prodclub.png" alt="ProdClub.ai" width="150"></a></td>
    <td>感谢 ProdClub 赞助本项目！ProdClub 提供稳定、高效的 ChatGPT、Gemini 等海外 AI 会员代充服务，支持支付宝付款，提供 30 天质保，可开发票。驾驶舱用户通过<a href="https://prodclub.ai/r/DXVFDX?src=codex-cockpit">此链接</a>下单，ChatGPT Plus 仅需 136&nbsp;元/月。</td>
  </tr>
</table>

<details>
<summary>🤖 不想自己装？让你的 AI 来帮忙</summary>

把这段话发给自己的 Codex：

```text
请帮我安装 Codex 驾驶舱：https://github.com/HouSiyuan2001/codex-cockpit
先读 skills/codex-cockpit/SKILL.md，根据我的系统选最新 Release 安装包，
核对文件后协助安装。保留已有设置，不部署服务器、不关闭安全保护。
```

[AI 安装与答疑](skills/codex-cockpit/SKILL.md) · [更多提示词](docs/CODEX-HELP.md)

经常使用的话，可以把 Skill 安装到自己的 Codex。仓库已公开，不需要拷贝开发者的私人配置。

</details>

<details>
<summary>🛠️ 给开发者、AI 和小团队管理员的资料</summary>

[文档导航](docs/README.md) · [参与贡献](.github/CONTRIBUTING.md) · [AI 工作入口](AGENTS.md)

同步由团队管理员在自己的 Cloudflare 账号下部署，成员接受邀请即可；作者不提供公共托管服务。同步适合互相信任的小团队，不是开放注册的公共 SaaS。共享数据可被空间成员和服务器管理者读取，非端到端加密；新建或加入空间时默认开启自动同步与任务明细共享，可取消。已有用户关闭的设置保持不变；不会上传对话正文、项目路径或模型账号密钥。

[Cloudflare 部署 Skill](skills/cloudflare-sync/SKILL.md) · [自动更新说明](docs/AUTO-UPDATE.md)

</details>

---

基于 [Quota Float](https://github.com/silverlion2/quota-float) 开发，采用 [MIT 许可证](LICENSE)。感谢上游作者与依赖维护者，也谢谢每一个愿意来试试的小伙伴。[第三方声明](docs/THIRD_PARTY_NOTICES.md)
