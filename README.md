# RDS Supabase For Platforms

[English](README.en.md) | 简体中文

RDS Supabase For Platforms 是一个面向 RDS Supabase 的冷热资源池控制面：后台提前预热并冻结 Supabase 实例形成冷池，应用申请时从冷池快速分配并唤醒，减少现建实例的等待。支持单租户独享 PG、多租共享 PG、多地域、容量水位、任务审计和成本查看。

管理台 Mock 总览（完整版 `full` 模式）：

![管理台 Mock 总览（完整版 full）](docs/images/dashboard-mock.png)

管理台 Mock 总览（简洁版 `lite` 模式）：

![管理台 Mock 总览（简洁版 lite）](docs/images/dashboard-mock-lite.png)

> **项目状态：实验性项目。** 本项目用于验证资源池化交付方式，不提供生产级 SLA。用于生产前请自行完成容量、安全、权限和故障演练。
>
> **非官方 Supabase 项目。** 本项目是阿里云开源项目，不是 Supabase, Inc. 的官方产品，也不代表其立场。Supabase 是其权利人的商标。
>
> **费用警告。** `mock` 模式不会创建 PG / Supabase 业务实例；`real` 模式会真实创建云资源并产生费用。请使用独立测试账号，并配置预算/费用告警。公开仓库的 `bootstrap.sh` 默认使用 `mock`。

## 功能

- **多地域资源池**：每个地域维护单租户池和多租共享池，地域之间实例、任务、容量与成本隔离。
- **冷热池生命周期**：预热 → 冷池 → 申请唤醒 → 归还停冷；支持同应用复用和直接删除。
- **两种资源模式**：
  - 单租户池：每个实例独享 PG；
  - 多租共享池：多个 Supabase 实例共享 PG，只冻结/删除租户，不删除共享 PG。
