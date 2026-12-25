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
import { PortalShell, TokenModal, type PortalNavItem } from "./Portal";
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
  disabled: { label: "已停用", className: "border-edge bg-white/[0.04] text-slate-400" },
  disabling: { label: "停用中", className: "border-amber/25 bg-amber/[0.07] text-amber" },
  enabling: { label: "启用中", className: "border-cyan/25 bg-cyan/[0.07] text-cyan-300" },
  deleting: { label: "删除中", className: "border-rose/25 bg-rose/[0.07] text-rose" },
  failed: { label: "异常", className: "border-rose/25 bg-rose/[0.07] text-rose" },
  deleted: { label: "已删除", className: "border-edge bg-white/[0.04] text-slate-500" },
};

function siteStatus(status: string) {
  return STATUS_META[status] || { label: status, className: "border-edge bg-white/[0.04] text-slate-400" };
}

export function SitePortalFullApp() {
  const { user } = useAuth();
  const [data, setData] = useState<PortalOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"sites" | "resources">("sites");
  const [tokensOpen, setTokensOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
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
  const pendingCount = sites.filter((item) =>
    ["provisioning", "pending_deploy", "disabling", "enabling", "deleting"].includes(item.status)
  ).length;
  const failedCount = sites.filter((item) => item.status === "failed").length;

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
      `确认删除站点「${site.name}」？\n\n会同时删除站点函数、独立 Schema 和存储数据，且不可恢复。`,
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

  const changeView = (next: "sites" | "resources") => {
    setView(next);
    window.scrollTo({ top: 0 });
  };
  const viewTitle = view === "sites" ? "我的站点" : "资源与额度";
  const navItems: PortalNavItem[] = [
    {
      key: "sites",
      label: "我的站点",
      icon: <Globe2 size={16} />,
      active: view === "sites",
      onClick: () => changeView("sites"),
    },
    {
      key: "resources",
      label: "资源与额度",
      icon: <Gauge size={16} />,
      active: view === "resources",
      onClick: () => changeView("resources"),
    },
    { key: "agent", label: "接入 AI 工具", icon: <Rocket size={16} />, onClick: () => setAgentOpen(true) },
    { key: "tokens", label: "API Token", icon: <KeyRound size={16} />, onClick: () => setTokensOpen(true) },
  ];
  const shellActions = (
    <>
      <Button
        size="sm"
        variant="secondary"
        icon={<RefreshCw size={13} className={loading ? "animate-spin" : ""} />}
        onClick={() => void load()}
      >
        刷新
      </Button>
      <span className="hidden sm:inline-flex">
        <Button size="sm" variant="secondary" icon={<KeyRound size={13} />} onClick={() => setTokensOpen(true)}>
          API Token
        </Button>
      </span>
      <span className="hidden sm:inline-flex">
        <Button size="sm" variant="secondary" icon={<Rocket size={13} />} onClick={() => setAgentOpen(true)}>
          Agent 创建部署
        </Button>
      </span>
      <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setCreateOpen(true)}>
        新建站点
      </Button>
    </>
  );

  if (loading && !data) {
    return (
      <PortalShell title={viewTitle} eyebrow={view === "sites" ? "SITES" : "RESOURCES"} brandLabel="我的站点" navItems={navItems} actions={shellActions}>
        <div className="flex items-center justify-center py-32">
          <Spinner size={24} />
        </div>
      </PortalShell>
    );
  }

  return (
    <PortalShell title={viewTitle} eyebrow={view === "sites" ? "SITES" : "RESOURCES"} brandLabel="我的站点" navItems={navItems} actions={shellActions}>
      <div className="space-y-5">
        {view === "sites" ? (
          <>
        <p className="max-w-2xl text-xs leading-6 text-slate-400">
          {user?.display_name || user?.username}，在这里管理你的站点。每个站点独立部署函数，并使用独立的数据库
          Schema 和存储空间；资源由平台自动准备。
        </p>

        {error ? (
          <div className="flex items-start gap-2 rounded-lg border border-rose/30 bg-rose/[0.07] px-3 py-2.5 text-[11px] text-rose">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" />
            {error}
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <SiteStat label="我的站点" value={`${sites.length}`} sub="当前账号" />
          <SiteStat label="可用站点" value={`${activeCount}`} sub="部署完成并可访问" tone="acid" />
          <SiteStat
            label="站点额度"
            value={
              quota?.limit === null || quota?.unlimited
                ? `${quota?.used_sites ?? sites.length} · 不限`
                : `${quota?.used_sites ?? sites.length} / ${quota?.limit ?? 0}`
            }
            sub={quota?.allocation_mode === "per_space" ? data?.space?.name || "个人空间" : "按账号配额"}
            tone="cyan"
          />
          <SiteStat
            label="处理中 / 异常"
            value={`${pendingCount} / ${failedCount}`}
            sub="创建、部署或生命周期任务"
            tone={failedCount ? "rose" : "violet"}
          />
        </div>

        <Card id="site-list" className="scroll-mt-24 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Globe2 size={15} className="text-cyan-300" />
              <span className="display-title text-sm text-slate-200">站点列表</span>
              <span className="text-[10px] text-slate-500">{sites.length} 个站点</span>
            </div>
            <span className="text-[10px] text-slate-500">站点名称不可修改；删除站点会硬删除独立 Schema 与存储数据</span>
          </div>
          {sites.length ? (
            <div className="mt-4 grid gap-3 xl:grid-cols-2">
              {sites.map((site) => {
                const meta = siteStatus(site.status);
                const active = site.status === "active";
                const canDeploy = ["pending_deploy", "active"].includes(site.status);
                const busy = ["provisioning", "disabling", "enabling", "deleting"].includes(site.status);
                return (
                  <div key={site.id} className="rounded-xl border border-edge bg-white/[0.02] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="display-title text-sm text-white">{site.name}</span>
                          <Badge className={meta.className} dot={active ? "bg-acid" : undefined}>
                            {meta.label}
                          </Badge>
                        </div>
                        <div className="mt-1 line-clamp-2 text-[11px] leading-5 text-slate-500">
                          {site.description || "暂无描述"}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        {active ? (
                          <Button size="sm" variant="ghost" icon={<Clock3 size={11} />} onClick={() => void markActive(site)}>
                            标记使用中
                          </Button>
                        ) : null}
                        <Button size="sm" variant="ghost" icon={<Pencil size={11} />} onClick={() => setEditTarget(site)}>
                          描述
                        </Button>
                      </div>
                    </div>

                    <div className="mt-3 rounded-lg border border-edge bg-ink-950/50 px-3 py-2">
                      <div className="text-[9px] uppercase tracking-wider text-slate-600">站点 URL</div>
                      <div className="mt-1 flex items-center gap-2">
                        {site.url ? (
                          <>
                            <a
                              href={active ? site.url : undefined}
                              target="_blank"
                              rel="noreferrer"
                              className={cx(
                                "mono min-w-0 flex-1 truncate text-[10px]",
                                active ? "text-cyan-300 hover:underline" : "text-slate-500",
                              )}
                              title={site.url}
                            >
                              {site.url}
                            </a>
                            <button
                              className="shrink-0 rounded p-1 text-slate-500 hover:bg-white/[0.05] hover:text-slate-300"
                              onClick={() => void copy("站点 URL", site.url)}
                              title="复制 URL"
                            >
                              <Copy size={11} />
                            </button>
                            {active ? (
                              <a
                                href={site.url}
                                target="_blank"
                                rel="noreferrer"
                                className="shrink-0 rounded p-1 text-slate-500 hover:bg-white/[0.05] hover:text-slate-300"
                                title="打开站点"
                              >
                                <ExternalLink size={11} />
                              </a>
                            ) : null}
                          </>
                        ) : (
                          <span className="mono text-[10px] text-slate-600">
                            {busy ? "资源准备中，完成后生成 URL" : "部署完成后生成 URL"}
                          </span>
                        )}
                      </div>
                    </div>

                    {site.error ? (
                      <div className="mt-2 rounded-lg border border-rose/25 bg-rose/[0.06] px-3 py-2 text-[10px] leading-5 text-rose">
                        {site.error}
                      </div>
                    ) : null}

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-[9px] text-slate-600">
                        <span className="mono">{site.id}</span>
                        {site.last_deployed_at ? <span>部署于 {relativeTime(site.last_deployed_at)}</span> : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {canDeploy ? (
                          <Button
                            size="sm"
                            variant="primary"
                            icon={<Rocket size={11} />}
                            onClick={() => setDeployTarget(site)}
                          >
                            {active ? "重新部署" : "部署"}
                          </Button>
                        ) : null}
                        {["active", "disabled"].includes(site.status) ? (
                          <Button size="sm" variant="secondary" onClick={() => void toggleSite(site)}>
                            {site.status === "active" ? "停用" : "启用"}
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<Trash2 size={11} />}
                          disabled={site.status === "deleting"}
                          onClick={() => void deleteSite(site)}
                        >
                          删除
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon={<Rocket size={24} />}
              title="还没有站点"
              description="点击「新建站点」，或使用「Agent 创建部署」让本地 Agent 自动创建并部署站点。"
              action={
                <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setCreateOpen(true)}>
                  新建站点
                </Button>
              }
            />
          )}
        </Card>
          </>
        ) : (
          <>
        {error ? (
          <div className="flex items-start gap-2 rounded-lg border border-rose/30 bg-rose/[0.07] px-3 py-2.5 text-[11px] text-rose">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" />
            {error}
          </div>
        ) : null}

        {quota?.allocation_mode === "per_space" && data?.space ? (
          <Card id="site-quota" className="scroll-mt-24 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="display-title text-sm text-slate-200">{data.space.name}</div>
                <div className="mt-1 text-[11px] leading-5 text-slate-500">
                  站点模式 · 站点额度按空间配额自动分配，平台自动准备运行资源；额度用完可申请扩容。
                </div>
              </div>
              <Button
                size="sm"
                variant="primary"
                icon={<Plus size={12} />}
                disabled={!!data.pending_expansion}
                onClick={() => setExpansionOpen(true)}
              >
                {data.pending_expansion ? "扩容申请待处理" : "申请扩容"}
              </Button>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-edge bg-white/[0.02] px-3 py-2.5">
                <div className="text-[10px] text-slate-500">站点已用 / 上限</div>
                <div className="mono mt-1 text-sm text-slate-200">
                  {quota.used_sites} <span className="text-[10px] text-slate-500">/ {quota.limit ?? 0}</span>
                </div>
                <Progress
                  className="mt-2"
                  value={quota.limit ? Math.min(100, (quota.used_sites / quota.limit) * 100) : 0}
                  tone={quota.exhausted ? "amber" : "violet"}
                />
              </div>
              <div className="rounded-lg border border-edge bg-white/[0.02] px-3 py-2.5">
                <div className="text-[10px] text-slate-500">剩余站点额度</div>
                <div className="mono mt-1 text-sm text-acid">{quota.remaining ?? "不限"}</div>
                <div className="mt-2 text-[9px] text-slate-600">删除站点会自动释放对应额度</div>
              </div>
              <div className="rounded-lg border border-edge bg-white/[0.02] px-3 py-2.5">
                <div className="text-[10px] text-slate-500">可用 / 已停用</div>
                <div className="mono mt-1 text-sm text-cyan-300">
                  {activeCount} <span className="text-[10px] text-slate-500">/ {sites.filter((item) => item.status === "disabled").length}</span>
                </div>
                <div className="mt-2 text-[9px] text-slate-600">停用站点保留数据和函数快照</div>
              </div>
            </div>
            {data.pending_expansion ? (
              <div className="mt-3 rounded-lg border border-amber/25 bg-amber/[0.06] px-3 py-2.5 text-[10px] leading-5 text-amber">
                已提交扩容申请：增加 {data.pending_expansion.requested_instances} 份额度，
                {data.pending_expansion.created_at ? `提交于 ${relativeTime(data.pending_expansion.created_at)}` : ""}，等待管理员处理。
              </div>
            ) : null}
          </Card>
        ) : quota?.allocation_mode === "per_app" ? (
          <Card id="site-quota" className="scroll-mt-24 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-300">
                当前站点额度：
                {quota.unlimited
                  ? `已使用 ${quota.used_sites} 个站点，不限额度`
                  : `${quota.used_sites} / ${quota.limit ?? 0}`}
              </span>
              <span className="text-[10px] text-slate-500">
                {quota.unlimited ? "无需扩容申请" : "额度用完请联系管理员调整配额"}
              </span>
            </div>
          </Card>
        ) : null}
          </>
        )}
      </div>

      <TokenModal open={tokensOpen} onClose={() => setTokensOpen(false)} mode="sites" />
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
    </PortalShell>
  );
}

function SiteStat({
  label,
  value,
  sub,
  tone = "slate",
}: {
  label: string;
  value: string;
  sub: string;
  tone?: "slate" | "acid" | "cyan" | "violet" | "rose";
}) {
  const toneClass = {
    slate: "text-white",
    acid: "text-acid",
    cyan: "text-cyan-300",
    violet: "text-violet",
    rose: "text-rose",
  }[tone];
  return (
    <Card className="p-4" noCorners>
      <div className="label-eyebrow">{label}</div>
      <div className={cx("display-title mt-1 text-2xl font-semibold", toneClass)}>{value}</div>
      <div className="mt-1 text-[10px] text-slate-400">{sub}</div>
    </Card>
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
      subtitle="系统会自动准备运行资源、独立 Schema 和存储空间"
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
        <div className="mono text-[10px] text-slate-600">{site.id}</div>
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
    <div className="rounded-lg border border-edge bg-white/[0.02] px-3 py-2.5">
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
          className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-slate-300 transition-colors hover:border-cyan/30 hover:text-cyan-200"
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
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-500 transition-colors hover:bg-white/[0.05] hover:text-slate-300"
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
          <div className="rounded-lg border border-edge bg-white/[0.02] px-3 py-2.5">
            <div className="text-[10px] text-slate-400">站点</div>
            <div className="mono mt-1 break-all text-slate-300">{site.id}</div>
            <div className="mono mt-1 break-all text-slate-600">{site.function_slug}</div>
          </div>
          <div className="rounded-lg border border-edge bg-white/[0.02] px-3 py-2.5">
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
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-500 transition-colors hover:bg-white/[0.05] hover:text-slate-300"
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
