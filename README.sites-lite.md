# RDS Supabase For Platforms · 非专业版（sites-lite 定制）

> 基于上游 v0.1.7（`main` @ 686e604）的定制能力，已并入 v0.1.8：面向**业务人员**（非技术背景）的站点发布体验优化。
> 现已合并到主分支并通过用户级 `ui_mode`（`full` / `lite`）运行：站点使用者默认 `lite`，应用使用者默认 `full`，管理员默认 `full`，用户可在右上角菜单自行切换。

## 这个版本改了什么

### 1. 界面去技术化（浅色企业风）
- 全站由深色 HUD 风改为浅色企业风（白卡 + 蓝主色 `#1677ff`），不引入新 UI 库。
- 做法：`frontend/tailwind.config.js` **保留类名、重定义色值**（`ink` 背景层、`slate` 文字层反转、`cyan`→品牌蓝、`acid`→成功绿、`edge`→浅灰边框），使全站大量硬编码类自动生效；`frontend/src/index.css` 改为浅色基础样式；`components/ui.tsx` 调整按钮/卡片/进度条/开关等变体；其余页面按需替换 `text-white`→`text-slate-100`、`bg-white/*`→`bg-black/*` 等。

### 2. 使用者门户重做（`frontend/src/pages/SitePortal.tsx`）
- 左侧菜单布局：我的站点 / 资源与额度 / 接入 AI 工具 / API Token（对齐参考原型的后台形态）。
- 站点从卡片改为表格 list：站点（名称+描述）/ 状态 / 访问链接 / 操作。
- 文案去技术化：界面不出现 Schema、Bucket、Function、个人空间、租户等词（Agent 提示词内保留技术规范）。
- `frontend/src/components/ConnectModal.tsx`（新增）：「接入 AI 编程工具」弹窗——生成接入 Token、一键复制含 Token 的 `mcp.json`；另提供 Skill 兜底入口。

### 3. 管理端简化
- `frontend/src/components/Layout.tsx`：主导航只留 全局总览 / 站点管理 / 平台账号 / 初始化向导 / 设置与预检；其余（地域总览、资源池、实例、容量、任务、池成本）收进可折叠的「高级运维」，功能不删。
- `frontend/src/pages/SetupWizard.tsx`（新增，`/setup`）：初始化向导。管理员只选地域，前端按序调用现有 admin API 完成 创建地域 → 开放门户（单租）→ 启用资源池 → 准备资源（预热）→ 写站点默认配置 → 环境预检；每步幂等（已就绪则跳过），文案用「准备资源 / 备用资源」。
- `frontend/src/pages/AdminSites.tsx`：站点表精简为 5 列（站点 / 所有者 / 状态 / 访问链接 / 操作），技术细节收进悬停提示；新增 `所有者` 下拉 + `关键词` 横向筛选栏。
- `frontend/src/pages/Users.tsx`：新增筛选（关键词 / 角色 / 门户模式 / 状态）；操作栏新增「停用 / 启用」按钮（当前登录账号自身不可停用）。
- `frontend/src/pages/Login.tsx`、`Portal.tsx` 等：文案去技术化。

### 4. 远程 MCP 接入（`edge/index.ts` 的 `/mcp` 路由，挂在 pool-api 内）
- 地址：`https://<控制面实例域名>/functions/v1/pool-api/mcp`，**不需单独部署服务**。
- 鉴权：强制 API Token（`pctl_`，`Authorization: Bearer`），拒绝 cookie 会话。
- 协议：手写最小 JSON-RPC（`initialize` / `tools/list` / `tools/call` / `ping`），无状态单 POST，返回 `application/json`；`initialize` 的 `instructions` 字段内嵌了原 Skill 的发布流程与硬规范（Agent 连上即得，无需安装 Skill）。
- 工具（12）：`whoami`、`list_sites`、`get_site_status`、`create_site`、`get_site_context`、`run_site_sql`、`deploy_site_function`、`report_deployed`、`enable_site`、`disable_site`、`delete_site`、`request_expansion`。
- 多数工具直接复用现有 REST handler；`run_site_sql` / `deploy_site_function` 由服务端代执行，`service key` 不下发到客户端：
  - `run_site_sql`：对每个站点幂等创建受限角色 `mcp_<schema>`（只授本站点 schema 的 usage/create，revoke public），执行时 `begin; set local role …; set local search_path …; <SQL>; commit`；并拒绝事务控制语句与 `set/reset role`、`copy … program`。
  - `deploy_site_function`：接收 Agent 传的源码文件，服务端拼 multipart 部署到固定 `function_slug`（禁自传 slug），元数据带 `verify_jwt:false`，并复用 `siteCaptureFunctionSnapshot` 存快照。
  - `get_site_context`：只返回 supabase_url / anon_key / schema / bucket / prefix / function_slug / 访问 URL，**不含 service_key**。