- **共享 PG 管理**：选择已有 Running PG 或直接新建；支持跨 VPC/AZ 挂载、按负载选择最空闲的 PG、容量比例管理，以及移除时可选删除云上 PG。
- **双角色边界**：管理员管理资源池与生命周期；使用者通过独立门户或 CLI 自助申请、查看连接信息并归还，全程不接触云账号凭证。
- **双界面模式**：`ui_mode` 支持 `full`（完整版深色）与 `lite`（简洁版浅色），站点使用者默认 `lite`，应用使用者和管理员默认 `full`；用户可在右上角用户菜单自行切换。两种模式共用同一套 UI 产物和接口权限，不涉及数据迁移。
- **简化门户与管理台**：使用者门户统一采用左侧导航；`lite` 提供浅色企业风、更简洁的站点表格与「接入 AI 工具」入口。`lite` 模式下管理台主导航收敛为全局总览、站点管理、平台账号、初始化向导、设置与预检，其余运维页收进可折叠的「高级运维」（`full` 保留完整导航）。站点列表支持关键词/所有者筛选，账号列表支持关键词/角色/门户模式/状态筛选，账号支持停用/启用。
- **初始化向导**：管理台 `/setup` 按顺序幂等完成创建地域、开放单租门户、启用资源池、预热资源、写入站点默认配置和环境预检，已就绪的步骤会自动跳过。
- **真实 / Mock 双模式**：Mock 模式用于本地和演示；真实模式调用阿里云 RDS / RdsAi OpenAPI。
- **Agent Runtime**：池级开关默认开启，新预热和未启用的实例归还时会启用沙箱和 Edge Functions。
- **PG 标签**：单租和共享 PG 支持创建时打标签，存量 PG 支持管理员全量同步标签。
- **Studio / Agent Runtime 入口**：使用者可在门户查看 Studio 和 Agent Runtime 地址；Studio 凭据按实例独立生成，支持查看审计和归还初始化。
- **站点模式与应用模式**：`portal_mode` 支持两种长期并行模式（不做资源迁移）。`sites` 模式面向用户只展示站点，每个站点对应 1 个 Edge Function、1 个独立数据库 Schema 和 1 个独立存储 Bucket，固定使用单租独享池；后端的隐藏资源组按 5 个站点容量自动复用/扩组，停用采用函数快照，删除最后站点自动归档并归还实例。`apps` 模式保留应用/实例体验并继续迭代，管理员可按地域开放共享池或单租池。
- **应用元数据**：应用名、描述、所有者和空间独立于资源实例保存；应用描述可编辑，管理端区分应用名与资源名。站点模式内部使用 `site_group` 隐藏应用组，不向用户展示应用概念。
- **按人配额 / 个人空间**：`per_app` 模式默认不限制、可选实例配额；`per_space` 模式提供个人空间逻辑额度、一应用一实例和扩容申请审批。站点模式默认 `per_space`、兼容 `per_app`，站点额度按 `额度组数 × 每组站点数` 展示。
- **疑似闲置提醒**：按门户活动时间识别长期未操作的使用中应用/站点组，写入提醒队列并通过钉钉发送；不自动回收，使用者可“标记为使用中”。
- **Agent 部署入口**：门户提供站点/应用部署入口与 `pool-supabase-deploy` Skill，内置 `poolctl` 完成模式校验、创建/复用、等待就绪、获取部署上下文并写出 `0600` 的 `.deploy.env`；Agent 通过 PAT 获取地址与密钥后复用 `rds-supabase-builder`，在站点独立 Schema 与存储命名空间内建表、配置 RLS 和部署固定 function_slug。
- **AI 工具接入与远程 MCP**：简洁版门户「接入 AI 工具」可生成 Token 并复制 `mcp.json`；`pool-api` 内置无状态远程 MCP 端点 `/mcp`（PAT Bearer 鉴权），提供站点生命周期、部署上下文、受限 SQL 执行和函数部署等 12 个工具；`service_key` 不下发，服务端代执行 SQL 与函数部署。
- **运维能力**：任务状态机、失败重试、自愈巡检、API 审计、池成本统计与使用者成本分摊（按当前/当月资源归属估算）、SSE 实时状态。

## 架构

```mermaid
flowchart LR
  Admin["管理员控制台"] --> UI["pool-ui<br/>Edge Function"]
  User["使用者门户 / poolctl"] --> UI
  UI --> API["pool-api<br/>Edge Function"]
  Admin --> API
  User --> API
  API --> DB[("控制面 PostgreSQL")]
  API --> RDS["RDS / RdsAi OpenAPI"]
  RDS --> PG["PostgreSQL"]
  RDS --> SB["Supabase 实例"]
```

控制面运行在 RDS Supabase Edge Functions 中，直接连接独立 PostgreSQL 数据库；`pg_cron` + `pg_net` 定时触发 worker。详细设计见 [docs/architecture.md](docs/architecture.md)，部署与权限见 [docs/deployment.md](docs/deployment.md)，接口清单见 [docs/api.md](docs/api.md)，英文入口见 [README.en.md](README.en.md)。

## 快速开始

### 前置条件

- 一台已开启 **Agent Runtime** 的 RDS Supabase 控制面实例；
- 可访问的 HTTPS 域名（`*-pb.*.apsaradb.com` 或等价域名）；
- Python 3.9+、Node.js 20.19+、npm、curl、bash（Node/npm 仅源码构建 UI 时需要；使用 Release 产物时不需要）；
- 阿里云 RAM AK/SK，权限要求见 [docs/deployment.md](docs/deployment.md)。

控制面实例由部署者自行创建，脚本不创建控制面实例。

### 部署（默认 Mock）

