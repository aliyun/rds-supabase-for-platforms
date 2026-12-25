import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Circle, Loader2, MinusCircle, RefreshCw, Wand2, XCircle } from "lucide-react";
import { api } from "../lib/api";
import { useAppData } from "../lib/store";
import { cx } from "../lib/format";
import type { Region, RegionPool, Vpc, VSwitch } from "../lib/types";
import { Button, Card, Field, Input, Select, useToast } from "../components/ui";

const COMMON_REGIONS = [
  "cn-hangzhou",
  "cn-shanghai",
  "cn-beijing",
  "cn-shenzhen",
  "cn-guangzhou",
  "cn-wulanchabu",
  "cn-zhangjiakou",
  "cn-chengdu",
];

type StepStatus = "pending" | "running" | "ok" | "skipped" | "failed";
interface Step {
  key: string;
  title: string;
  desc: string;
  status: StepStatus;
  message?: string;
}

const INITIAL_STEPS: Step[] = [
  { key: "region", title: "创建地域", desc: "在所选地域登记平台资源", status: "pending" },
  { key: "portal", title: "开放门户", desc: "允许使用者通过门户创建站点", status: "pending" },
  { key: "pool", title: "启用资源池", desc: "开启站点运行所需的资源池", status: "pending" },
  { key: "prepare", title: "准备资源", desc: "预先准备备用资源，创建站点时即刻可用", status: "pending" },
  { key: "defaults", title: "写入默认配置", desc: "设定站点默认地域与每组站点数", status: "pending" },
  { key: "preflight", title: "环境预检", desc: "确认凭证、网络与数据库就绪", status: "pending" },
];

const STATUS_ICON: Record<StepStatus, typeof Circle> = {
  pending: Circle,
  running: Loader2,
  ok: CheckCircle2,
  skipped: MinusCircle,
  failed: XCircle,
};

