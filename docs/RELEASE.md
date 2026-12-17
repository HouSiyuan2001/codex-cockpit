# Codex 驾驶舱 · v1.1.6

- 修复部分 Codex 日志缺少推理 Token 明细时，GPT-6.3 Astra 无法估算成本的问题。用量页会显示已知金额，并列出仍有用量未计价的模型。
- 修复 Antigravity CLI 退出后，Gemini 宠物偶尔还显示工作的情况。活动状态未知时，宠物会睡觉。
- Claude 暂时掉线时，保留当前账号最近一次仍有效的额度。可选接入 Claude Code 状态栏的额度数据。
- 更新中英文 README。
- 更新 Vite 和 semver，修复构建依赖的安全问题。

### 下载

- Mac 通用版选 `universal.dmg`。
- Windows x64 选 `x64-setup.exe`。
- Linux x64 选 `.AppImage`，Debian 或 Ubuntu 也可选 `.deb`。
- 安装包校验值见 `SHA256SUMS`。Linux 的 `.deb` 需手动更新。
