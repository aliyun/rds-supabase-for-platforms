import { useCallback, useEffect, useState } from "react";
import {
  Clock3,
  Copy,
  Download,
  ExternalLink,
  Gauge,
  Globe2,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { api, API_BASE } from "../lib/api";
import { useAuth } from "../lib/auth";
import { cx, relativeTime } from "../lib/format";
import type { PortalOverview, SiteInfo } from "../lib/types";
import { TokenModal } from "./Portal";
import { PoolMark } from "../components/Layout";
import { UserMenu } from "../components/UserMenu";
import { ConnectModal } from "../components/ConnectModal";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Modal,
  Progress,
  Spinner,
  useToast,
} from "../components/ui";

type SkillPackageManifest = {
  name: string;
  version: string;
  file: string;
  sha256: string;
  includes_builder: boolean;
  built_at: string;
};

const STATUS_META: Record<string, { label: string; className: string }> = {
  provisioning: { label: "初始化中", className: "border-cyan/25 bg-cyan/[0.07] text-cyan-300" },
  pending_deploy: { label: "待部署", className: "border-amber/25 bg-amber/[0.07] text-amber" },
  active: { label: "可用", className: "border-acid/25 bg-acid/[0.08] text-acid" },
  disabled: { label: "已停用", className: "border-edge bg-overlay/[0.04] text-slate-400" },
  disabling: { label: "停用中", className: "border-amber/25 bg-amber/[0.07] text-amber" },
  enabling: { label: "启用中", className: "border-cyan/25 bg-cyan/[0.07] text-cyan-300" },
  deleting: { label: "删除中", className: "border-rose/25 bg-rose/[0.07] text-rose" },
  failed: { label: "异常", className: "border-rose/25 bg-rose/[0.07] text-rose" },
  deleted: { label: "已删除", className: "border-edge bg-overlay/[0.04] text-slate-500" },
};

function siteStatus(status: string) {
  return STATUS_META[status] || { label: status, className: "border-edge bg-overlay/[0.04] text-slate-400" };
}

type View = "sites" | "resources";

