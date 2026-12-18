---
name: pool-supabase-deploy
description: 通过 poolctl（RDS Supabase 资源门户 CLI）在本地 Agent 上端到端创建或复用站点/应用、等待资源就绪、获取部署上下文，并复用 rds-supabase-builder 完成建表、RLS、CRUD 验证与 Edge Function 部署。支持 sites 站点模式（自动创建并部署站点）和 apps 应用模式（创建/复用应用）。当用户要求在自己的池化 Supabase 上创建并部署站点、应用、建表或发布函数时使用；不要用于管理端池运维。
---

# pool-supabase-deploy

端到端入口分为两层：

- `poolctl` 负责校验门户模式、查重/创建站点或应用、等待资源就绪、获取部署上下文，并写出 `0600` 的 `.deploy.env`。
- `rds-supabase-builder` 负责 SQL/DDL、RLS、CRUD 验证、Storage 与 Edge Function 部署。

不要自己拼接 curl 调用创建/等待接口；优先使用下方 CLI 命令。

## 前置

- `poolctl` 可用。完整 Skill 包内含 `poolctl/` 与包装脚本，直接使用：
  `POOLCTL="<skill目录>/scripts/poolctl.sh"`；如果系统已安装 `poolctl`，也可以直接用它。
- `rds-supabase-builder` 可用（完整 Skill 包已内嵌）；下文用 `<builder>` 表示该 Skill 目录。
- 使用者在门户创建了 API Token，至少包含 `instances:read`、`instances:apply`、`credentials:read`；更新应用白名单另需 `network:write`。
- 不要把 Token 写进仓库、代码或日志；收尾时删除 `.deploy.env`。

环境变量：

```bash
export POOL_DEPLOY_URL="https://<控制面域名>/functions/v1/pool-api"
export POOL_DEPLOY_TOKEN="pctl_xxx"
```

## 第 0 步：确认门户模式

```bash
"$POOLCTL" whoami --json
```

按返回的 `portal_mode` 选择流程：

- `sites`：站点模式，必须走「站点模式流程」。站点只使用单租户独享池，默认公网可访问，不需要配置白名单。
- `apps`：应用模式，走「应用模式流程」，按地域池模式和网络白名单部署。

## 站点模式流程（`portal_mode = sites`）

### 1. 查重，再创建或复用

先查站点是否已存在：

```bash
"$POOLCTL" site-bootstrap --name "员工问卷" --lookup-only --json
```

- 不存在：直接创建并获取部署上下文：

```bash
"$POOLCTL" site-bootstrap \
  --name "员工问卷" \
  --description "收集员工反馈" \
  --env-file .deploy.env
```

- 已存在：**必须询问使用者选择「复用已有站点」还是「新建站点」**：
  - 复用：追加 `--overwrite`（复用原站点 ID、Schema、Bucket 和函数名；如需更新描述可同时传 `--description`）：

```bash
"$POOLCTL" site-bootstrap --name "员工问卷" --overwrite --env-file .deploy.env
```

  - 新建：让使用者提供新的站点名称，再按不存在流程创建。

`site-bootstrap` 会自动等待站点到 `pending_deploy`/`active`，请求部署上下文并写入 `0600` 的 `.deploy.env`，包含：

```bash
RDS_SUPABASE_URL=https://<实例域名>
RDS_SUPABASE_ANON_KEY=...
RDS_SUPABASE_SERVICE_KEY=...
RDS_SUPABASE_SCHEMA=site_xxx
RDS_SUPABASE_STORAGE_BUCKET=site-xxx
RDS_SUPABASE_STORAGE_PREFIX=site_xxx/
RDS_SITE_ID=site-xxx
RDS_SITE_NAME=员工问卷
RDS_SITE_FUNCTION_SLUG=site-xxx
```

标准输出只显示脱敏摘要；不要用 `cat .deploy.env` 或日志输出完整密钥。若站点已停用，先询问使用者是否启用（`"$POOLCTL" site-enable "员工问卷" --wait`），不要自行启用或删除站点。

### 2. 加载上下文并校验连通

```bash
set -a; . ./.deploy.env; set +a
python3 <builder>/scripts/check_conn.py
```

### 3. 在站点独立 Schema 中建表、配置 RLS

**硬性要求**：

- 所有业务表必须建在 `RDS_SUPABASE_SCHEMA` 指定的 Schema 中，禁止写 `public`。
- 严禁读写其他站点 Schema。
- 对象存储使用 `RDS_SUPABASE_STORAGE_BUCKET`，对象路径统一以 `RDS_SUPABASE_STORAGE_PREFIX` 开头。
- 前端/Edge 代码显式传入 Schema：
  `createClient(url, anonKey, { db: { schema: RDS_SUPABASE_SCHEMA } })`。

示例：

```bash
SCHEMA="$RDS_SUPABASE_SCHEMA"
python3 <builder>/scripts/run_sql.py --sql "create table if not exists ${SCHEMA}.todos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  title text not null,
  done boolean not null default false,
  created_at timestamptz not null default now()
)"
python3 <builder>/scripts/run_sql.py --sql "alter table ${SCHEMA}.todos enable row level security"
python3 <builder>/scripts/run_sql.py --sql "create policy \"todos_owner_all\" on ${SCHEMA}.todos
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())"
python3 <builder>/scripts/run_sql.py --sql "grant select, insert, update, delete on ${SCHEMA}.todos to authenticated"
python3 <builder>/scripts/verify_rls.py --table todos --insert-json '{"title":"probe"}'
```

