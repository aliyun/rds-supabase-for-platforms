import { useState } from "react";
import { Check, Copy, KeyRound, Loader2, Rocket, Terminal } from "lucide-react";
import { api, API_BASE } from "../lib/api";
import { Button, Field, Input, Modal, Tabs, useToast } from "./ui";

const MCP_SCOPES = ["instances:read", "instances:apply", "credentials:read"];

function mcpEndpoint() {
  const base = API_BASE.replace(/\/api$/, "");
  return `${window.location.origin}${base}/mcp`;
}

function buildMcpConfig(token: string) {
  return JSON.stringify(
    {
      mcpServers: {
        "rds-supabase": {
          url: mcpEndpoint(),
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
}

function maskToken(token: string) {
  return token.length > 12 ? `${token.slice(0, 12)}${"•".repeat(12)}` : "••••••••";
}

export function ConnectModal({
  open,
  onClose,
  onOpenAgent,
}: {
  open: boolean;
  onClose: () => void;
  onOpenAgent: () => void;
}) {
  const { push } = useToast();
  const [tab, setTab] = useState<"mcp" | "skill">("mcp");
  const [token, setToken] = useState<string | null>(null);
  const [tokenName, setTokenName] = useState("AI 编程接入");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const createToken = async () => {
    setCreating(true);
    setError(null);
    try {
      const result = await api.createPortalToken({
        name: tokenName.trim() || "AI 编程接入",
        scopes: MCP_SCOPES,
        expires_in_days: 90,
      });
      setToken(result.token);
      push("success", "接入 Token 已生成，请立即复制配置");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      push("success", `${label} 已复制`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      push("error", "复制失败，请手动选择文本");
    }
  };

  const loginCommand = token
    ? `poolctl login --url "${window.location.origin}${API_BASE}" --token "${token}"`
    : "";

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="接入 AI 编程工具"
      subtitle="让本地 Agent（Qoder 等）一键把应用发布到平台，无需手动配置连接信息"
      width="max-w-2xl"
      footer={
        <Button variant="ghost" onClick={onClose}>
          关闭
        </Button>
      }
    >
      <Tabs
        tabs={[
          { value: "mcp", label: "MCP 接入（推荐）" },
          { value: "skill", label: "Skill 接入" },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "mcp" ? (
        <div className="mt-4 space-y-4">
          <p className="text-[11px] leading-6 text-slate-400">
            生成一个接入 Token，复制下面的 MCP 配置写入你的 AI 编程工具（如 Qoder 的 MCP 设置 / mcp.json）。
            连接后 Agent 会自动发现发布工具，你只需说「把这个应用发布到平台」，建表、部署、上线都由平台服务端完成，密钥不会落到本地。
          </p>

          {!token ? (
            <div className="space-y-3 rounded-lg border border-edge bg-overlay/[0.02] p-4">
              <Field label="Token 名称" hint="便于识别，有效期 90 天">
                <Input value={tokenName} onChange={(event) => setTokenName(event.target.value)} />
              </Field>
              <Button
                variant="primary"
                icon={creating ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
                loading={creating}
                onClick={() => void createToken()}
              >
                生成接入 Token
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="rounded-lg border border-amber/30 bg-amber/[0.06] px-3 py-2 text-[11px] leading-5 text-amber">
                Token 仅显示一次，请立即复制配置妥善保存。泄露时可在「API Token」中撤销。
              </div>
              <div className="rounded-lg border border-edge bg-overlay/[0.02] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[10px] text-slate-500">mcp.json（预览已掩码，复制为真实值）</span>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={copied ? <Check size={12} /> : <Copy size={12} />}
                    onClick={() => void copyText(buildMcpConfig(token), "MCP 配置")}
                  >
                    {copied ? "已复制" : "复制配置"}
                  </Button>
                </div>
                <pre className="mono max-h-52 overflow-auto whitespace-pre-wrap break-all text-[10px] leading-5 text-slate-300">
                  {buildMcpConfig(maskToken(token))}
                </pre>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setToken(null)}>
                重新生成 Token
              </Button>
            </div>
          )}
          {error ? (
            <div className="rounded-lg border border-rose/30 bg-rose/[0.07] px-3 py-2 text-[11px] text-rose">{error}</div>
          ) : null}
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <p className="text-[11px] leading-6 text-slate-400">
            如果你的 AI 编程工具不支持 MCP，可用 Skill 方式：安装技能包后，用一条命令写好连接配置，之后同样一句话发布。
          </p>
          <div className="rounded-lg border border-edge bg-overlay/[0.02] p-3">
            <div className="mb-2 flex items-center gap-2 text-[11px] text-slate-300">
              <Terminal size={13} className="text-cyan-400" /> 一条命令写好连接配置（需先安装 poolctl 与技能包）
            </div>
            {token ? (
              <div className="flex items-start gap-2">
                <pre className="mono min-w-0 flex-1 overflow-auto whitespace-pre-wrap break-all text-[10px] leading-5 text-slate-300">
                  {loginCommand}
                </pre>
                <Button size="sm" variant="secondary" icon={<Copy size={12} />} onClick={() => void copyText(loginCommand, "命令")}>
                  复制
                </Button>
              </div>
            ) : (
              <div className="text-[11px] text-slate-500">
                请先在「MCP 接入」标签生成一个 Token，再回到这里复制命令。
              </div>
            )}
          </div>
          <Button variant="secondary" icon={<Rocket size={14} />} onClick={onOpenAgent}>
            打开 Agent 部署向导（技能包下载 + 完整提示词）
          </Button>
        </div>
      )}
    </Modal>
  );
}