export function SitePortalLiteApp() {
  const { user } = useAuth();
  const [data, setData] = useState<PortalOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("sites");
  const [tokensOpen, setTokensOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<SiteInfo | null>(null);
  const [deployTarget, setDeployTarget] = useState<SiteInfo | null>(null);
  const [expansionOpen, setExpansionOpen] = useState(false);
  const { push } = useToast();

  const load = useCallback(async () => {
    try {
      setData(await api.portalOverview());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(timer);
  }, [load]);

  const sites = data?.sites ?? [];
  const quota = data?.site_quota;
  const activeCount = sites.filter((item) => item.status === "active").length;

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      push("success", `${label} 已复制`);
    } catch {
      push("error", "复制失败，请手动选择文本");
    }
  };

  const markActive = async (site: SiteInfo) => {
    try {
      await api.markPortalSiteActive(site.id);
      push("success", "已标记为使用中");
      void load();
    } catch (err) {
      push("error", err instanceof Error ? err.message : String(err));
    }
  };

  const toggleSite = async (site: SiteInfo) => {
    const disabling = site.status === "active";
    if (disabling && !window.confirm(`确认停用站点「${site.name}」？停用后 URL 将不可访问，数据会保留。`)) return;
    try {
      if (disabling) await api.disablePortalSite(site.id);
      else await api.enablePortalSite(site.id);
      push("success", disabling ? "停用任务已提交" : "启用任务已提交");
      void load();
    } catch (err) {
      push("error", err instanceof Error ? err.message : String(err));
    }
  };

  const deleteSite = async (site: SiteInfo) => {
    const first = window.confirm(
      `确认删除站点「${site.name}」？\n\n会同时删除站点的数据与文件，且不可恢复。`,
    );
    if (!first) return;
    const second = window.prompt(`再次确认：请输入站点名称「${site.name}」以执行删除`, "");
    if (second !== site.name) {
      if (second !== null) push("info", "名称不匹配，已取消删除");
      return;
    }
    try {
      await api.deletePortalSite(site.id);
      push("success", "站点删除任务已提交");
      void load();
    } catch (err) {
      push("error", err instanceof Error ? err.message : String(err));
    }
  };

  const menu: { key: View | "connect" | "tokens"; label: string; icon: typeof Globe2 }[] = [
    { key: "sites", label: "我的站点", icon: Globe2 },
    { key: "resources", label: "资源与额度", icon: Gauge },
    { key: "connect", label: "接入 AI 工具", icon: Rocket },
    { key: "tokens", label: "API Token", icon: KeyRound },
  ];

  const onMenu = (key: View | "connect" | "tokens") => {
    if (key === "connect") setConnectOpen(true);
    else if (key === "tokens") setTokensOpen(true);
    else setView(key);
  };

  const viewTitle = view === "sites" ? "我的站点" : "资源与额度";

  if (loading && !data) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner size={24} />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-[220px] shrink-0 flex-col border-r border-edge bg-surface lg:flex">
        <div className="flex items-center gap-3 border-b border-edge px-5 py-4">
          <PoolMark />
          <div>
            <div className="display-title text-[14px] font-semibold text-slate-100">我的站点</div>
            <div className="text-[9px] uppercase tracking-[0.18em] text-slate-500">RDS Supabase</div>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3 py-4">
          {menu.map((item) => {
            const active = item.key === view;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onMenu(item.key)}
                className={cx(
                  "flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] transition-colors",
                  active
                    ? "bg-cyan/10 font-medium text-cyan-500"
                    : "text-slate-400 hover:bg-overlay/[0.04] hover:text-slate-200",
                )}
              >
                <item.icon size={16} className={active ? "text-cyan-400" : "text-slate-500"} />
                {item.label}
              </button>
            );
          })}
        </nav>
        <div className="border-t border-edge px-4 py-3">
          <UserMenu compact />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-edge bg-surface/90 backdrop-blur-xl">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 lg:px-7">
            <div className="flex items-center gap-3">
              <div className="lg:hidden">
                <PoolMark />
              </div>
              <div className="display-title text-lg font-semibold text-slate-100">{viewTitle}</div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                icon={<RefreshCw size={13} className={loading ? "animate-spin" : ""} />}
                onClick={() => void load()}
              >
                刷新
              </Button>
              {view === "sites" ? (
                <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setCreateOpen(true)}>
                  新建站点
                </Button>
              ) : null}
              <div className="lg:hidden">
                <UserMenu />
              </div>
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto border-t border-edge px-3 py-2 lg:hidden">
            {menu.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => onMenu(item.key)}
                className={cx(
                  "flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[11px]",
                  item.key === view ? "bg-cyan/10 text-cyan-500" : "text-slate-400",
                )}
              >
                <item.icon size={13} />
                {item.label}
              </button>
            ))}
          </nav>
        </header>

        <main className="min-w-0 flex-1 px-4 py-5 lg:px-7 lg:py-6">
          {error ? (
            <div className="mb-4 flex items-start gap-2 rounded-lg border border-rose/30 bg-rose/[0.07] px-3 py-2.5 text-[11px] text-rose">
              <TriangleAlert size={14} className="mt-0.5 shrink-0" />
              {error}
            </div>
          ) : null}

          {view === "sites" ? (
            <SitesView
              sites={sites}
              activeCount={activeCount}
              quota={quota}
              onCopy={copy}
              onMarkActive={markActive}
              onToggle={toggleSite}
              onDelete={deleteSite}
              onEdit={setEditTarget}
              onDeploy={setDeployTarget}
              onCreate={() => setCreateOpen(true)}
              onConnect={() => setConnectOpen(true)}
            />
          ) : (
            <ResourcesView
              data={data}
              quota={quota}
              activeCount={activeCount}
              sites={sites}
              onExpand={() => setExpansionOpen(true)}
            />
          )}
        </main>
      </div>

      <TokenModal open={tokensOpen} onClose={() => setTokensOpen(false)} mode="sites" />
      <ConnectModal
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        onOpenAgent={() => {
          setConnectOpen(false);
          setAgentOpen(true);
        }}
      />
      <CreateSiteModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(site) => {
          setCreateOpen(false);
          setDeployTarget(site);
          void load();
        }}
      />
      {editTarget ? (
        <SiteEditModal
          site={editTarget}
          onClose={() => setEditTarget(null)}
          onSaved={() => {
            setEditTarget(null);
            void load();
          }}
        />
      ) : null}
      {deployTarget ? (
        <SiteDeployModal
          site={deployTarget}
          onClose={() => setDeployTarget(null)}
          onOpenTokens={() => {
            setDeployTarget(null);
            setTokensOpen(true);
          }}
        />
      ) : null}
      <SiteAgentModal
        open={agentOpen}
        onClose={() => setAgentOpen(false)}
        onOpenTokens={() => {
          setAgentOpen(false);
          setTokensOpen(true);
        }}
      />
      <SiteExpansionModal
        open={expansionOpen}
        quotaUsed={quota?.groups?.used ?? 0}
        quotaLimit={quota?.groups?.limit ?? 0}
        siteLimit={quota?.limit ?? 0}
        pending={data?.pending_expansion ?? null}
        onClose={() => setExpansionOpen(false)}
        onSubmitted={() => {
          setExpansionOpen(false);
          void load();
        }}
      />
    </div>
  );
}

