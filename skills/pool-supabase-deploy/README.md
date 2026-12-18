# pool-supabase-deploy

在 RDS Supabase For Platforms 门户上端到端创建并部署站点或应用的独立 Skill 包。

- `SKILL.md`：Agent 使用的完整流程和限制
- `scripts/poolctl.sh`：调用随包内置的 `poolctl`（也兼容系统已安装的 `poolctl`）
- `poolctl/`：发布包内嵌的门户 CLI（仓库开发时直接使用 `cli/poolctl`）
- 完整发布包内含 `rds-supabase-builder`，负责 SQL、RLS、CRUD 验证、Storage 与 Edge Function 部署

## 站点模式（sites）

```bash
export POOL_DEPLOY_URL="https://<控制面域名>/functions/v1/pool-api"
export POOL_DEPLOY_TOKEN="pctl_xxx"

scripts/poolctl.sh site-bootstrap --name "员工问卷" --description "收集员工反馈" --env-file .deploy.env
set -a; . ./.deploy.env; set +a
# 在 $RDS_SUPABASE_SCHEMA 下建表并配置 RLS，然后部署到 $RDS_SITE_FUNCTION_SLUG
scripts/poolctl.sh site-report-deployed "$RDS_SITE_ID"
rm -f .deploy.env
```

站点已存在时需要显式追加 `--overwrite` 复用原站点；否则询问使用者换一个新站点名。

## 应用模式（apps）

```bash
# 复用已有应用，或唤醒已归还的保留实例
scripts/poolctl.sh app-bootstrap --app orders --env-file .deploy.env

# 新建应用
scripts/poolctl.sh app-bootstrap --app orders --region cn-shanghai --mode shared --public --env-file .deploy.env
```

部署产物边界：

- 站点模式：所有业务表写入站点独立 Schema，不使用 `public`；对象存储使用站点独立 Bucket/前缀。
- 两种模式都不把 `REDIS_URL`、Service Key 或 Token 写入仓库或前端。