```bash
export DEPLOY_UI="release"
export POOL_UI_RELEASE_TAG="v0.1.8"

export INSTANCE_NAME="ra-supabase-xxxxxxxx"
export POOL_ADMIN_PASSWORD="<8~32 位，至少包含大写/小写/数字/特殊字符中的三类>"
export ALIBABA_CLOUD_ACCESS_KEY_ID="<RAM 用户 AK>"
export ALIBABA_CLOUD_ACCESS_KEY_SECRET="<RAM 用户 SK>"
export REGION="cn-hangzhou"
export CLOUD_MODE="mock"

# Optional: enable DingTalk alerts. Leave unset to keep alerts internal only.
export DINGTALK_WEBHOOK="https://oapi.dingtalk.com/robot/send?access_token=..."
export DINGTALK_SECRET="SEC..."   # required only for a signed robot

./edge/bootstrap.sh
```

> Release 模式需要对应 GitHub Release 已上传 `pool-ui-v0.1.8.ts` 和 `.sha256`。
> 开发或尚未发布 Release 时，使用源码构建：`DEPLOY_UI=source ./edge/bootstrap.sh`（需要 Node/npm）。
> 只更新 API：`DEPLOY_UI=0 ./edge/bootstrap.sh`。

脚本会自动：

1. 解析实例 HTTPS 域名、service_key 和底层 PG 地址；
2. 通过 RDS API 创建 `pool_admin` 和 `pool_control`；
3. 写入 Edge Secrets、部署 `pool-api` / `pool-ui`；
4. 安装 `pg_cron` / `pg_net` 并挂调度；
5. 执行健康检查。

部署成功后访问：

```text
管理台：https://<domain>/functions/v1/pool-ui/
使用者门户：https://<domain>/functions/v1/pool-ui/portal
API：https://<domain>/functions/v1/pool-api/api
```

### 真实模式

确认使用独立测试账号并接受费用风险后：

```bash
export CLOUD_MODE="real"
./edge/bootstrap.sh
```

真实模式会创建 PG / Supabase 资源。不要在生产账号直接试用；建议先设置预算告警，并在验证后删除测试资源。

### 首次初始化

1. 打开管理台，创建第一个管理员账号；
2. 在「设置与预检」确认真实/Mock 模式并执行预检；
3. 在「地域与资源池」新增地域（VPC / VSwitch）；
4. 共享池添加 Running 的 PG，或对单租户池执行预热；
5. 在「平台账号」创建使用者账号。

也可以打开「初始化向导」(`/setup`)，按顺序幂等完成上述配置，已就绪的步骤会自动跳过。

## 已有实例升级 / 服务异常恢复

已有实例无需重新执行 `bootstrap.sh`。有 `edge/.bootstrap.env` 时，升级到本版本需显式指定 Release UI 和版本（文件中可能仍保存旧 tag）：

```bash
DEPLOY_UI="release" \
POOL_UI_RELEASE_TAG="v0.1.8" \
./edge/upgrade.sh
```

如果只想沿用 `.bootstrap.env` 中保存的 UI 配置，也可以直接执行 `./edge/upgrade.sh`。显式传入的 `DEPLOY_UI` / `POOL_UI_RELEASE_TAG` 优先于文件中的值；未传入时沿用文件值，文件也未保存 `DEPLOY_UI` 时默认 `release`。脚本会更新 `pool-api`、`pool-ui`、`pool-notifier` 和 watchdog，并执行健康检查。

没有 `.bootstrap.env` 时，可以提供实例名、地域和 AK/SK：

```bash
DEPLOY_UI="release" \
POOL_UI_RELEASE_TAG="v0.1.8" \
INSTANCE_NAME="ra-xxxxxxxx" \
REGION="cn-shanghai" \
ALIBABA_CLOUD_ACCESS_KEY_ID="<AK>" \
ALIBABA_CLOUD_ACCESS_KEY_SECRET="<SK>" \
WORKER_TOKEN="<原 worker token>" \
./edge/upgrade.sh
```

如果原 `WORKER_TOKEN` 已丢失，不需要找回，使用下面的命令重置：

