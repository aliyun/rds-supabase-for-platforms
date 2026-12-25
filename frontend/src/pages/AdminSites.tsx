import { useCallback, useEffect, useMemo, useState } from "react";
import { Copy, ExternalLink, Globe2, RefreshCw, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { cx, relativeTime } from "../lib/format";
import type { AdminSite } from "../lib/types";
import { Badge, Button, Card, EmptyState, Input, Select, Spinner, useToast } from "../components/ui";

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

export function AdminSitesPage() {
  const { push } = useToast();
  const [sites, setSites] = useState<AdminSite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [ownerFilter, setOwnerFilter] = useState("");
  const [keyword, setKeyword] = useState("");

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

  const owners = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of sites) {
      const key = item.owner_username || item.owner_user_id;
      if (!key) continue;
      if (!map.has(key)) map.set(key, item.owner_display_name || item.owner_username || key);
    }
    return [...map.entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [sites]);

  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return sites.filter((item) => {
      if (ownerFilter && (item.owner_username || item.owner_user_id) !== ownerFilter) return false;
      if (kw && !`${item.name} ${item.description || ""}`.toLowerCase().includes(kw)) return false;
      return true;
    });
  }, [sites, ownerFilter, keyword]);

  const counts = useMemo(
    () => ({
      total: filtered.length,
      active: filtered.filter((item) => item.status === "active").length,
      disabled: filtered.filter((item) => item.status === "disabled").length,
      failed: filtered.filter((item) => item.status === "failed").length,
    }),
    [filtered],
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
          <h1 className="display-title mt-1 text-2xl font-semibold text-slate-100">站点管理</h1>
          <p className="mt-1 text-xs text-slate-500">
            全局查看所有使用者的站点，可停用、启用或删除。数据导出可通过站点 Studio 或按 Schema 备份。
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
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-edge px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-[12px] text-slate-500">所有者</span>
            <div className="w-[180px]">
              <Select value={ownerFilter} onChange={(event) => setOwnerFilter(event.target.value)}>
                <option value="">全部</option>
                {owners.map((item) => (
                  <option key={item.value} value={item.value}>{item.label}</option>
                ))}
              </Select>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-[12px] text-slate-500">关键词</span>
            <div className="w-[220px]">
              <Input
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="站点名 / 描述"
              />
            </div>
          </div>
          {ownerFilter || keyword ? (
            <Button size="sm" variant="ghost" onClick={() => { setOwnerFilter(""); setKeyword(""); }}>
              重置
            </Button>
          ) : null}
          <span className="ml-auto text-[11px] text-slate-500">
            共 {filtered.length} / {sites.length} 个
          </span>
        </div>
        {loading && !sites.length ? (
          <div className="flex justify-center py-20">
            <Spinner size={22} />
          </div>
        ) : filtered.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-[13px]">
              <thead className="bg-overlay/[0.02] text-[12px] text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">站点</th>
                  <th className="px-4 py-3 font-medium">所有者</th>
                  <th className="px-4 py-3 font-medium">状态</th>
                  <th className="px-4 py-3 font-medium">访问链接</th>
                  <th className="px-4 py-3 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-edge">
                {filtered.map((site) => {
                  const meta = STATUS_META[site.status] || {
                    label: site.status,
                    className: "border-edge bg-overlay/[0.04] text-slate-400",
                  };
                  const busy = busyId === site.id || ["deleting", "disabling", "enabling"].includes(site.status);
                  const detail = `Schema: ${site.schema_name}\nBucket: ${site.storage_bucket}\n实例: ${site.instance_id || "—"}\n地域: ${site.region_id || "—"}`;
                  return (
                    <tr key={site.id} className="table-row-hover align-top">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-100" title={detail}>{site.name}</div>
                        <div className="mt-0.5 line-clamp-1 max-w-[260px] text-[11px] text-slate-500" title={site.description}>
                          {site.description || "暂无描述"}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[12px] text-slate-300">
                        {site.owner_display_name || site.owner_username || "—"}
                        <div className="text-[10px] text-slate-500">{site.owner_username || ""}</div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge className={meta.className}>{meta.label}</Badge>
                        <div className="mt-1 text-[10px] text-slate-500">
                          {site.last_deployed_at ? `部署于 ${relativeTime(site.last_deployed_at)}` : "尚未部署"}
                        </div>
                        {site.error ? (
                          <div className="mt-1 max-w-[180px] truncate text-[10px] text-rose" title={site.error}>
                            {site.error}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        {site.url ? (
                          <div className="flex max-w-[260px] items-center gap-1">
                            <a
                              href={site.url}
                              target="_blank"
                              rel="noreferrer"
                              className={cx(
                                "mono min-w-0 flex-1 truncate text-[11px]",
                                site.status === "active" ? "text-cyan-500 hover:underline" : "text-slate-500",
                              )}
                              title={site.url}
                            >
                              {site.url}
                            </a>
                            <button
                              className="shrink-0 rounded p-1 text-slate-500 hover:bg-overlay/[0.05] hover:text-slate-300"
                              title="复制 URL"
                              onClick={() => void copy("站点 URL", site.url)}
                            >
                              <Copy size={12} />
                            </button>
                            {site.status === "active" ? (
                              <a
                                href={site.url}
                                target="_blank"
                                rel="noreferrer"
                                className="shrink-0 rounded p-1 text-slate-500 hover:bg-overlay/[0.05] hover:text-slate-300"
                                title="打开站点"
                              >
                                <ExternalLink size={12} />
                              </a>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex flex-wrap justify-end gap-1">
                          {["active", "disabled"].includes(site.status) ? (
                            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void toggle(site)}>
                              {site.status === "active" ? "停用" : "启用"}
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={<Trash2 size={12} />}
                            disabled={busy}
                            className="text-rose hover:text-rose"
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
          <EmptyState
            icon={<Globe2 size={24} />}
            title={sites.length ? "没有匹配的站点" : "暂无站点"}
            description={sites.length ? "试试调整所有者筛选或搜索条件。" : "站点模式下创建的站点会显示在这里。"}
          />
        )}
      </Card>
    </div>
  );
}

function Summary({ label, value, tone = "default" }: { label: string; value: number; tone?: "default" | "acid" | "rose" }) {
  const color = tone === "acid" ? "text-acid" : tone === "rose" ? "text-rose" : "text-slate-100";
  return (
    <Card className="p-4">
      <div className="label-eyebrow">{label}</div>
      <div className={cx("display-title mt-1 text-2xl font-semibold", color)}>{value}</div>
    </Card>
  );
}