function SitesView({
  sites,
  activeCount,
  quota,
  onCopy,
  onMarkActive,
  onToggle,
  onDelete,
  onEdit,
  onDeploy,
  onCreate,
  onConnect,
}: {
  sites: SiteInfo[];
  activeCount: number;
  quota: PortalOverview["site_quota"];
  onCopy: (label: string, value: string) => void;
  onMarkActive: (site: SiteInfo) => void;
  onToggle: (site: SiteInfo) => void;
  onDelete: (site: SiteInfo) => void;
  onEdit: (site: SiteInfo) => void;
  onDeploy: (site: SiteInfo) => void;
  onCreate: () => void;
  onConnect: () => void;
}) {
  const remaining = quota?.remaining;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <SummaryStat label="站点总数" value={`${sites.length}`} />
        <SummaryStat label="可用站点" value={`${activeCount}`} tone="acid" />
        <SummaryStat
          label="剩余额度"
          value={quota?.unlimited || remaining === null ? "不限" : `${remaining}`}
          tone="cyan"
        />
      </div>

      <Card className="overflow-hidden p-0" noCorners>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="display-title text-sm text-slate-200">站点列表</span>
            <span className="text-[11px] text-slate-500">{sites.length} 个</span>
          </div>
          <Button size="sm" variant="secondary" icon={<Rocket size={12} />} onClick={onConnect}>
            接入 AI 工具发布
          </Button>
        </div>
        {sites.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="bg-overlay/[0.02] text-[12px] text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">站点</th>
                  <th className="px-4 py-3 font-medium">状态</th>
                  <th className="px-4 py-3 font-medium">访问链接</th>
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {sites.map((site) => {
                  const meta = siteStatus(site.status);
                  const active = site.status === "active";
                  const canDeploy = ["pending_deploy", "active"].includes(site.status);
                  const busy = ["provisioning", "disabling", "enabling", "deleting"].includes(site.status);
                  return (
                    <tr key={site.id} className="table-row-hover align-top">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-100">{site.name}</div>
                        <div className="mt-0.5 line-clamp-1 max-w-[280px] text-[11px] text-slate-500">
                          {site.description || "暂无描述"}
                        </div>
                        {site.error ? (
                          <div className="mt-1 max-w-[280px] text-[10px] text-rose">{site.error}</div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <Badge className={meta.className} dot={active ? "bg-acid" : undefined}>
                          {meta.label}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        {site.url ? (
                          <div className="flex items-center gap-1.5">
                            <a
                              href={active ? site.url : undefined}
                              target="_blank"
                              rel="noreferrer"
                              className={cx(
                                "mono max-w-[260px] truncate text-[11px]",
                                active ? "text-cyan-500 hover:underline" : "text-slate-500",
                              )}
                              title={site.url}
                            >
                              {site.url}
                            </a>
                            <button
                              className="rounded p-1 text-slate-500 hover:bg-overlay/[0.05] hover:text-slate-300"
                              title="复制 URL"
                              onClick={() => onCopy("站点 URL", site.url)}
                            >
                              <Copy size={12} />
                            </button>
                            {active ? (
                              <a
                                href={site.url}
                                target="_blank"
                                rel="noreferrer"
                                className="rounded p-1 text-slate-500 hover:bg-overlay/[0.05] hover:text-slate-300"
                                title="打开站点"
                              >
                                <ExternalLink size={12} />
                              </a>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500">
                            {busy ? "资源准备中…" : "部署完成后生成"}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {canDeploy ? (
                            <Button size="sm" variant="primary" onClick={() => onDeploy(site)}>
                              {active ? "重新部署" : "部署"}
                            </Button>
                          ) : null}
                          {["active", "disabled"].includes(site.status) ? (
                            <Button size="sm" variant="secondary" onClick={() => onToggle(site)}>
                              {active ? "停用" : "启用"}
                            </Button>
                          ) : null}
                          {active ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={<Clock3 size={12} />}
                              title="标记为使用中，避免被闲置回收"
                              onClick={() => onMarkActive(site)}
                            >
                              续用
                            </Button>
                          ) : null}
                          <Button size="sm" variant="ghost" icon={<Pencil size={12} />} onClick={() => onEdit(site)}>
                            编辑
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<Trash2 size={12} />}
                            disabled={site.status === "deleting"}
                            className="text-rose hover:text-rose"
                            onClick={() => onDelete(site)}
                          >
                            删除
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={<Rocket size={24} />}
            title="还没有站点"
            description="点击「新建站点」，或「接入 AI 工具」让本地 Agent 一句话帮你创建并发布。"
            action={
              <div className="flex gap-2">
                <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={onCreate}>
                  新建站点
                </Button>
                <Button size="sm" variant="secondary" icon={<Rocket size={13} />} onClick={onConnect}>
                  接入 AI 工具
                </Button>
              </div>
            }
          />
        )}
      </Card>
    </div>
  );
}

function SummaryStat({ label, value, tone = "slate" }: { label: string; value: string; tone?: "slate" | "acid" | "cyan" }) {
  const toneClass = { slate: "text-slate-100", acid: "text-acid", cyan: "text-cyan-500" }[tone];
  return (
    <Card className="p-4" noCorners>
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className={cx("display-title mt-1 text-2xl font-semibold", toneClass)}>{value}</div>
    </Card>
  );
}

function ResourcesView({
  data,
  quota,
  activeCount,
  sites,
  onExpand,
}: {
  data: PortalOverview | null;
  quota: PortalOverview["site_quota"];
  activeCount: number;
  sites: SiteInfo[];
  onExpand: () => void;
}) {
  const disabledCount = sites.filter((item) => item.status === "disabled").length;
  return (
    <div className="max-w-3xl space-y-4">
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="display-title text-sm text-slate-200">我的资源</div>
            <div className="mt-1 text-[11px] leading-5 text-slate-500">
              站点额度由管理员分配，平台自动准备运行资源；额度用完可申请扩容。
            </div>
          </div>
          {quota?.allocation_mode === "per_space" ? (
            <Button
              size="sm"
              variant="primary"
              icon={<Plus size={12} />}
              disabled={!!data?.pending_expansion}
              onClick={onExpand}
            >
              {data?.pending_expansion ? "扩容申请待处理" : "申请扩容"}
            </Button>
          ) : null}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-edge bg-overlay/[0.02] px-3 py-2.5">
            <div className="text-[10px] text-slate-500">站点已用 / 上限</div>
            <div className="mono mt-1 text-sm text-slate-200">
              {quota?.used_sites ?? sites.length}{" "}
              <span className="text-[10px] text-slate-500">/ {quota?.unlimited ? "不限" : quota?.limit ?? 0}</span>
            </div>
            <Progress
              className="mt-2"
              value={quota?.limit ? Math.min(100, ((quota.used_sites ?? 0) / quota.limit) * 100) : 0}
              tone={quota?.exhausted ? "amber" : "cyan"}
            />
          </div>
          <div className="rounded-lg border border-edge bg-overlay/[0.02] px-3 py-2.5">
            <div className="text-[10px] text-slate-500">剩余站点额度</div>
            <div className="mono mt-1 text-sm text-acid">{quota?.unlimited ? "不限" : quota?.remaining ?? "—"}</div>
            <div className="mt-2 text-[9px] text-slate-500">删除站点会自动释放对应额度</div>
          </div>
          <div className="rounded-lg border border-edge bg-overlay/[0.02] px-3 py-2.5">
            <div className="text-[10px] text-slate-500">可用 / 已停用</div>
            <div className="mono mt-1 text-sm text-cyan-500">
              {activeCount} <span className="text-[10px] text-slate-500">/ {disabledCount}</span>
            </div>
            <div className="mt-2 text-[9px] text-slate-500">停用后数据保留，可随时启用</div>
          </div>
        </div>
        {data?.pending_expansion ? (
          <div className="mt-3 rounded-lg border border-amber/25 bg-amber/[0.06] px-3 py-2.5 text-[10px] leading-5 text-amber">
            已提交扩容申请：增加 {data.pending_expansion.requested_instances} 份额度，
            {data.pending_expansion.created_at ? `提交于 ${relativeTime(data.pending_expansion.created_at)}` : ""}，等待管理员处理。
          </div>
        ) : null}
        {quota?.allocation_mode === "per_app" ? (
          <div className="mt-3 text-[11px] text-slate-500">
            {quota.unlimited ? "当前账号不限站点额度。" : "额度用完请联系管理员调整配额。"}
          </div>
        ) : null}
      </Card>
    </div>
  );
}

function CreateSiteModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (site: SiteInfo) => void;
}) {
  const { push } = useToast();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setName("");
      setDescription("");
      setError(null);
    }
  }, [open]);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await api.createPortalSite({ name: name.trim(), description: description.trim() });
      push("success", "站点已创建，资源准备中");
      onCreated(result.site);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="新建站点"
      subtitle="系统会自动准备运行资源与独立的数据空间"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" icon={<Plus size={14} />} loading={saving} disabled={!name.trim()} onClick={() => void submit()}>
            创建站点
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="站点名称" hint="最多 160 字，创建后不可修改">
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：员工问卷" autoComplete="off" />
        </Field>
        <Field label="站点描述" hint="可选，最多 300 字，可随时修改">
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value.slice(0, 300))}
            rows={3}
            placeholder="说明这个站点负责什么"
            className="input-base resize-none"
          />
        </Field>
        {error ? (
          <div className="rounded-lg border border-rose/30 bg-rose/[0.07] px-3 py-2.5 text-[11px] text-rose">{error}</div>
        ) : null}
      </div>
    </Modal>
  );
}

