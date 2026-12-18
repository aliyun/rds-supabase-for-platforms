# poolctl

RDS Supabase For Platforms 门户使用者 CLI，用于查看地域/应用/站点、申请与归还实例、获取部署上下文，以及一键创建并准备站点/应用部署环境。

## 安装

```bash
python3 -m pip install -e cli
```

## 配置

优先使用环境变量或 `poolctl login`（不要把 Token 写进仓库）：

```bash
export POOL_DEPLOY_URL="https://<domain>/functions/v1/pool-api"
export POOL_DEPLOY_TOKEN="pctl_xxx"
```

CLI 也接受 `POOLCTL_URL` / `POOLCTL_TOKEN`（优先于 `POOL_DEPLOY_*`）和 `poolctl login --url ... --token ...` 保存的配置。

## 部署入口

站点模式：

```bash
poolctl site-bootstrap --name "员工问卷" --description "收集反馈" --env-file .deploy.env
# 站点已存在时需显式追加 --overwrite 复用
poolctl site-report-deployed
```

应用模式：

```bash
poolctl app-bootstrap --app orders --region cn-shanghai --mode shared --public --env-file .deploy.env
```

`*-bootstrap` 会校验 `portal_mode`、创建/复用资源、等待就绪、读取部署上下文，并写入 `0600` 环境文件（不打印密钥明文）。完整流程见 `skills/pool-supabase-deploy/SKILL.md`。