export function SetupWizardPage() {
  const { refreshAll } = useAppData();
  const { push } = useToast();
  const [steps, setSteps] = useState<Step[]>(INITIAL_STEPS);
  const [running, setRunning] = useState(false);
  const [regionId, setRegionId] = useState("cn-hangzhou");
  const [vpcs, setVpcs] = useState<Vpc[]>([]);
  const [vswitches, setVswitches] = useState<VSwitch[]>([]);
  const [vpcId, setVpcId] = useState("");
  const [vswitchId, setVswitchId] = useState("");
  const [discovering, setDiscovering] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  const setStep = useCallback((key: string, patch: Partial<Step>) => {
    setSteps((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }, []);

  // 预填：已有默认地域 / 已登记地域
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [settingsRes, regionsRes] = await Promise.all([api.getSettings(), api.regions()]);
        if (cancelled) return;
        const preset =
          settingsRes.site_defaults?.region_id || regionsRes.regions[0]?.region_id || "cn-hangzhou";
        setRegionId(preset);
      } catch {
        // 预填失败不阻塞，使用默认地域
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const discover = useCallback(
    async (targetRegion: string) => {
      setDiscovering(true);
      setDiscoverError(null);
      try {
        const vpcRes = await api.vpcs(targetRegion);
        const firstVpc = vpcRes.vpcs[0];
        setVpcs(vpcRes.vpcs);
        if (!firstVpc) {
          setVpcId("");
          setVswitchId("");
          setVswitches([]);
          setDiscoverError("该地域暂无可用 VPC，请先在阿里云控制台创建。");
          return;
        }
        setVpcId(firstVpc.vpc_id);
        const vswRes = await api.vswitches(firstVpc.vpc_id, targetRegion);
        setVswitches(vswRes.vswitches);
        const firstVsw = vswRes.vswitches.find((item) => item.available_ips > 0) || vswRes.vswitches[0];
        setVswitchId(firstVsw?.vswitch_id || "");
        if (!firstVsw) setDiscoverError("该 VPC 暂无可用交换机，请先在阿里云控制台创建。");
      } catch (err) {
        setDiscoverError(err instanceof Error ? err.message : String(err));
      } finally {
        setDiscovering(false);
      }
    },
    [],
  );

  useEffect(() => {
    void discover(regionId);
  }, [regionId, discover]);

  const onVpcChange = async (nextVpc: string) => {
    setVpcId(nextVpc);
    setVswitchId("");
    try {
      const vswRes = await api.vswitches(nextVpc, regionId);
      setVswitches(vswRes.vswitches);
      const firstVsw = vswRes.vswitches.find((item) => item.available_ips > 0) || vswRes.vswitches[0];
      setVswitchId(firstVsw?.vswitch_id || "");
    } catch (err) {
      setDiscoverError(err instanceof Error ? err.message : String(err));
    }
  };

  const run = async () => {
    if (!vpcId || !vswitchId) {
      push("error", "请先选择地域并确认 VPC / 交换机");
      return;
    }
    setRunning(true);
    setSteps(INITIAL_STEPS.map((item) => ({ ...item, status: "pending", message: undefined })));
    const zoneId = vswitches.find((item) => item.vswitch_id === vswitchId)?.zone_id;
    let pool: RegionPool | null = null;
    try {
      // 1. 创建地域（已存在则复用）
      setStep("region", { status: "running" });
      let region: Region | undefined;
      try {
        const regionsRes = await api.regions();
        region = regionsRes.regions.find((item) => item.region_id === regionId);
        if (region) {
          setStep("region", { status: "skipped", message: "地域已存在，复用" });
        } else {
          region = await api.createRegion({
            region_id: regionId,
            name: regionId,
            vpc_id: vpcId,
            vswitch_id: vswitchId,
            zone_id: zoneId,
          });
          setStep("region", { status: "ok", message: "地域已创建" });
        }
      } catch (err) {
        setStep("region", { status: "failed", message: errMsg(err) });
        return;
      }

      // 2. 开放门户（单租模式）
      setStep("portal", { status: "running" });
      try {
        if (region.portal_enabled && region.portal_pool_mode === "single") {
          setStep("portal", { status: "skipped", message: "门户已开放" });
        } else {
          await api.updateRegion(regionId, { portal_enabled: true, portal_pool_mode: "single" });
          setStep("portal", { status: "ok", message: "门户已开放" });
        }
      } catch (err) {
        setStep("portal", { status: "failed", message: errMsg(err) });
        return;
      }

      // 3. 启用资源池
      setStep("pool", { status: "running" });
      try {
        const poolsRes = await api.pools(regionId);
        pool = poolsRes.pools.find((item) => item.mode === "single") || null;
        if (!pool) throw new Error("未找到站点资源池，请重试创建地域");
        if (pool.enabled) {
          setStep("pool", { status: "skipped", message: "资源池已启用" });
        } else {
          await api.updatePool(pool.id, {
            enabled: true,
            config: { ...pool.config, target: 2, max: Math.max(4, pool.config.max) },
          });
          setStep("pool", { status: "ok", message: "资源池已启用" });
        }
      } catch (err) {
        setStep("pool", { status: "failed", message: errMsg(err) });
        return;
      }

      // 4. 准备资源（预热）
      setStep("prepare", { status: "running" });
      try {
        const poolsRes = await api.pools(regionId);
        pool = poolsRes.pools.find((item) => item.mode === "single") || pool;
        if (pool && pool.cold >= 2) {
          setStep("prepare", { status: "skipped", message: `已有 ${pool.cold} 份备用资源` });
        } else if (pool) {
          const prewarm = await api.prewarm(pool.id, 2);
          setStep("prepare", { status: "running", message: "正在准备备用资源…" });
          await waitTasks(prewarm.task_ids, (done, total) =>
            setStep("prepare", { status: "running", message: `正在准备备用资源（${done}/${total}）…` }),
          );
          setStep("prepare", { status: "ok", message: "备用资源已就绪" });
        }
      } catch (err) {
        setStep("prepare", { status: "failed", message: errMsg(err) });
        return;
      }

      // 5. 写入默认配置
      setStep("defaults", { status: "running" });
      try {
        const settingsRes = await api.getSettings();
        const existing = settingsRes.site_defaults;
        if (existing?.region_id === regionId && existing.pool_mode === "single") {
          setStep("defaults", { status: "skipped", message: "默认配置已就绪" });
        } else {
          await api.updateSettings({
            site_defaults: { region_id: regionId, pool_mode: "single", max_sites_per_application: 5 },
          });
          setStep("defaults", { status: "ok", message: "默认配置已写入" });
        }
      } catch (err) {
        setStep("defaults", { status: "failed", message: errMsg(err) });
        return;
      }

      // 6. 环境预检
      setStep("preflight", { status: "running" });
      try {
        const result = await api.preflight();
        const { pass, warn, fail } = result.summary;
        if (fail > 0) {
          setStep("preflight", { status: "failed", message: `预检 ${fail} 项未通过，请到「设置与预检」查看详情` });
        } else {
          setStep("preflight", {
            status: "ok",
            message: `预检通过（${pass} 项通过${warn ? `，${warn} 项提示` : ""}）`,
          });
        }
      } catch (err) {
        setStep("preflight", { status: "failed", message: errMsg(err) });
        return;
      }

      push("success", "初始化完成，可以创建使用者账号了");
      void refreshAll();
    } finally {
      setRunning(false);
    }
  };

  const allDone = steps.every((item) => item.status === "ok" || item.status === "skipped");

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <div className="label-eyebrow">SETUP WIZARD</div>
        <h1 className="display-title mt-1 text-2xl font-semibold text-slate-100">初始化向导</h1>
        <p className="mt-2 text-xs leading-6 text-slate-400">
          只需选择一个地域，平台会自动完成资源登记、门户开放与备用资源准备。完成后即可创建使用者账号、交付门户。
        </p>
      </div>

      <Card className="p-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="地域" hint="站点默认部署地域">
            <Input
              list="wizard-regions"
              value={regionId}
              disabled={running}
              onChange={(event) => setRegionId(event.target.value.trim())}
              placeholder="cn-hangzhou"
            />
            <datalist id="wizard-regions">
              {COMMON_REGIONS.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </Field>
          <Field label="VPC" hint="自动发现，可手改">
            <Select value={vpcId} disabled={running || discovering} onChange={(event) => void onVpcChange(event.target.value)}>
              {vpcs.length === 0 ? <option value="">未发现 VPC</option> : null}
              {vpcs.map((item) => (
                <option key={item.vpc_id} value={item.vpc_id}>
                  {item.name ? `${item.name} (${item.vpc_id})` : item.vpc_id}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="交换机" hint="自动发现，可手改">
            <Select value={vswitchId} disabled={running || discovering} onChange={(event) => setVswitchId(event.target.value)}>
              {vswitches.length === 0 ? <option value="">未发现交换机</option> : null}
              {vswitches.map((item) => (
                <option key={item.vswitch_id} value={item.vswitch_id}>
                  {item.name ? `${item.name} (${item.zone_id})` : `${item.vswitch_id} (${item.zone_id})`}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {discovering ? (
          <div className="mt-3 flex items-center gap-2 text-[11px] text-slate-500">
            <Loader2 size={13} className="animate-spin" /> 正在发现网络…
          </div>
        ) : null}
        {discoverError ? (
          <div className="mt-3 rounded-lg border border-amber/30 bg-amber/[0.06] px-3 py-2 text-[11px] text-amber">
            {discoverError}
          </div>
        ) : null}
        <div className="mt-4 flex items-center gap-2">
          <Button
            variant="primary"
            icon={running ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
            disabled={running || !vpcId || !vswitchId}
            onClick={() => void run()}
          >
            {running ? "初始化中…" : allDone ? "重新检查" : "一键初始化"}
          </Button>
          <Button
            variant="ghost"
            icon={<RefreshCw size={13} />}
            disabled={running}
            onClick={() => void discover(regionId)}
          >
            重新发现网络
          </Button>
        </div>
      </Card>

      <Card className="p-5">
        <div className="space-y-1">
          {steps.map((step, index) => {
            const Icon = STATUS_ICON[step.status];
            return (
              <div key={step.key} className="flex items-start gap-3 rounded-lg px-2 py-2.5">
                <Icon
                  size={18}
                  className={cx(
                    "mt-0.5 shrink-0",
                    step.status === "ok" && "text-acid",
                    step.status === "skipped" && "text-slate-500",
                    step.status === "running" && "animate-spin text-cyan-400",
                    step.status === "failed" && "text-rose",
                    step.status === "pending" && "text-slate-600",
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] text-slate-200">
                      {index + 1}. {step.title}
                    </span>
                    {step.status === "skipped" ? (
                      <span className="text-[10px] text-slate-500">已就绪，跳过</span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 text-[11px] leading-5 text-slate-500">{step.desc}</div>
                  {step.message ? (
                    <div
                      className={cx(
                        "mt-1 text-[11px]",
                        step.status === "failed" ? "text-rose" : "text-slate-400",
                      )}
                    >
                      {step.message}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
        {allDone ? (
          <div className="mt-3 rounded-lg border border-acid/30 bg-acid/[0.07] px-3 py-2.5 text-[11px] text-acid">
            初始化完成。下一步：到「平台账号」创建使用者账号（门户模式选「站点」），再把门户地址与账号交付给使用者。
          </div>
        ) : null}
      </Card>
    </div>
  );
}

function errMsg(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

async function waitTasks(taskIds: string[], onProgress: (done: number, total: number) => void) {
  const deadline = Date.now() + 300_000;
  const pending = new Set(taskIds);
  while (pending.size) {
    if (Date.now() > deadline) throw new Error("准备资源超时（300 秒），可在「任务与日志」查看进度后重试");
    for (const id of [...pending]) {
      const task = await api.task(id);
      if (task.status === "succeeded") pending.delete(id);
      else if (task.status === "failed") throw new Error(task.error || task.message || "准备资源失败");
    }
    onProgress(taskIds.length - pending.size, taskIds.length);
    if (pending.size) await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}