```bash
DEPLOY_UI="release" \
POOL_UI_RELEASE_TAG="v0.1.8" \
INSTANCE_NAME="ra-xxxxxxxx" \
REGION="cn-shanghai" \
ALIBABA_CLOUD_ACCESS_KEY_ID="<AK>" \
ALIBABA_CLOUD_ACCESS_KEY_SECRET="<SK>" \
RESET_WORKER_TOKEN=1 \
./edge/upgrade.sh
```

脚本会生成新 token、更新 Edge Secret、重新部署并重挂调度；升级完成后旧 token 会失效，后台任务可能暂停约 1 分钟，但不会丢失任务记录，也不会修改 JWT、数据库密码或池数据。

如果只是新增或更换钉钉告警：

```bash
DINGTALK_WEBHOOK="https://..." DINGTALK_SECRET="SEC..." ./edge/upgrade.sh
```

无 `.bootstrap.env` 升级成功后，脚本会把部署坐标和新 token 保存到该文件（0600，已忽略）。不要用 `bootstrap.sh` 做已有实例的升级或恢复。

## 使用者 API 与 CLI

使用者在门户创建 PAT 后，可通过 CLI 申请、查询和归还实例：

```bash
python3 -m pip install -e cli
poolctl login --url https://<domain>/functions/v1/pool-api --token pctl_xxx
poolctl regions
poolctl apply --region cn-hangzhou --mode shared --app my-app \
  --description "订单系统后端" --allow-cidr 203.0.113.10/32 --wait
poolctl connect my-app --env
poolctl network my-app
poolctl describe my-app --text "订单与库存服务"
poolctl mark-active my-app
poolctl space
poolctl space --request 2 --message "新增两个业务应用"
poolctl release my-app --yes --wait
```

`space` 仅对个人空间账号可用；按应用账号会返回“未启用个人空间”。

站点模式（`portal_mode=sites`）使用站点命令：

```bash
poolctl sites
poolctl site-create --name "员工问卷" --description "收集员工反馈"
poolctl site-context "员工问卷" --env
poolctl site-describe "员工问卷" --text "更新后的描述"
poolctl site-mark-active "员工问卷"
poolctl site-disable "员工问卷" --wait
poolctl site-enable "员工问卷" --wait
poolctl site-delete "员工问卷" --yes --wait
```

### Agent 部署 Skill

门户根据用户模式生成 Agent 指令并提供站点部署入口；配套 Skill 位于 `skills/pool-supabase-deploy`，完整包内置 `poolctl`（也可在仓库中直接使用 `python3 -m poolctl`）。`sites` 模式使用 `site-bootstrap` 查重、创建/复用站点、等待资源就绪并获取站点上下文（Schema/Bucket/Function slug），写入 `0600` 的 `.deploy.env`，部署完成后调用 `site-report-deployed`；`apps` 模式使用 `app-bootstrap` 创建/复用应用并获取部署上下文。两条路径都复用 `rds-supabase-builder` 的 `run_sql.py` / `functions.py` / `verify_rls.py`。将两个 Skill 一起安装到 Agent 的 skills 目录，并在 Agent 环境中设置 `POOL_DEPLOY_URL` 和 `POOL_DEPLOY_TOKEN`（不要把 Token 写进仓库）。

站点模式默认公网访问、无需配置白名单；新建站点使用管理员在「设置与预检 → 站点模式默认配置」中指定的地域和单租独享池。应用模式继续使用原应用/实例流程，并可按地域配置使用共享池或单租池。

发布时执行：

```bash
RDS_SUPABASE_BUILDER_ZIP=/path/to/rds-supabase-builder-v1.1.3.zip \
  ./scripts/build-skill-release.sh v0.1.8
```