function SiteEditModal({
  site,
  onClose,
  onSaved,
}: {
  site: SiteInfo;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { push } = useToast();
  const [description, setDescription] = useState(site.description || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.updatePortalSiteDescription(site.id, description.trim());
      push("success", "站点描述已更新");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="编辑站点描述"
      subtitle={`${site.name} · 站点名创建后不可修改`}
      width="max-w-lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" loading={saving} onClick={() => void submit()}>保存描述</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="站点描述" hint="最多 300 字">
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value.slice(0, 300))}
            rows={4}
            placeholder="说明这个站点负责什么，便于后续识别"
            className="input-base resize-none"
          />
        </Field>
        {error ? (
          <div className="rounded-lg border border-rose/30 bg-rose/[0.07] px-3 py-2.5 text-[11px] text-rose">{error}</div>
        ) : null}
      </div>
    </Modal>
  );
}

function useSkillPackage(packageBase: string, manifestUrl: string) {
  const [skillPackage, setSkillPackage] = useState<SkillPackageManifest | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`${manifestUrl}?t=${Date.now()}`, { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as SkillPackageManifest;
        if (!cancelled && data?.file && data?.sha256) setSkillPackage(data);
      } catch {
        // 同源 Skill 包是可选入口；未构建时不展示下载卡片
      }
    })();
    return () => { cancelled = true; };
  }, [manifestUrl]);

  const packageUrl = skillPackage
    ? `${packageBase}/${skillPackage.file}?v=${encodeURIComponent(skillPackage.sha256.slice(0, 12))}`
    : "";
  return { skillPackage, packageUrl };
}

