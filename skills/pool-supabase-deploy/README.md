# pool-supabase-deploy

在 RDS Supabase For Platforms 门户上部署站点或应用的独立 Skill 包。

- `SKILL.md`：Agent 使用的完整流程和限制
- `scripts/fetch_site_context.py`：站点模式查重、创建/覆盖、等待资源就绪并获取站点部署上下文
- `scripts/report_site_deployed.py`：站点函数部署完成后上报站点为 active
- `scripts/fetch_deploy_context.py`：应用模式的实例部署上下文
- 完整发布包内含 `rds-supabase-builder`，负责 SQL、RLS、CRUD 验证、Storage 与 Edge Function 部署

## 站点模式（sites）

```bash
export POOL_DEPLOY_URL="https://<控制面域名>/functions/v1/pool-api"
export POOL_DEPLOY_TOKEN="pctl_xxx"

python3 scripts/fetch_site_context.py --name "员工问卷" --description "收集员工反馈" --env-file .deploy.env
set -a; . ./.deploy.env; set +a
# 在 $RDS_SUPABASE_SCHEMA 下建表并配置 RLS，然后部署到 $RDS_SITE_FUNCTION_SLUG
python3 scripts/report_site_deployed.py --site-id "$RDS_SITE_ID"
rm -f .deploy.env
```

## 应用模式（apps）

```bash
python3 scripts/fetch_deploy_context.py --instance <instance_id> --env-file .deploy.env
```

部署产物边界：

- 站点模式：所有业务表写入站点独立 Schema，不使用 `public`；对象存储使用站点独立 Bucket/前缀。
- 两种模式都不把 `REDIS_URL`、Service Key 或 Token 写入仓库或前端。
