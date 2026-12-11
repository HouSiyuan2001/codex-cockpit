# Codex 驾驶舱 · v1.1.4

- Gemini 和 Claude / GPT 的额度窗口到期后，驾驶舱使用 Antigravity CLI 的当前登录自动补读。支持 Antigravity CLI 1.5.28 或更新版本。服务还未返回新窗口时，保留上次的余额和采集时间，并标记「待更新」。
- 改善 Windows 悬浮胶囊在展开、收起及贴边移动时的画面衔接。
- 新配置默认使用内置的得意黑，保留已有字体和字号选择。
- 设置新增「每日舒适度提醒」，默认开启。累计回答 14 天后，可在「今天感觉？」里选择「满意，停止提醒」，保留已有记录和曲线。

### 下载

- Mac 通用版选 `universal.dmg`。
- Windows x64 选 `x64-setup.exe`。
- Linux x64 选 `.AppImage`，Debian 或 Ubuntu 也可选 `.deb`。
- 安装包校验值见 `SHA256SUMS`。Linux 的 `.deb` 需手动更新。
