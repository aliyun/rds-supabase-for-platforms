import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Boxes,
  Clock3,
  Database,
  Gauge,
  Globe2,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { cx } from "../lib/format";
import type { PortalInstance, PortalOverview, PortalRegion } from "../lib/types";
import { PoolMark } from "../components/Layout";
import { UserMenu } from "../components/UserMenu";
import { Badge, Button, Card, EmptyState, Input, Spinner, StatusBadge, useToast } from "../components/ui";
import {
  AccessMenu,
  AccessModal,
  ApplicationEditModal,
  ApplyModal,
  ConnectionModal,
  DeployModal,
  NetworkModal,
  ReleaseModal,
  SpaceExpansionModal,
  TokenModal,
} from "./Portal";

type View = "apps" | "resources";

export function PortalLiteApp() {
  const { user } = useAuth();
  const [data, setData] = useState<PortalOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>("apps");
  const [appSearch, setAppSearch] = useState("");
  const [applyOpen, setApplyOpen] = useState(false);
  const [applyRegion, setApplyRegion] = useState("");
  const [applyMode, setApplyMode] = useState<"single" | "shared">("shared");
  const [applyAppName, setApplyAppName] = useState("");
  const [applyDescription, setApplyDescription] = useState("");
  const [connectionTarget, setConnectionTarget] = useState<PortalInstance | null>(null);
  const [accessTarget, setAccessTarget] = useState<PortalInstance | null>(null);
  const [networkTarget, setNetworkTarget] = useState<PortalInstance | null>(null);
  const [releaseTarget, setReleaseTarget] = useState<PortalInstance | null>(null);
  const [deployTarget, setDeployTarget] = useState<PortalInstance | null>(null);
  const [appEditTarget, setAppEditTarget] = useState<{ id: string; name: string; description: string } | null>(null);
  const [expansionOpen, setExpansionOpen] = useState(false);
  const [tokensOpen, setTokensOpen] = useState(false);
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

  const regions = data?.regions ?? [];
  const instances = data?.instances ?? [];
  const filteredInstances = useMemo(() => {
    const keyword = appSearch.trim().toLowerCase();
    if (!keyword) return instances;
    return instances.filter((item) => item.app_name.toLowerCase().includes(keyword));
  }, [instances, appSearch]);

  const openApply = (region?: PortalRegion, mode?: "single" | "shared") => {
    const targetRegion = region || regions.find((item) => item.available > 0) || regions[0] || null;
    const targetPool =
      targetRegion?.pools.find((item) => (mode ? item.mode === mode : item.available > 0)) ||
      targetRegion?.pools[0] ||
      null;
    setApplyRegion(targetRegion?.region_id || "");
    setApplyMode(targetPool?.mode || mode || "shared");
    setApplyAppName("");
    setApplyDescription("");
    setApplyOpen(true);
  };

  const openReuse = (instance: PortalInstance) => {
    setApplyRegion(instance.region_id);
    setApplyMode(instance.mode);
    setApplyAppName(instance.reserved_app_name || instance.app_name);
    setApplyDescription(instance.app_description || "");
    setApplyOpen(true);
  };

  const markActive = async (applicationId?: string | null) => {
    if (!applicationId) return;
    try {
      await api.markApplicationActive(applicationId);
      push("success", "已标记为使用中");
      void load();
    } catch (err) {
      push("error", err instanceof Error ? err.message : String(err));
    }
  };

  if (loading && !data) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner size={24} />
      </div>
    );
  }

  const activeCount = data?.active_count ?? 0;
  const idleDays = data?.idle_policy?.idle_days ?? 14;
  const quota = data?.quota;
  const menuItems: { key: View | "tokens"; label: string; icon: typeof Boxes }[] = [
    { key: "apps", label: "我的应用", icon: Boxes },
    { key: "resources", label: "资源与额度", icon: Gauge },
    { key: "tokens", label: "API Token", icon: KeyRound },
  ];
  const viewTitle = view === "apps" ? "我的应用" : "资源与额度";

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-[220px] shrink-0 flex-col border-r border-edge bg-surface lg:flex">
        <div className="flex items-center gap-3 border-b border-edge px-5 py-4">
          <PoolMark />
          <div>
            <div className="display-title text-[14px] font-semibold text-slate-100">我的应用</div>
            <div className="text-[9px] uppercase tracking-[0.18em] text-slate-500">RDS Supabase</div>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3 py-4">
          {menuItems.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => (item.key === "tokens" ? setTokensOpen(true) : setView(item.key))}
              className={cx(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] transition-colors",
                item.key === view
                  ? "bg-cyan/10 font-medium text-cyan-500"
                  : "text-slate-400 hover:bg-overlay/[0.04] hover:text-slate-200",
              )}
            >
              <item.icon size={16} className={item.key === view ? "text-cyan-400" : "text-slate-500"} />
              {item.label}
            </button>
          ))}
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
              <div>
                <div className="label-eyebrow">APPLICATIONS</div>
                <div className="display-title text-lg font-semibold text-slate-100">{viewTitle}</div>
              </div>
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
              {view === "apps" ? (
                <Button
                  size="sm"
                  variant="primary"
                  icon={<Plus size={13} />}
                  disabled={!regions.length}
                  onClick={() => openApply()}
                >
                  申请实例
                </Button>
              ) : null}
              <div className="lg:hidden">
                <UserMenu />
              </div>
            </div>
          </div>
          <nav className="flex gap-1 overflow-x-auto border-t border-edge px-3 py-2 lg:hidden">
            {menuItems.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => (item.key === "tokens" ? setTokensOpen(true) : setView(item.key))}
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
            <div className="mb-4 rounded-lg border border-rose/30 bg-rose/[0.07] px-3 py-2.5 text-[11px] text-rose">
              {error}
            </div>
          ) : null}

          {view === "apps" ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <SummaryStat label="我的应用" value={`${instances.length}`} icon={<Boxes size={16} />} />
                <SummaryStat label="使用中" value={`${activeCount}`} icon={<Rocket size={16} />} tone="acid" />
                <SummaryStat
                  label="可用地域"
                  value={`${regions.length}`}
                  icon={<Globe2 size={16} />}
                  tone="cyan"
                />
              </div>

              {data?.allocation_mode === "per_space" && data.space ? (
                <Card className="p-4" noCorners>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[13px] font-medium text-slate-200">{data.space.name}</div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        已用 {quota?.used ?? 0} / {quota?.limit ?? 0} 个实例额度
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<Plus size={12} />}
                      disabled={!!data.pending_expansion}
                      onClick={() => setExpansionOpen(true)}
                    >
                      {data.pending_expansion ? "扩容申请待处理" : "申请扩容"}
                    </Button>
                  </div>
                </Card>
              ) : null}

              <Card className="overflow-hidden p-0" noCorners>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="display-title text-sm text-slate-200">应用列表</span>
                    <span className="text-[11px] text-slate-500">
                      {appSearch.trim() ? `${filteredInstances.length} / ${instances.length}` : `${instances.length}`} 个
                    </span>
                  </div>
                  <div className="relative w-56">
                    <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                    <Input
                      value={appSearch}
                      onChange={(event) => setAppSearch(event.target.value)}
                      placeholder="按应用名搜索"
                      aria-label="按应用名搜索"
                      className="h-8 py-1.5 pl-8 pr-8 text-xs"
                    />
                    {appSearch ? (
                      <button
                        type="button"
                        aria-label="清空搜索输入"
                        onClick={() => setAppSearch("")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-500 hover:bg-overlay/[0.06] hover:text-slate-200"
                      >
                        <X size={12} />
                      </button>
                    ) : null}
                  </div>
                </div>

                {filteredInstances.length ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-[13px]">
                      <thead className="bg-overlay/[0.02] text-[12px] text-slate-500">
                        <tr>
                          <th className="px-4 py-3 font-medium">应用</th>
                          <th className="px-4 py-3 font-medium">地域 / 池</th>
                          <th className="px-4 py-3 font-medium">状态</th>
                          <th className="px-4 py-3 text-right font-medium">操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-edge">
                        {filteredInstances.map((instance) => (
                          <tr key={instance.id} className="table-row-hover align-top">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-1.5 font-medium text-slate-100">
                                {instance.app_name}
                                {instance.space_name ? (
                                  <Badge className="border-violet/25 bg-violet/[0.07] text-violet">
                                    {instance.space_name}
                                  </Badge>
                                ) : null}
                              </div>
                              {instance.app_description ? (
                                <div className="mt-0.5 line-clamp-1 max-w-[260px] text-[11px] text-slate-500">
                                  {instance.app_description}
                                </div>
                              ) : null}
                              {instance.error ? <div className="mt-1 text-[10px] text-rose">{instance.error}</div> : null}
                            </td>
                            <td className="px-4 py-3">
                              <div className="text-[12px] text-slate-300">{instance.region_name}</div>
                              <div className="mt-0.5 text-[11px] text-slate-500">{instance.pool_name}</div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <StatusBadge status={instance.status} />
                                {instance.reserved && instance.status === "InCold" ? (
                                  <Badge className="border-amber/25 bg-amber/[0.07] text-amber">已保留</Badge>
                                ) : null}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap items-center justify-end gap-1">
                                {instance.status === "InUse" ? (
                                  <>
                                    <Button size="sm" variant="ghost" icon={<Database size={12} />} onClick={() => setConnectionTarget(instance)}>
                                      连接信息
                                    </Button>
                                    <AccessMenu instance={instance} onOpenAccess={(target) => setAccessTarget(target)} />
                                    <Button size="sm" variant="ghost" icon={<Rocket size={12} />} onClick={() => setDeployTarget(instance)}>
                                      部署
                                    </Button>
                                    {instance.application_id ? (
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        icon={<Pencil size={12} />}
                                        onClick={() =>
                                          setAppEditTarget({
                                            id: instance.application_id!,
                                            name: instance.app_name,
                                            description: instance.app_description || "",
                                          })
                                        }
                                      >
                                        描述
                                      </Button>
                                    ) : null}
                                    <Button size="sm" variant="ghost" icon={<ShieldCheck size={12} />} onClick={() => setNetworkTarget(instance)}>
                                      白名单
                                    </Button>
                                    {Number(instance.idle_days ?? 0) >= idleDays && instance.application_id ? (
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        icon={<Clock3 size={12} />}
                                        onClick={() => void markActive(instance.application_id)}
                                      >
                                        续用
                                      </Button>
                                    ) : null}
                                    <Button size="sm" variant="ghost" onClick={() => setReleaseTarget(instance)}>
                                      归还
                                    </Button>
                                  </>
                                ) : null}
                                {instance.status === "InCold" && instance.reserved ? (
                                  <Button size="sm" variant="secondary" icon={<Rocket size={12} />} onClick={() => openReuse(instance)}>
                                    再次使用
                                  </Button>
                                ) : null}
                                {instance.status === "InCold" && !instance.reserved ? (
                                  <span className="text-[11px] text-slate-500">等待管理员分配</span>
                                ) : null}
                                {instance.status === "Failed" ? (
                                  <span className="text-[11px] text-rose">请联系管理员</span>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : instances.length ? (
                  <EmptyState
                    icon={<Search size={24} />}
                    title="未找到匹配的应用"
                    description={`没有应用名包含“${appSearch.trim()}”的实例`}
                    action={
                      <Button size="sm" variant="secondary" onClick={() => setAppSearch("")}>
                        清除搜索
                      </Button>
                    }
                  />
                ) : (
                  <EmptyState
                    icon={<Boxes size={24} />}
                    title="还没有应用实例"
                    description="从上方选择地域申请一个实例，或联系管理员为你预热资源。"
                    action={
                      <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => openApply()}>
                        申请实例
                      </Button>
                    }
                  />
                )}
              </Card>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <SummaryStat label="实例额度已用" value={`${quota?.used ?? 0}`} />
                <SummaryStat
                  label="剩余额度"
                  value={quota?.remaining === null || quota?.remaining === undefined ? "不限" : `${quota.remaining}`}
                  tone="cyan"
                />
                <SummaryStat label="使用中" value={`${activeCount}`} tone="acid" />
              </div>
              {data?.allocation_mode === "per_space" ? (
                <Card className="p-4" noCorners>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="text-[12px] text-slate-500">
                      当前额度 {quota?.used ?? 0} / {quota?.limit ?? 0}，额度用完可提交扩容申请。
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<Plus size={12} />}
                      disabled={!!data.pending_expansion}
                      onClick={() => setExpansionOpen(true)}
                    >
                      {data.pending_expansion ? "扩容申请待处理" : "申请扩容"}
                    </Button>
                  </div>
                </Card>
              ) : null}
              {regions.length ? (
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {regions.map((region) => (
                    <Card key={region.region_id} className="p-4" noCorners>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="display-title text-sm text-slate-100">{region.name}</div>
                          <div className="mono mt-0.5 text-[10px] text-slate-500">{region.region_id}</div>
                        </div>
                        <Badge className="border-edge bg-overlay/[0.03] text-slate-400">
                          {region.pools.length > 1 ? "可选两种池" : "单一池模式"}
                        </Badge>
                      </div>
                      <div className="mt-3 space-y-2">
                        {region.pools.map((pool) => (
                          <div
                            key={pool.mode}
                            className="flex items-center justify-between gap-2 rounded-lg border border-edge bg-overlay/[0.02] px-3 py-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <Badge className={pool.mode === "single" ? "border-cyan/25 bg-cyan/[0.07] text-cyan-500" : "border-violet/25 bg-violet/[0.07] text-violet"}>
                                  {pool.mode_label}
                                </Badge>
                                <span className="text-[11px] text-slate-500">可申请 {pool.available}</span>
                              </div>
                              <div className="mt-1 truncate text-[10px] text-slate-500">{pool.pool_name}</div>
                            </div>
                            <Button
                              size="sm"
                              variant={pool.available ? "primary" : "secondary"}
                              onClick={() => openApply(region, pool.mode)}
                            >
                              申请
                            </Button>
                          </div>
                        ))}
                      </div>
                    </Card>
                  ))}
                </div>
              ) : (
                <EmptyState icon={<Globe2 size={24} />} title="暂无开放地域" description="请联系管理员开放地域并预热资源。" />
              )}
            </div>
          )}
        </main>
      </div>

      <ApplyModal
        open={applyOpen}
        onClose={() => setApplyOpen(false)}
        regions={regions}
        initialRegion={applyRegion}
        initialMode={applyMode}
        initialAppName={applyAppName}
        initialDescription={applyDescription}
        onApplied={() => {
          setApplyOpen(false);
          void load();
        }}
      />
      {connectionTarget ? <ConnectionModal instance={connectionTarget} onClose={() => setConnectionTarget(null)} /> : null}
      {accessTarget ? <AccessModal instance={accessTarget} onClose={() => setAccessTarget(null)} /> : null}
      {networkTarget ? <NetworkModal instance={networkTarget} onClose={() => setNetworkTarget(null)} /> : null}
      {releaseTarget ? (
        <ReleaseModal
          instance={releaseTarget}
          onClose={() => setReleaseTarget(null)}
          onReleased={() => {
            setReleaseTarget(null);
            push("success", "归还任务已提交，实例将保留给同名应用复用");
            void load();
          }}
        />
      ) : null}
      {deployTarget ? (
        <DeployModal
          instance={deployTarget}
          onClose={() => setDeployTarget(null)}
          onOpenTokens={() => {
            setDeployTarget(null);
            setTokensOpen(true);
          }}
        />
      ) : null}
      {appEditTarget ? (
        <ApplicationEditModal
          app={appEditTarget}
          onClose={() => setAppEditTarget(null)}
          onSaved={() => {
            setAppEditTarget(null);
            push("success", "应用描述已更新");
            void load();
          }}
        />
      ) : null}
      <TokenModal open={tokensOpen} onClose={() => setTokensOpen(false)} mode="apps" />
      <SpaceExpansionModal
        open={expansionOpen}
        quotaLimit={quota?.limit ?? 0}
        quotaUsed={quota?.used ?? 0}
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

function SummaryStat({
  label,
  value,
  icon,
  tone = "slate",
}: {
  label: string;
  value: string;
  icon?: ReactNode;
  tone?: "slate" | "acid" | "cyan";
}) {
  const toneClass = { slate: "text-slate-100", acid: "text-acid", cyan: "text-cyan-500" }[tone];
  return (
    <Card className="p-4" noCorners>
      <div className="flex items-start justify-between">
        <div>
          <div className="text-[11px] text-slate-500">{label}</div>
          <div className={cx("display-title mt-1 text-2xl font-semibold", toneClass)}>{value}</div>
        </div>
        {icon ? <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan/25 bg-cyan/[0.06] text-cyan-500">{icon}</span> : null}
      </div>
    </Card>
  );
}