function SkillPackageCard({
  skillPackage,
  packageBase,
  packageUrl,
}: {
  skillPackage: SkillPackageManifest | null;
  packageBase: string;
  packageUrl: string;
}) {
  if (!skillPackage) return null;
  return (
    <div className="rounded-lg border border-edge bg-overlay/[0.02] px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[10px] text-slate-400">可选：下载完整 Skill 包 {skillPackage.version}</div>
          <div className="mt-1 text-[10px] leading-5 text-slate-500">
            {skillPackage.includes_builder
              ? "包含 pool-supabase-deploy（含 poolctl CLI）与 rds-supabase-builder，解压后一起放入 Agent 的 skills 目录。"
              : "当前包未包含 rds-supabase-builder，需另行安装 builder。"}
          </div>
          <div className="mono mt-1 break-all text-[9px] text-slate-600" title={skillPackage.sha256}>
            SHA256 {skillPackage.sha256.slice(0, 24)}…
            <a
              href={`${packageBase}/${skillPackage.file}.sha256`}
              className="ml-2 text-slate-500 underline decoration-slate-700 underline-offset-2 hover:text-slate-300"
            >
              校验文件
            </a>
          </div>
        </div>
        <a
          href={packageUrl}
          download
          className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-overlay/[0.03] px-2.5 py-1.5 text-[11px] text-slate-300 transition-colors hover:border-cyan/30 hover:text-cyan-200"
        >
          <Download size={12} /> 下载完整包
        </a>
      </div>
    </div>
  );
}