产物为 `pool-supabase-deploy-v0.1.8.zip` 和 `.sha256`，zip 内同时包含 `pool-supabase-deploy`（含内置 `poolctl` 与包装脚本）与 `rds-supabase-builder`。UI 构建会把同一个包放到 `frontend/public/skills/`，由 `pool-ui` 同源提供；门户部署弹窗默认以“复制部署指令”为主操作，“下载完整包”作为可选入口。

需要全网访问时可显式使用 `--public`，但仍受池级网络策略控制。冷池和归还时会自动把 Supabase 实例白名单重置为 `127.0.0.1`。Token 只能访问 `/api/v1/portal/*`，不能访问管理端、成本、任务日志或云凭证。详见 [docs/api.md](docs/api.md)。

### 远程 MCP 接入（AI 编程工具）

站点模式使用者可以在门户生成 PAT（建议包含 `instances:read`、`instances:apply`、`credentials:read`；简洁版「接入 AI 工具」可直接复制含 Token 的 `mcp.json`），将配置写入本机 AI 编程工具的 MCP 设置；无需单独部署服务。

- 端点：`https://<控制面实例域名>/functions/v1/pool-api/mcp`（兼容 `/api/mcp` 别名）。
- 鉴权：仅接受 API Token（`Authorization: Bearer pctl_...`），不接受 Cookie 会话。
- 协议：无状态 Streamable HTTP / JSON-RPC，单次 POST 支持 `initialize`、`tools/list`、`tools/call`、`ping`。
- 工具（12 个）：`whoami`、`list_sites`、`get_site_status`、`create_site`、`get_site_context`、`run_site_sql`、`deploy_site_function`、`report_deployed`、`enable_site`、`disable_site`、`delete_site`、`request_expansion`。调用前先用 `whoami` 确认 `portal_mode=sites` 和站点额度。
- `initialize` 响应的 `instructions` 内置站点发布流程与硬规范，Agent 连接后即可创建站点、建表/RLS、部署函数并上线，无需本地安装 `poolctl` 或 Skill。

MCP 配置示例：

```json
{
  "mcpServers": {
    "rds-supabase": {
      "url": "https://<控制面实例域名>/functions/v1/pool-api/mcp",
      "headers": { "Authorization": "Bearer pctl_..." }
    }
  }
}
```

安全边界：

- `get_site_context` 只返回 `supabase_url`、`anon_key`、Schema、Bucket/前缀、`function_slug` 和访问 URL，不返回 `service_key`。
- `run_site_sql` 在站点独立 Schema 内执行：服务端幂等创建受限角色 `mcp_<schema>`（仅授予本站点 Schema 的 `usage`/`create`，并回收该角色在 `public` 的权限），自动包裹事务，并拒绝事务控制语句、`set/reset role` 与 `copy ... program`。
- `deploy_site_function` 由服务端拼装并部署到固定 `function_slug`（不允许自传），公开站点默认 `verify_jwt=false`，并保存函数快照供停用/启用使用。

## 监控与告警

控制面会为 `pool-api` 的 API 请求层和后台 worker 链路维护 heartbeat。`supabase_db` 中的 `pg_cron` watchdog 会在心跳超时后写入 `alert_outbox`，由独立的 `pool-notifier` 发送钉钉告警和恢复通知。

- **`DINGTALK_WEBHOOK` 是外部告警开关**：设置后启用钉钉投递；未设置时 heartbeat、watchdog 和 outbox 仍工作，但不会调用 notifier，也不会影响主业务。
- `DINGTALK_SECRET` 仅在钉钉机器人使用「加签」时需要；使用自定义关键词时可以不配置。
- 首次部署时把这两个变量传给 `bootstrap.sh`，脚本会写入 Edge Secrets。
- 资源池默认开放 Studio 和 Agent Runtime 使用者入口，管理员可在池参数中关闭。
- 存量 InCold 实例可在实例页批量初始化 Studio 凭据；InUse 实例在归还时自动初始化。
- 已有实例重新部署使用 `./edge/upgrade.sh`；它会更新 `pool-api` / `pool-ui` / `pool-notifier` 并重挂 watchdog。除显式 `RESET_WORKER_TOKEN=1` 外不会修改 Edge Secrets；如需新增或更换 webhook，可执行：

