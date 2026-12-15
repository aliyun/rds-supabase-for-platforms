---
name: pool-supabase-deploy
description: 通过资源门户 API Token 获取 RDS Supabase 部署上下文，并复用 rds-supabase-builder 完成建表、RLS、CRUD 验证与 Edge Function 部署。支持两种长期门户模式：sites 站点模式（站点列表、独立 Schema 与存储命名空间、固定 function_slug）和 apps 应用模式（应用/实例上下文）。当用户要求在自己的池化 Supabase 实例上部署站点、应用、建表或发布函数时使用；不要用于管理端池运维。
---

# pool-supabase-deploy

给使用者提供一个"薄入口"：从资源门户拿部署上下文，再把具体建表/函数工作交给 `rds-supabase-builder`。

资源门户有两种长期并行、互不迁移的用户模式，先用 `GET /api/v1/portal/overview` 读取 `portal_mode`：

- `sites`：站点模式。用户只管理站点；每个站点对应 1 个 Edge Function、1 个独立 Schema、1 个独立存储 Bucket。优先走「站点模式流程」。
- `apps`：应用模式。沿用应用/实例部署上下文，继续使用原应用流程。

## 前置

- 已安装 `rds-supabase-builder`（提供 `scripts/check_conn.py`、`run_sql.py`、`crud.py`、`verify_rls.py`、`functions.py`）。
- 使用者在门户创建了 API Token，至少包含 `instances:read`、`credentials:read`；部署/更新站点需要 `instances:apply`。
- 站点默认开放公网访问，无需额外配置白名单；应用模式仍按门户白名单配置。

环境变量（不要把 Token 写进仓库或日志）：

```bash
export POOL_DEPLOY_URL="https://<控制面域名>/functions/v1/pool-api"
export POOL_DEPLOY_TOKEN="pctl_xxx"
```

---

## 站点模式流程（`portal_mode = sites`）

### 1. 查重、创建或覆盖站点

先查询站点是否已存在：

```bash
python3 scripts/fetch_site_context.py --name "员工问卷" --lookup-only
```

- 不存在：直接创建并等待资源初始化完成：

```bash
python3 scripts/fetch_site_context.py \
  --name "员工问卷" \
  --description "收集员工反馈" \
  --env-file .deploy.env
```

- 已存在：必须询问用户选择「覆盖」还是「新建」：
  - 覆盖：追加 `--overwrite`，复用原站点 ID、Schema、Bucket 和函数名：

```bash
python3 scripts/fetch_site_context.py --name "员工问卷" --overwrite --env-file .deploy.env
```

  - 新建：让用户提供新的站点名称，再按不存在流程创建。

脚本会自动轮询站点状态直到 `pending_deploy` 或 `active`，然后请求站点部署上下文并写入 `0600` 的 `.deploy.env`，包含：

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

标准输出只显示脱敏信息；`--print-env` / `--json` 会输出密钥，仅在受控终端使用。

### 2. 校验连通与密钥

```bash
set -a; . ./.deploy.env; set +a
python3 <rds-supabase-builder>/scripts/check_conn.py
```

### 3. 在站点独立 Schema 中建表、配置 RLS

**硬性要求**：

- 所有业务表必须建在 `RDS_SUPABASE_SCHEMA` 指定的 Schema 中，禁止写 `public`。
- 严禁读写其他站点 Schema。
- 对象存储使用 `RDS_SUPABASE_STORAGE_BUCKET`，对象路径统一以 `RDS_SUPABASE_STORAGE_PREFIX` 开头。
- 生成前端/Edge 代码时显式传入 Schema：
  `createClient(url, anonKey, { db: { schema: RDS_SUPABASE_SCHEMA } })`。

示例：