function shellArg(value: string) {
  return value.replace(/(["\\$`])/g, "\\$1");
}

function SiteAgentModal({
  open,
  onClose,
  onOpenTokens,
}: {
  open: boolean;
  onClose: () => void;
  onOpenTokens: () => void;
}) {
  const { push } = useToast();
  const apiRoot = `${window.location.origin}${API_BASE}`;
  const uiBase = ((window as { __POOL_UI_BASE__?: string }).__POOL_UI_BASE__ || "").replace(/\/$/, "");
  const packageBase = `${window.location.origin}${uiBase}/skills`;
  const manifestUrl = `${packageBase}/manifest.json`;
  const { skillPackage, packageUrl } = useSkillPackage(packageBase, manifestUrl);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const trimmedName = name.trim();
  const trimmedDescription = description.trim();

  useEffect(() => {
    if (!open) {
      setName("");
      setDescription("");
    }
  }, [open]);

  const bootstrap = [
    '"<skill目录>/scripts/poolctl.sh"',
    "site-bootstrap",
    `--name "${shellArg(trimmedName || "站点名称")}"`,
    ...(trimmedDescription ? [`--description "${shellArg(trimmedDescription)}"`] : []),
    "--env-file .deploy.env",
  ].join(" ");
  const prompt = [
    `请使用 pool-supabase-deploy 技能，为我创建并部署 RDS Supabase 站点「${trimmedName || "站点名称"}」。`,
    ...(trimmedDescription ? ["", `站点描述：${trimmedDescription}`] : []),
    "",
    "部署入口：",
    `export POOL_DEPLOY_URL="${apiRoot}"`,
    'export POOL_DEPLOY_TOKEN="<我的 API Token>"',
    bootstrap,
    "",
    ...(packageUrl
      ? [
          `如尚未安装该 Skill，请先下载完整包：${packageUrl}（版本 ${skillPackage?.version}）。`,
          "解压后将 pool-supabase-deploy 与 rds-supabase-builder 放入 Agent 的 skills 目录；包内已包含 poolctl。",
          "",
        ]
      : []),
    "要求：",
    packageUrl
      ? "1. 使用 pool-supabase-deploy（含包内 poolctl 与 rds-supabase-builder）完成创建和部署；"
      : "1. 使用已安装的 pool-supabase-deploy 与 rds-supabase-builder；如未安装，请向管理员获取 Skill 包；",
    "2. 先执行 whoami --json 确认 portal_mode=sites，再用上面的 site-bootstrap 创建站点并写入 0600 的 .deploy.env；",
    "3. 如果提示站点已存在，先询问我是复用已有站点（追加 --overwrite）还是更换新站点名，不要直接覆盖；",
    "4. 只在该站点 RDS_SUPABASE_SCHEMA 下建表，不使用 public；配置 RLS 并验证；",
    "5. 使用 RDS_SUPABASE_STORAGE_BUCKET / RDS_SUPABASE_STORAGE_PREFIX 作为站点存储命名空间；",
    "6. 使用 RDS_SITE_FUNCTION_SLUG 部署 Edge Function 并调用确认，完成后执行 site-report-deployed 并删除 .deploy.env。",
  ].join("\n");
  const copy = async (label: string, value: string) => {
    if (!trimmedName) {
      push("error", "请先填写站点名称");
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      push("success", `${label} 已复制`);
    } catch {
      push("error", "复制失败，请手动选择文本");
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Agent 创建并部署站点"
      subtitle="本地 Agent 会调用 poolctl 创建站点、等待资源并完成部署"
      width="max-w-2xl"
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2 rounded-lg border border-cyan/20 bg-cyan/[0.04] px-3 py-2.5 text-[11px] leading-5 text-slate-400">
          <Rocket size={14} className="mt-0.5 shrink-0 text-cyan-300" />
          <span>
            填写站点名称生成指令，交给本地 Agent 执行：Agent 通过 API Token 创建站点、等待资源就绪、获取上下文并部署
            Edge Function。Service Key 只在 Agent 环境获取，浏览器不会展示。
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="站点名称" hint="创建后不可修改">
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：员工问卷" autoComplete="off" />
          </Field>
          <Field label="站点描述" hint="可选，最多 300 字">
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value.slice(0, 300))}
              placeholder="说明这个站点负责什么"
              autoComplete="off"
            />
          </Field>
        </div>
        <div className="overflow-hidden rounded-lg border border-edge bg-ink-950">
          <div className="flex items-center justify-between border-b border-edge px-3 py-2">
            <span className="text-[10px] text-slate-500">复制给 Agent 的创建部署指令</span>
            <button
              onClick={() => void copy("部署指令", prompt)}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-500 transition-colors hover:bg-overlay/[0.05] hover:text-slate-300"
            >
              <Copy size={11} /> 复制
            </button>
          </div>
          <pre className="mono max-h-64 overflow-auto px-3 py-3 text-[10px] leading-5 text-slate-300">{prompt}</pre>
        </div>
        <SkillPackageCard skillPackage={skillPackage} packageBase={packageBase} packageUrl={packageUrl} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] text-slate-500">
            CLI 入口：<span className="mono text-slate-400">site-bootstrap</span>
          </span>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              icon={<Copy size={13} />}
              disabled={!trimmedName}
              onClick={() => void copy("部署指令", prompt)}
            >
              复制部署指令
            </Button>
            <Button size="sm" variant="secondary" onClick={onOpenTokens}>管理 Token</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function SiteDeployModal({
  site,
  onClose,
  onOpenTokens,
}: {
  site: SiteInfo;
  onClose: () => void;
  onOpenTokens: () => void;
}) {
  const { push } = useToast();
  const apiRoot = `${window.location.origin}${API_BASE}`;
  const contextUrl = `${apiRoot}/v1/portal/sites/${site.id}/deploy-context`;
  const uiBase = ((window as { __POOL_UI_BASE__?: string }).__POOL_UI_BASE__ || "").replace(/\/$/, "");
  const packageBase = `${window.location.origin}${uiBase}/skills`;
  const manifestUrl = `${packageBase}/manifest.json`;
  const { skillPackage, packageUrl } = useSkillPackage(packageBase, manifestUrl);
  const prompt = [
    `请使用 pool-supabase-deploy 技能，把我的站点「${site.name}」部署到 RDS Supabase Edge Functions。`,
    "",
    "部署入口：",
    `export POOL_DEPLOY_URL="${apiRoot}"`,
    'export POOL_DEPLOY_TOKEN="<我的 API Token>"',
    `"<skill目录>/scripts/poolctl.sh" site-bootstrap --name "${shellArg(site.name)}" --overwrite --env-file .deploy.env`,
    "",
    ...(packageUrl
      ? [
          `如尚未安装该 Skill，请先下载完整包：${packageUrl}（版本 ${skillPackage?.version}）。`,
          "解压后将 pool-supabase-deploy 与 rds-supabase-builder 放入 Agent 的 skills 目录；包内已包含 poolctl。",
          "",
        ]
      : []),
    "要求：",
    packageUrl
      ? "1. 使用 pool-supabase-deploy（含包内 poolctl 与 rds-supabase-builder）完成部署；"
      : "1. 使用已安装的 pool-supabase-deploy 与 rds-supabase-builder；如未安装，请向管理员获取 Skill 包；",
    "2. 先执行 whoami --json 确认 portal_mode=sites，再用 site-bootstrap 复用该站点并写入 0600 的 .deploy.env；",
    "3. 只在该站点 RDS_SUPABASE_SCHEMA 下建表，不使用 public；配置 RLS 并验证；",
    "4. 使用 RDS_SUPABASE_STORAGE_BUCKET / RDS_SUPABASE_STORAGE_PREFIX 作为站点存储命名空间；",
    "5. 使用 RDS_SITE_FUNCTION_SLUG 部署 Edge Function 并调用确认，完成后执行 site-report-deployed 并删除 .deploy.env。",
  ].join("\n");
  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      push("success", `${label} 已复制`);
    } catch {
      push("error", "复制失败，请手动选择文本");
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="部署站点"
      subtitle={`${site.name} · ${site.id}`}
      width="max-w-2xl"
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2 rounded-lg border border-cyan/20 bg-cyan/[0.04] px-3 py-2.5 text-[11px] leading-5 text-slate-400">
          <Rocket size={14} className="mt-0.5 shrink-0 text-cyan-300" />
          <span>
            把部署工作交给 AI Agent：通过 poolctl site-bootstrap 复用站点并获取上下文，再按 Schema、存储和 Function 隔离要求完成部署。
            Service Key 只在 Agent 环境获取，浏览器不会展示。
          </span>
        </div>
        <div className="grid gap-2 text-[10px] leading-5 text-slate-500 sm:grid-cols-2">
          <div className="rounded-lg border border-edge bg-overlay/[0.02] px-3 py-2.5">
            <div className="text-[10px] text-slate-400">站点</div>
            <div className="mono mt-1 break-all text-slate-300">{site.id}</div>
            <div className="mono mt-1 break-all text-slate-600">{site.function_slug}</div>
          </div>
          <div className="rounded-lg border border-edge bg-overlay/[0.02] px-3 py-2.5">
            <div className="text-[10px] text-slate-400">前置条件</div>
            <div className="mt-1">
              Token 需包含 <span className="mono text-slate-300">instances:read</span>、{" "}
              <span className="mono text-slate-300">instances:apply</span> 与{" "}
              <span className="mono text-slate-300">credentials:read</span>。
            </div>
            <div className="mt-1 text-slate-600">站点默认开放公网访问；停止状态下需先启用再部署。</div>
          </div>
        </div>
        <div className="overflow-hidden rounded-lg border border-edge bg-ink-950">
          <div className="flex items-center justify-between border-b border-edge px-3 py-2">
            <span className="text-[10px] text-slate-500">复制给 Agent 的部署指令</span>
            <button
              onClick={() => void copy("部署指令", prompt)}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-500 transition-colors hover:bg-overlay/[0.05] hover:text-slate-300"
            >
              <Copy size={11} /> 复制
            </button>
          </div>
          <pre className="mono overflow-x-auto px-3 py-3 text-[10px] leading-5 text-slate-300">{prompt}</pre>
        </div>
        <SkillPackageCard skillPackage={skillPackage} packageBase={packageBase} packageUrl={packageUrl} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] text-slate-500">
            部署上下文：<span className="mono text-slate-400">GET {contextUrl}</span>
          </span>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={<Copy size={13} />} onClick={() => void copy("部署指令", prompt)}>
              复制部署指令
            </Button>
            <Button size="sm" variant="secondary" icon={<Copy size={12} />} onClick={() => void copy("部署上下文地址", contextUrl)}>
              复制接口
            </Button>
            <Button size="sm" variant="secondary" onClick={onOpenTokens}>管理 Token</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function SiteExpansionModal({
  open,
  quotaUsed,
  quotaLimit,
  siteLimit,
  pending,
  onClose,
  onSubmitted,
}: {
  open: boolean;
  quotaUsed: number;
  quotaLimit: number;
  siteLimit: number;
  pending: PortalOverview["pending_expansion"];
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const { push } = useToast();
  const [count, setCount] = useState(1);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCount(1);
    setMessage("");
    setError(null);
  }, [open]);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.requestSpaceExpansion({ requested_instances: count, message: message.trim() });
      push("success", "扩容申请已提交，等待管理员处理");
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="申请站点扩容"
      subtitle={`当前站点额度 ${quotaUsed}/${quotaLimit} 组 · 共 ${siteLimit} 个站点`}
      width="max-w-md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" loading={saving} disabled={!!pending} onClick={() => void submit()}>提交申请</Button>
        </>
      }
    >
      <div className="space-y-4">
        {pending ? (
          <div className="rounded-lg border border-amber/25 bg-amber/[0.06] px-3 py-2.5 text-[11px] leading-5 text-amber">
            已有一条待处理的扩容申请（增加 {pending.requested_instances} 份额度），请等待管理员处理后再提交。
          </div>
        ) : null}
        <Field label="申请增加额度（份）" hint="每份可增加一组站点容量，管理员审批后生效">
          <Input
            type="number"
            min={1}
            max={100}
            value={count}
            onChange={(event) => setCount(Math.max(1, Math.min(100, Number(event.target.value) || 1)))}
          />
        </Field>
        <Field label="申请说明" hint="可选，说明用途便于管理员评估">
          <textarea
            value={message}
            onChange={(event) => setMessage(event.target.value.slice(0, 500))}
            rows={3}
            placeholder="例如：新增多个站点，需要增加站点容量"
            className="input-base resize-none"
          />
        </Field>
        {error ? (
          <div className="rounded-lg border border-rose/30 bg-rose/[0.07] px-3 py-2.5 text-[11px] text-rose">{error}</div>
        ) : null}
      </div>
    </Modal>
  );
}