`crud.py` / `verify_rls.py` 会读取 `RDS_SUPABASE_SCHEMA` 并自动附带 `Accept-Profile` / `Content-Profile`。

### 4. 部署站点 Edge Function

使用固定 `RDS_SITE_FUNCTION_SLUG` 作为 slug，**不要另起 slug**：

```bash
python3 <builder>/scripts/functions.py deploy \
  --slug "$RDS_SITE_FUNCTION_SLUG" \
  --file ./index.ts \
  --verify-jwt false
python3 <builder>/scripts/functions.py invoke \
  --slug "$RDS_SITE_FUNCTION_SLUG" \
  --data '{"msg":"hi"}'
```

对外站点默认 `--verify-jwt false` 让公开 URL 可直接访问；如需登录保护改为 `true` 并在函数内校验 Authorization，不能把 `verify_jwt` 当成唯一安全措施。

函数源码不要写入任何密钥；访问数据库时使用函数内置环境变量或服务端密钥约定，并始终限定在 `RDS_SUPABASE_SCHEMA` 内。

### 5. 上报部署完成与收尾

```bash
"$POOLCTL" site-report-deployed "$RDS_SITE_ID"
rm -f .deploy.env
```

- 上报成功后站点状态变为 `active`，门户显示可访问 URL。
- 提醒使用者：Service Key 只允许在服务端使用；前端只能使用 anon key + RLS。
- 站点停用、启用、删除由门户或 `poolctl` 操作，不要在部署脚本中自行删除站点。

## 应用模式流程（`portal_mode = apps`）

### 1. 创建或复用应用并获取部署上下文

已有应用（或继续部署原应用），直接复用并等待就绪：

```bash
"$POOLCTL" app-bootstrap --app "orders" --env-file .deploy.env
```

- 若应用在使用中：直接复用并获取上下文。
- 若实例已归还为保留状态：自动唤醒并恢复原有地域、池模式与网络白名单。
- 若应用实例正在创建：等待至可用。
- 新建应用必须提供地域和池模式（先用 `"$POOLCTL" regions` 查看）：

```bash
"$POOLCTL" app-bootstrap \
  --app "orders" \
  --region cn-shanghai \
  --mode shared \
  --description "订单服务" \
  --public \
  --env-file .deploy.env
```

- 网络白名单二选一：`--public`，或重复 `--allow-cidr 203.0.113.10/32`（应包含当前 Agent/服务的出口 IP）。如果使用者未说明且无法确定出口 IP，先询问，不要默认开放公网。
- 已存在且正在使用的应用不会由 `app-bootstrap` 修改白名单；需要调整时让使用者确认后执行 `"$POOLCTL" network "orders" --public` 或 `--allow-cidr ...`。

命令会自动写入 `0600` 的 `.deploy.env`：

```bash
RDS_SUPABASE_URL=...
RDS_SUPABASE_ANON_KEY=...
RDS_SUPABASE_SERVICE_KEY=...
RDS_APP_ID=app-xxx
RDS_APP_NAME=orders
RDS_INSTANCE_ID=inst-xxx
```

### 2. 校验并部署

```bash
set -a; . ./.deploy.env; set +a
python3 <builder>/scripts/check_conn.py
python3 <builder>/scripts/run_sql.py --sql "create table if not exists public.todos (...)"
python3 <builder>/scripts/verify_rls.py --table todos --insert-json '{"title":"probe"}'
python3 <builder>/scripts/functions.py deploy --slug hello --file ./index.ts
python3 <builder>/scripts/functions.py invoke --slug hello --data '{"msg":"hi"}'
```

收尾：删除 `.deploy.env`；提醒 Service Key 只能在服务端使用；可用 `"$POOLCTL" mark-active "orders"` 刷新活动时间。应用模式不需要上报部署完成。

## 常见错误

| 现象 | 处理 |
| --- | --- |
| 403 部署上下文包含服务端密钥，仅支持 API Token 调用 | 不能使用浏览器 Cookie，必须用 `Authorization: Bearer pctl_...` |
| 403 API Token 缺少权限 | 让使用者补 `instances:read`、`instances:apply`、`credentials:read`，改白名单需 `network:write` |
| 当前账号不是站点模式 / 当前账号为站点模式 | 用 `whoami --json` 确认 `portal_mode` 并切换对应流程 |
| 站点已存在 | 询问使用者：复用（`--overwrite`）或新建站点名 |
| 站点资源准备失败 / 站点已停用 | 如实告知；停用需使用者确认后用 `site-enable` 启用，失败联系管理员 |
| 站点额度已用完 | 联系管理员扩容/调整配额；确认后重试 |
| 创建新应用需要 --region 和 --mode | 先 `regions` 查看可选地域/池模式，再补参数 |
| 应用正在归还 | 等待归还完成后重试 |
| 冷池暂无可申请实例 | 联系管理员预热或调整池容量 |
| 401/403 访问 Supabase | 检查 Token scope、资源归属与密钥是否对应该实例 |
| RLS 查到 0 行 | 检查策略 `USING` / `WITH CHECK`、JWT 与 `Accept-Profile` Schema |