```bash
SCHEMA="$RDS_SUPABASE_SCHEMA"
python3 <rds-supabase-builder>/scripts/run_sql.py --sql "create table if not exists ${SCHEMA}.todos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid(),
  title text not null,
  done boolean not null default false,
  created_at timestamptz not null default now()
)"
python3 <rds-supabase-builder>/scripts/run_sql.py --sql "alter table ${SCHEMA}.todos enable row level security"
python3 <rds-supabase-builder>/scripts/run_sql.py --sql "create policy \"todos_owner_all\" on ${SCHEMA}.todos
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())"
python3 <rds-supabase-builder>/scripts/run_sql.py --sql "grant select, insert, update, delete on ${SCHEMA}.todos to authenticated"
python3 <rds-supabase-builder>/scripts/verify_rls.py --table todos --insert-json '{"title":"probe"}'
```

`crud.py` / `verify_rls.py` 会读取 `RDS_SUPABASE_SCHEMA` 并自动附带 `Accept-Profile` / `Content-Profile`。

### 4. 部署站点 Edge Function

使用上下文中的固定 `RDS_SITE_FUNCTION_SLUG` 作为 slug，**不要另起 slug**：

```bash
python3 <rds-supabase-builder>/scripts/functions.py deploy \
  --slug "$RDS_SITE_FUNCTION_SLUG" \
  --file ./index.ts \
  --verify-jwt false
python3 <rds-supabase-builder>/scripts/functions.py invoke \
  --slug "$RDS_SITE_FUNCTION_SLUG" \
  --data '{"msg":"hi"}'
```

对外站点默认使用 `--verify-jwt false` 让公开 URL 可直接访问；如需登录保护，请改为 `true` 并在函数内部自行校验 Authorization，不能把 `verify_jwt` 当成唯一安全措施。

函数源码中不要写入任何密钥；需要访问数据库时使用函数内置环境变量或服务端密钥约定，并始终限定在 `RDS_SUPABASE_SCHEMA` 内。

### 5. 上报部署完成与收尾

```bash
python3 scripts/report_site_deployed.py --site-id "$RDS_SITE_ID"
rm -f .deploy.env
```

- 上报成功后站点状态变为 `active`，门户会显示可访问 URL。
- 提醒使用者：Service Key 只允许在服务端使用；前端只能使用 anon key + RLS。
- 站点停用、启用、删除由门户或 `poolctl` 操作，不要在部署脚本中自行删除站点函数。

---

## 应用模式流程（`portal_mode = apps`）

应用模式继续使用原实例部署上下文：

```bash
python3 scripts/fetch_deploy_context.py \
  --instance <instance_id> \
  --env-file .deploy.env
```

之后按 `rds-supabase-builder` 流程建表、配置 RLS、部署 Edge Function：

```bash
set -a; . ./.deploy.env; set +a
python3 <rds-supabase-builder>/scripts/check_conn.py
python3 <rds-supabase-builder>/scripts/run_sql.py --sql "create table if not exists public.todos (...)"
python3 <rds-supabase-builder>/scripts/verify_rls.py --table todos --insert-json '{"title":"probe"}'
python3 <rds-supabase-builder>/scripts/functions.py deploy --slug hello --file ./index.ts
python3 <rds-supabase-builder>/scripts/functions.py invoke --slug hello --data '{"msg":"hi"}'
```

收尾：删除 `.deploy.env`；提醒 Service Key 只能在服务端使用；可用 `poolctl mark-active <app>` 刷新活动时间。

## 常见错误

| 现象 | 处理 |
| --- | --- |
| 403 部署上下文包含服务端密钥，仅支持 API Token 调用 | 不能使用浏览器 Cookie，必须用 `Authorization: Bearer pctl_...` |
| 409 当前账号不是站点模式 / 站点模式请使用站点接口 | 用 overview 确认 `portal_mode` 并切换对应流程 |
| 409 站点名称已存在 | 询问用户选择覆盖（`--overwrite`）或新建站点名 |
| 409 站点资源正在准备中 | 等待初始化完成后重新获取部署上下文 |
| 409 站点额度已用完 | 站点模式联系管理员扩容/调整配额；确认后重试 |
| 409 站点已停用 | 先在门户启用站点，再部署 |
| 401/403 访问 Supabase | 检查 Token scope、站点归属与密钥是否对应该实例 |
| RLS 查到 0 行 | 检查策略 `USING` / `WITH CHECK`、JWT 与 `Accept-Profile` Schema |