```bash
DINGTALK_WEBHOOK="https://..." DINGTALK_SECRET="SEC..." ./edge/upgrade.sh
```

只有显式提供 `DINGTALK_WEBHOOK` 时才会更新相关 Secret，未提供时保留现有配置。
- 未配置 webhook 时不会因为告警投递失败影响服务；`alert_outbox` 中的记录可用于人工排查。
- **疑似闲置提醒**：控制台「设置与预检」可配置开关、阈值和重复周期；worker 只扫描使用中应用的门户活动，命中后写入 `idle_reminder_outbox` 并由 `pool-notifier` 发送，不会自动回收。
- `pool-ui` 是静态资源函数，不参与 heartbeat；建议用云监控或外部 uptime 做探活。

告警文案面向客户说明“业务影响 + 处理建议”，`pool-api` / `pool-worker` 等内部标识和最近心跳时间放在末尾；恢复后会发送恢复通知。

## 配置与安全

- 主要配置通过环境变量注入，示例见 [.env.example](.env.example)。
- AK/SK、service_key、JWT secret、数据库密码和 worker token 只写入 Edge Secrets 或本地 `edge/.bootstrap.env`；该文件权限为 `0600` 且已加入 `.gitignore`。
- 管理台使用 HttpOnly JWT Cookie；PAT 只保存 SHA-256 哈希，支持 scope、有效期和撤销。
- 使用者只能看到并操作自己的实例；删除操作仅管理员可执行。
- 默认 Mock 模式不创建业务云资源；真实模式请使用最小权限 RAM 用户，并避免长期放开 PG 白名单。
- Supabase 实例白名单由生命周期自动维护：冷池 `127.0.0.1`，分配时按使用者 CIDR 放行，归还时先重置再停止。公网开放需要显式选择，并受池级策略控制。
- 白名单使用独立分组 `pool_white`，不会覆盖实例的 `default` 分组及其中已有的 VPC 网段。
- 不要在公开内容中粘贴真实凭证、实例 ID 或客户数据。

## 已知限制

- `run_site_sql` 禁止事务控制、角色切换与 `copy ... program`；复杂迁移脚本请拆分执行或走管理端。
- 站点函数部署后，实例网关配置刷新可能有数秒延迟；刚部署的裸 URL 可能短暂返回 401，稍后重试即可。
- 平台暂未提供删除账号接口，管理台只能停用账号。
- `full` / `lite` 仅切换界面布局与主题，不改变账号权限、数据或 API 行为；远程 MCP 面向站点发布流程。

## 目录

```text
edge/                 Edge Function API、UI 构建、部署脚本
frontend/             管理台 + 使用者门户
cli/                  poolctl CLI
skills/               使用者侧 Agent Skill（pool-supabase-deploy）
docs/                 架构与部署文档
```

## 开发

- 前端：`cd frontend && npm ci && npm test && npm run build`
- Python 检查：`uvx ruff check cli edge`、`python3 -m unittest discover -s cli/tests -v` 和 `python3 -m unittest discover -s edge/tests -v`
- 本地 Mock 环境：见 [docs/development.md](docs/development.md)
- MCP 端到端测试：设置 `MCP_TEST_BASE`、`MCP_TEST_PASS`、`RDS_POOL_CONSOLE_ADMIN_USER`、`RDS_POOL_CONSOLE_ADMIN_PASSWORD` 后运行 `python3 edge/tests/mcp_e2e.py`（脚本不含硬编码凭据）。
- 提交前请用 Mock 模式跑一遍登录、预热、分配、归还和容量展示。

## License

Copyright 2026 Alibaba Cloud.

Apache License 2.0，详见 [LICENSE](LICENSE)。
