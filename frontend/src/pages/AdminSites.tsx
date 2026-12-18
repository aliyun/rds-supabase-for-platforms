import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, ExternalLink, Globe2, RefreshCw, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { cx, relativeTime } from "../lib/format";
import type { AdminSite } from "../lib/types";
import { Badge, Button, Card, EmptyState, Spinner, useToast } from "../components/ui";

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

export function AdminSitesPage() {
  const { push } = useToast();
  const [sites, setSites] = useState<AdminSite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api.adminSites();
      setSites(data.sites);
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

  const counts = useMemo(
    () => ({
      total: sites.length,
      active: sites.filter((item) => item.status === "active").length,
      disabled: sites.filter((item) => item.status === "disabled").length,
      failed: sites.filter((item) => item.status === "failed").length,
    }),
    [sites],
  );

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      push("success", `${label} 已复制`);
    } catch {
      push("error", "复制失败，请手动选择文本");
    }
  };

  const toggle = async (site: AdminSite) => {
    const disabling = site.status === "active";
    const ok = window.confirm(
      disabling
        ? `确认停用站点「${site.name}」？会保存函数快照并下线函数，保留 Schema 与存储数据。`
        : `确认从快照恢复并启用站点「${site.name}」？`,
    );
    if (!ok) return;
    setBusyId(site.id);
    try {
      if (disabling) await api.adminDisableSite(site.id);
      else await api.adminEnableSite(site.id);
      push("success", disabling ? "停用任务已提交" : "启用任务已提交");
      void load();
    } catch (err) {
      push("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (site: AdminSite) => {
    const note = window.prompt(
      `确认删除站点「${site.name}」？\n会硬删除函数、Schema 与存储数据，不可恢复。\n请输入备注（可选）：`,
      "",
    );
    if (note === null) return;
    setBusyId(site.id);
    try {
      await api.adminDeleteSite(site.id, note);
      push("success", "站点删除任务已提交");
      void load();
    } catch (err) {
      push("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="label-eyebrow">PLATFORM / SITES</div>
          <h1 className="display-title mt-1 text-2xl font-semibold text-white">站点管理</h1>
          <p className="mt-1 text-xs text-slate-500">
            全局查看站点、所属内部资源组与实例；站点固定使用单租独享池；支持停用、从快照恢复和硬删除。数据导出请通过站点 Schema 或 Studio。
          </p>
        </div>
        <Button
          variant="secondary"
          icon={<RefreshCw size={14} className={loading ? "animate-spin" : ""} />}
          onClick={() => void load()}
        >
          刷新
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Summary label="站点总数" value={counts.total} />
        <Summary label="可用" value={counts.active} tone="acid" />
        <Summary label="已停用" value={counts.disabled} />
        <Summary label="异常" value={counts.failed} tone="rose" />
      </div>

      {error ? (
        <div className="rounded-lg border border-rose/30 bg-rose/[0.07] px-3 py-2.5 text-[11px] text-rose">{error}</div>
      ) : null}

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-edge px-4 py-3">
          <div className="display-title text-sm text-slate-200">站点列表</div>
          <span className="text-[10px] text-slate-500">站点名称不可改；删除前请确认数据已导出</span>
        </div>
        {loading && !sites.length ? (
          <div className="flex justify-center py-20">
            <Spinner size={22} />
          </div>
        ) : sites.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1120px] text-left text-xs">
              <thead className="bg-white/[0.02] text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-normal">站点</th>
                  <th className="px-3 py-2.5 font-normal">所有者</th>
                  <th className="px-3 py-2.5 font-normal">状态</th>
                  <th className="px-3 py-2.5 font-normal">URL</th>
                  <th className="px-3 py-2.5 font-normal">内部应用 / 实例</th>
                  <th className="px-3 py-2.5 font-normal">Schema / Bucket</th>
                  <th className="px-3 py-2.5 text-right font-normal">操作</th>
                </tr>
              </thead>
              <tbody>
                {sites.map((site) => {
                  const meta = STATUS_META[site.status] || {
                    label: site.status,
                    className: "border-edge bg-white/[0.04] text-slate-400",
                  };
                  const busy = busyId === site.id || ["deleting", "disabling", "enabling"].includes(site.status);
                  return (
                    <tr key={site.id} className="border-t border-edge/60 align-top">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="text-[12px] text-slate-200">{site.name}</span>
                          <Badge className={meta.className}>{meta.label}</Badge>
                        </div>
                        <div className="mt-1 max-w-[220px] truncate text-[10px] text-slate-500" title={site.description}>
                          {site.description || "暂无描述"}
                        </div>
                        <div className="mono mt-1 text-[9px] text-slate-600">{site.id}</div>
                      </td>
                      <td className="px-3 py-3 text-[11px] text-slate-300">
                        <div>{site.owner_display_name || site.owner_username || "—"}</div>
                        <div className="mono text-[9px] text-slate-600">{site.owner_username || site.owner_user_id}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="text-[10px] text-slate-400">
                          {site.last_deployed_at ? `部署于 ${relativeTime(site.last_deployed_at)}` : "尚未部署"}
                        </div>
                        {site.error ? (
                          <div className="mt-1 max-w-[180px] truncate text-[9px] text-rose" title={site.error}>
                            {site.error}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-3 py-3">
                        {site.url ? (
                          <div className="flex max-w-[240px] items-center gap-1">
                            <a
                              href={site.url}
                              target="_blank"
                              rel="noreferrer"
                              className={cx(
                                "mono min-w-0 flex-1 truncate text-[10px]",
                                site.status === "active" ? "text-cyan-300 hover:underline" : "text-slate-500",
                              )}
                              title={site.url}
                            >
                              {site.url}
                            </a>
                            <button
                              className="shrink-0 rounded p-1 text-slate-500 hover:bg-white/[0.05] hover:text-slate-300"
                              onClick={() => void copy("站点 URL", site.url)}
                            >
                              <Copy size={11} />
                            </button>
                            {site.status === "active" ? (
                              <a
                                href={site.url}
                                target="_blank"
                                rel="noreferrer"
                                className="shrink-0 rounded p-1 text-slate-500 hover:bg-white/[0.05] hover:text-slate-300"
                              >
                                <ExternalLink size={11} />
                              </a>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-600">—</span>
                        )}
                        <div className="mono mt-1 text-[9px] text-slate-600">{site.function_slug}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="text-[10px] text-slate-300">
                          {site.application_name || "—"}{" "}
                          <span className="text-slate-600">({site.application_kind || "site_group"})</span>
                        </div>
                        <div className="mono mt-1 text-[9px] text-slate-600">{site.instance_id || "—"}</div>
                        <div className="mt-1 text-[9px] text-slate-500">
                          {site.region_id || "—"} · {site.instance_status || "—"} {site.mode ? `· ${site.mode}` : ""}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="mono text-[9px] text-slate-400">{site.schema_name}</div>
                        <div className="mono mt-1 text-[9px] text-slate-600">{site.storage_bucket}</div>
                        <div className="mt-1 text-[9px] text-slate-600">Studio / pg_dump -n {site.schema_name}</div>
                      </td>
                      <td className="px-3 py-3 text-right">
                        <div className="flex flex-wrap justify-end gap-1">
                          {["active", "disabled"].includes(site.status) ? (
                            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void toggle(site)}>
                              {site.status === "active" ? "停用" : "启用"}
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<Trash2 size={11} />}
                            disabled={busy}
                            onClick={() => void remove(site)}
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
          <EmptyState icon={<Globe2 size={24} />} title="暂无站点" description="站点模式下创建的站点会显示在这里。" />
        )}
      </Card>
    </div>
  );
}

function Summary({ label, value, tone = "default" }: { label: string; value: number; tone?: "default" | "acid" | "rose" }) {
  const color = tone === "acid" ? "text-acid" : tone === "rose" ? "text-rose" : "text-white";
  return (
    <Card className="p-4">
      <div className="label-eyebrow">{label}</div>
      <div className={cx("display-title mt-1 text-2xl font-semibold", color)}>{value}</div>
    </Card>
  );
}
