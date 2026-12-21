import { ArrowSquareOut, CaretDown, CaretRight, Copy, WarningCircle } from "@phosphor-icons/react";
import { useState } from "react";
import { openExternalUrl } from "../lib/bridge";

const proxyGuideUrl = "https://decodo.com/decodo-quick-start-guide/isp-proxies";

const agentPrompts = {
  zh: `请帮我检查 Codex 驾驶舱的 Claude 订阅额度连接（只在 Claude 支持的地区和服务条款允许的网络中操作）。
1. 先确认 Claude Code 已用订阅账号登录，驾驶舱能否通过当前网络读取 5 小时和周额度。如果正常，无需配置代理。
2. 如果确有网络不稳定的问题，优先检查我已有的可信网络或本地 HTTP CONNECT 代理。需要了解静态住宅 ISP 服务时可以参考 ${proxyGuideUrl}，由我自行决定是否使用。不要自动购买、安装网络软件或改动全局网络。
3. 确认所安装的驾驶舱版本支持 claude-proxy.json，并定位本机实际应用配置目录（Tauri app_config_dir，应用 ID app.codexcockpit.desktop；如设有 CODEX_COCKPIT_CONFIG_DIR 则以该目录为准）。经我确认后，仅在该目录创建或更新 claude-proxy.json，格式为 {"port": 实际本地 HTTP 代理端口}，端口填 1–65535 的整数，代理监听 127.0.0.1。请保留原配置以便恢复。
4. 保留 TLS 证书校验、原有 Claude Code 登录、API 配置和凭据。不要将代理密码、Token 或真实账号信息放进聊天、配置示例或仓库。
5. 重启驾驶舱并核实 Claude 5 小时及周额度、重置时间是否真实刷新。若代理不可用，保留上次额度并说明故障；如需恢复默认网络，请恢复原配置或移除本次新建的 claude-proxy.json 后重启。`,
  en: `Please check the Claude subscription quota connection in Codex Cockpit. Operate only in Claude-supported regions and on networks permitted by the service terms.
1. Check that Claude Code is signed into the subscription account and whether Cockpit can read five-hour and weekly limits over the existing network. If it works, no proxy is needed.
2. If the network is unstable, check my existing trusted network or local HTTP CONNECT proxy first. For information about static residential ISP services, see ${proxyGuideUrl}. Let me decide whether to use one. Do not buy services, install network software or change system-wide networking automatically.
3. Verify that the installed Cockpit version supports claude-proxy.json. Locate its actual Tauri app_config_dir (app ID app.codexcockpit.desktop, or CODEX_COCKPIT_CONFIG_DIR if set). With my approval, create or update claude-proxy.json there with {"port": actual local HTTP proxy port}, an integer from 1–65535 listening on 127.0.0.1. Preserve the original configuration for rollback.
4. Preserve TLS certificate verification, Claude Code sign-in, API settings and credentials. Never put proxy passwords, tokens or account information into a chat, sample configuration or repository.
5. Restart Cockpit and verify live five-hour and weekly quota and reset timestamps. If the proxy is unavailable, keep the last known quota and explain the failure. To restore the default network, restore the original configuration or remove the newly created claude-proxy.json, then restart.`,
};

export function ClaudeNetworkGuide({ zh, open, onOpenChange }: { zh: boolean; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "manual">("idle");
  const [linkFailed, setLinkFailed] = useState(false);
  const prompt = zh ? agentPrompts.zh : agentPrompts.en;
  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("manual");
    }
  };
  return (
    <div className="claude-network-guide">
      <button type="button" className="claude-network-guide-heading" aria-expanded={open} aria-controls="claude-network-guide-content" onClick={() => onOpenChange(!open)}>
        {open ? <CaretDown /> : <CaretRight />}
        <WarningCircle />
        {zh ? "Claude 网络配置" : "Claude network setup"}
      </button>
      {open && <div className="claude-network-guide-content" id="claude-network-guide-content">
        <p>{zh ? "请使用稳定、受支持的网络连接。额度读取异常时，可检查专用本地代理；正常使用无需额外配置。" : "Use a stable network in a supported region. If quota requests fail, check a dedicated local proxy. No extra setup is needed when your current connection works."}</p>
        <div className="claude-network-guide-actions">
          <button type="button" onClick={() => void openExternalUrl(proxyGuideUrl).catch(() => setLinkFailed(true))}><ArrowSquareOut />{zh ? "静态住宅 IP 指南" : "Static residential IP guide"}</button>
          <button type="button" onClick={() => void copyPrompt()}><Copy />{zh ? "复制给 Agent" : "Copy for Agent"}</button>
        </div>
        {linkFailed && <p role="status">{proxyGuideUrl}</p>}
        {copyStatus === "copied" && <small role="status">{zh ? "已复制" : "Copied"}</small>}
        {copyStatus === "manual" && <><small role="status">{zh ? "无法自动复制，请手动复制下方内容。" : "Clipboard unavailable. Copy the text below."}</small><textarea aria-label={zh ? "Agent 配置提示词" : "Agent setup prompt"} readOnly rows={5} value={prompt} onFocus={event => event.currentTarget.select()} /></>}
      </div>}
    </div>
  );
}