### 5. cn-guangzhou 地域 endpoint 补丁（环境相关，可按需保留）
- `edge/index.ts`：`rdsaiEndpoint()` 将 `cn-guangzhou` 从中心入口集合移除、新增 `vpcEndpoint()`（广州走 `rdsai.cn-guangzhou.aliyuncs.com` / `vpc.cn-guangzhou.aliyuncs.com`）。
- `edge/resolve_instance.py`：`shared_rdsai_regions` 去掉 `cn-guangzhou`。

### 6. 端到端测试脚本
- `edge/tests/mcp_e2e.py`：覆盖 MCP 全链路（initialize → tools/list → 鉴权拒绝 → create_site → 就绪轮询 → get_site_context → run_site_sql 建表/RLS → 越权 SQL 拒绝 → deploy_site_function → report_deployed → 访问 URL → delete_site）。
- 运行前需设置环境变量：`MCP_TEST_BASE`（`https://<域名>/functions/v1/pool-api`）、`MCP_TEST_PASS`（测试账号密码）、`RDS_POOL_CONSOLE_ADMIN_USER` / `RDS_POOL_CONSOLE_ADMIN_PASSWORD`（用于登录创建测试账号与预热）。脚本不含任何硬编码凭据。

## 部署方式

与上游一致，使用 `edge/bootstrap.sh` / `edge/upgrade.sh`。
因为改了前端源码，升级时需从源码构建 UI：

```bash
DEPLOY_UI=source ./edge/upgrade.sh
```

（`edge/deploy.sh` 已处理 `VITE_BASE_PATH=/functions/v1/pool-ui/` 与 `edge/build-ui.mjs` 打包。）

> 注意：一旦采用从源码构建的自定义 UI，上游的 release UI 会被覆盖；合并上游新版本时需带上本分支的 `frontend/src` 与 `tailwind.config.js` 改动。

## MCP 接入（使用者侧）

1. 门户右上角「接入 AI 编程工具」（或菜单项）→ 生成接入 Token（scope 需 `instances:read`、`instances:apply`、`credentials:read`）→ 复制配置写入本机 AI 编程工具的 MCP 设置（如 Qoder `mcp.json`）：

```json
{
  "mcpServers": {
    "rds-supabase": {
      "url": "https://<控制面实例域名>/functions/v1/pool-api/mcp",
      "headers": { "Authorization": "Bearer pctl_…" }
    }
  }
}
```

2. 连接后对 Agent 说「把这个应用发布到平台」即可；Agent 会按 `initialize` 的 `instructions` 完成创建站点、建表/RLS、部署函数与上线。

## 与上游合并时的 review 重点

- `edge/index.ts`：MCP 段落（`MCP_TOOLS` / `mcpCallTool` / `handleMcp` / `/mcp` 路由）、`run_site_sql` 的受限角色与 SQL 拒绝规则、`deploy_site_function` 的 multipart 与快照调用、以及 cn-guangzhou endpoint 补丁。
- `frontend/`：主题色值重定义依赖「保留类名、改色值」策略，若上游调整页面类名需同步检查对比度；门户与管理端的去技术化文案。
- `sitePortal` 与 `ConnectModal` 依赖的 portal API 字段（`site_quota`、`pending_expansion` 等）未改动。

## 已知限制

- 同源 Skill 下载包未构建（需设置 `RDS_SUPABASE_BUILDER_ZIP`），`ConnectModal` 的 Skill 兜底标签暂不显示下载卡；MCP 为主路径不受影响。
- `run_site_sql` 禁止事务控制与角色切换语句；复杂迁移脚本请拆分或走管理端。
- 函数部署后实例网关配置刷新有数秒延迟，裸 URL 刚部署时可能短暂 401，稍后放行。
- 平台暂无删除账号接口，只能停用。
