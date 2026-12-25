# RDS Supabase For Platforms

[中文](README.md) | English

RDS Supabase For Platforms is an experimental control plane for pre-warming Supabase instances into a cold pool and allocating them on demand. Instances are created in the background, frozen in the pool and woken up when an application requests one, avoiding the wait of creating an instance from scratch.

Admin console in mock mode (`full`):

![Admin console in mock mode (full)](docs/images/dashboard-mock.png)

Admin console in mock mode (`lite`):

![Admin console in mock mode (lite)](docs/images/dashboard-mock-lite.png)

> **Experimental.** This project is not production-ready and provides no SLA.
>
> **Not an official Supabase product.** This project is an Alibaba Cloud open-source project and is not affiliated with, endorsed by, or sponsored by Supabase, Inc.
>
> **Cost warning.** `mock` mode does not create business PG/Supabase resources. `real` mode creates billable cloud resources. Use a dedicated test account and budget alerts. The public `bootstrap.sh` defaults to `mock`.

## Features

- Multi-region single-tenant and shared PostgreSQL pools.
- Prewarm -> cold pool -> allocate/wake -> return lifecycle.
- Shared PostgreSQL discovery, creation, capacity ratio management and optional cloud deletion.
- Admin console and user portal with separate permission boundaries.
- Two UI modes: `ui_mode=full` (complete dark UI) and `ui_mode=lite` (simplified light UI). Site users default to `lite`; app users and admins default to `full`; each user can switch modes from the user menu. Both modes share the same UI artifact, API permissions and data.
- Simplified portal and admin console: user portals use a shared left sidebar; `lite` adds a light enterprise theme, a concise site table and a "Connect AI tools" entry. In `lite`, the admin console keeps core navigation (global overview, sites, accounts, setup wizard, settings/preflight) and moves other operations into a collapsible "Advanced operations" group (`full` keeps the complete navigation). Site lists filter by keyword/owner; user lists filter by keyword/role/portal-mode/status, and accounts can be disabled/enabled.
- Setup wizard: `/setup` idempotently creates a region, opens the single-tenant portal, enables the pool, prewarms resources, writes site defaults and runs preflight checks, skipping steps that are already complete.
- PAT authentication and `poolctl` CLI for user automation.
- Task orchestration, retries, self-healing, API audit, pool cost views with per-user allocation estimates, and SSE real-time status.
- Real and mock cloud adapters.
- Agent Runtime is enabled by default for newly prewarmed pooled instances and on return when needed.
- PostgreSQL tags can be set at creation and fully synchronized for existing single and shared PGs.
- Users can view Studio and Agent Runtime URLs; Studio credentials are generated per instance with audited reveal and return-time initialization.
- Application metadata (name, description, owner, space) is stored independently from resource instances; descriptions are editable.
- Site mode and App mode: `portal_mode` selects one long-lived mode per user with no cross-mode resource migration. In `sites` mode users only see sites; each site maps to one Edge Function, one isolated database schema and one isolated storage bucket, and always uses the single-tenant pool. Hidden resource groups are packed up to 5 sites each. Disable uses a function source snapshot; deleting the last site archives the hidden group and returns its instance. `apps` mode keeps and continues iterating the existing app/instance experience; admins can expose either the shared pool or the single-tenant pool per region.
- Per-user quotas and personal spaces: `per_app` is unlimited by default with an optional quota; `per_space` provides a logical allowance, one app per instance, and expansion requests with admin approval. Site mode defaults to `per_space` and also supports `per_app`.
- Suspected-idle reminders based on portal activity, delivered to DingTalk through an outbox; no automatic reclaim, and users can mark an app/site as active.
- Agent deployment entry: a site/app deploy-context API plus the `pool-supabase-deploy` skill (bundled `poolctl`) validates portal mode, creates/reuses a site or app, waits until ready, fetches the deploy context and writes a `0600` `.deploy.env`; agents then reuse `rds-supabase-builder` for DDL, RLS and Edge Functions inside the site's isolated schema/storage namespace.
- AI tool access and remote MCP: in `lite` mode, the portal's "Connect AI tools" dialog creates a token and copies an `mcp.json`; `pool-api` exposes a stateless `/mcp` endpoint (PAT Bearer authentication) with 12 tools for site lifecycle, deploy context, restricted SQL execution and function deployment. `service_key` is never returned to clients, and SQL/function deployment are executed server-side.

## Architecture

```mermaid
flowchart LR
  Admin["Admin console"] --> UI["pool-ui<br/>Edge Function"]
  User["User portal / poolctl"] --> UI
  UI --> API["pool-api<br/>Edge Function"]
  Admin --> API
  User --> API
  API --> DB[("Control PostgreSQL")]
  API --> RDS["RDS / RdsAi OpenAPI"]
  RDS --> PG["PostgreSQL"]
  RDS --> SB["Supabase instances"]
```

The control plane runs on RDS Supabase Edge Functions. `pg_cron` and `pg_net`
drive the worker. See [docs/architecture.md](docs/architecture.md) for details.

## Quick start

Prerequisites:

- An existing RDS Supabase control-plane instance with Agent Runtime enabled.
- An HTTPS domain or reachable instance endpoint.
- Python 3.9+, Node.js 20.19+, npm, curl, bash (Node/npm are only required for source UI builds; not required when using a release artifact).
- Alibaba Cloud RAM AK/SK with the permissions in [docs/deployment.md](docs/deployment.md).

```bash
export DEPLOY_UI="release"
export POOL_UI_RELEASE_TAG="v0.1.8"

export INSTANCE_NAME="ra-supabase-xxxxxxxx"
export POOL_ADMIN_PASSWORD="<strong-password>"
export ALIBABA_CLOUD_ACCESS_KEY_ID="<ram-access-key-id>"
export ALIBABA_CLOUD_ACCESS_KEY_SECRET="<ram-access-key-secret>"
export REGION="cn-hangzhou"
export CLOUD_MODE="mock"

# Optional: enable DingTalk alerts. Leave unset to keep alerts internal only.
export DINGTALK_WEBHOOK="https://oapi.dingtalk.com/robot/send?access_token=..."
export DINGTALK_SECRET="SEC..."   # required only for a signed robot

./edge/bootstrap.sh
```

> Release mode requires `pool-ui-v0.1.8.ts` and its `.sha256` to be uploaded to the corresponding GitHub Release.
> For development or before a release exists, use `DEPLOY_UI=source ./edge/bootstrap.sh` (requires Node/npm).
> To update the API only, use `DEPLOY_UI=0 ./edge/bootstrap.sh`.

The script resolves the instance endpoint and service key, creates
`pool_admin` / `pool_control`, writes Edge Secrets, deploys `pool-api` and
`pool-ui`, installs the scheduler and runs a health check.

Open:

```text
Admin console:  https://<domain>/functions/v1/pool-ui/
User portal:    https://<domain>/functions/v1/pool-ui/portal
API:            https://<domain>/functions/v1/pool-api/api
```

First setup: create the first admin account in the admin console, then use the
`/setup` wizard (or configure manually under Settings → Preflight, Regions &
Pools, and Platform Accounts) to prepare a region, single-tenant pool, resources
and site defaults.

For real cloud resources, explicitly set `CLOUD_MODE=real` and accept the cost
risk. See [docs/deployment.en.md](docs/deployment.en.md) for the concise
English deployment guide and [docs/deployment.md](docs/deployment.md) for the
full guide.

## Upgrade / recover an existing instance

There is no need to rerun `bootstrap.sh` on an existing instance. With `edge/.bootstrap.env`, select the release UI and version explicitly (the file may still pin an older tag):

```bash
DEPLOY_UI="release" \
POOL_UI_RELEASE_TAG="v0.1.8" \
./edge/upgrade.sh
```

To keep the UI settings saved in `.bootstrap.env`, you can also run `./edge/upgrade.sh` directly. Explicit `DEPLOY_UI` / `POOL_UI_RELEASE_TAG` values override the saved values; otherwise the saved values are used, and `DEPLOY_UI` falls back to `release` if absent from the file. The script updates `pool-api`, `pool-ui`, `pool-notifier` and the watchdog, and runs a health check.

Without `.bootstrap.env`, provide the instance name, region and AK/SK:

```bash
DEPLOY_UI="release" \
POOL_UI_RELEASE_TAG="v0.1.8" \
INSTANCE_NAME="ra-xxxxxxxx" \
REGION="cn-shanghai" \
ALIBABA_CLOUD_ACCESS_KEY_ID="<AK>" \
ALIBABA_CLOUD_ACCESS_KEY_SECRET="<SK>" \
WORKER_TOKEN="<existing worker token>" \
./edge/upgrade.sh
```

If the existing `WORKER_TOKEN` is unavailable, there is no need to recover it. Reset it with:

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

The script generates a new token, updates the Edge Secret, redeploys and re-hooks the scheduler. The old token stops working after the upgrade and background tasks may pause for about a minute, but task records are preserved; JWT secrets, database passwords and pool data are not changed.

To add or replace DingTalk alerting:

```bash
DINGTALK_WEBHOOK="https://..." DINGTALK_SECRET="SEC..." ./edge/upgrade.sh
```

After a no-bootstrap upgrade, the script saves the deployment coordinates and token to `.bootstrap.env` (0600, ignored by Git). Do not use `bootstrap.sh` for upgrades or recovery on an existing instance.

## User API and CLI

Create a PAT in the portal, then:

```bash
python3 -m pip install -e cli
poolctl login --url https://<domain>/functions/v1/pool-api --token pctl_xxx
poolctl regions
poolctl apply --region cn-hangzhou --mode shared --app my-app \
  --description "Orders backend" --allow-cidr 203.0.113.10/32 --wait
poolctl connect my-app --env
poolctl network my-app
poolctl describe my-app --text "Orders and inventory service"
poolctl mark-active my-app
poolctl space
poolctl space --request 2 --message "Two new business apps"
poolctl release my-app --yes --wait
```

`space` is only available to `per_space` accounts; `per_app` accounts receive
"personal space not enabled".

Site mode (`portal_mode=sites`) uses site commands:

```bash
poolctl sites
poolctl site-create --name "Employee survey" --description "Collect feedback"
poolctl site-context "Employee survey" --env
poolctl site-describe "Employee survey" --text "Updated description"
poolctl site-mark-active "Employee survey"
poolctl site-disable "Employee survey" --wait
poolctl site-enable "Employee survey" --wait
poolctl site-delete "Employee survey" --yes --wait
```

### Agent deployment skill

The portal generates a mode-specific agent prompt. The companion skill lives in
`skills/pool-supabase-deploy` and bundles `poolctl` plus a wrapper script. In
`sites` mode `poolctl site-bootstrap` performs lookup/create/reuse, waits for
the site, fetches the site context (schema, bucket, function slug) and writes a
`0600` `.deploy.env`; after deployment, `poolctl site-report-deployed` marks the
site active. In `apps` mode `poolctl app-bootstrap` creates/reuses the app and
fetches the deploy context. Both reuse `rds-supabase-builder` (`run_sql.py`,
`functions.py`, `verify_rls.py`). Install both skills for the agent and set
`POOL_DEPLOY_URL` and `POOL_DEPLOY_TOKEN` in its environment; never commit the
token.

Site mode enables public access by default and does not expose a per-site
network switch. New sites use the admin defaults under Settings → Site mode
defaults and always allocate from the single-tenant pool. App mode keeps the
existing app/instance and allowlist flow and can expose the shared pool or the
single-tenant pool per region.

Run:

```bash
RDS_SUPABASE_BUILDER_ZIP=/path/to/rds-supabase-builder-v1.1.3.zip \
  ./scripts/build-skill-release.sh v0.1.8
```

This produces `pool-supabase-deploy-v0.1.8.zip` and its `.sha256`. The archive
contains `pool-supabase-deploy` (with bundled `poolctl` and wrapper script) and
`rds-supabase-builder`. UI builds stage
the same package under `frontend/public/skills/`, so `pool-ui` can serve it
same-origin. The portal keeps "copy deployment prompt" as the primary action
and offers the complete package as an optional download.

Use `--public` for all-Internet access when the pool policy allows it. Cold
instances and returns reset the Supabase instance allowlist to `127.0.0.1`.
See [docs/api.md](docs/api.md).

### Remote MCP access

Site-mode users can create a PAT in the portal (`instances:read`,
`instances:apply` and `credentials:read` are recommended). In `lite` mode, the
"Connect AI tools" dialog can copy the generated `mcp.json` directly; paste the
configuration into your local AI coding tool. No extra service is required.

- Endpoint: `https://<control-plane-domain>/functions/v1/pool-api/mcp` (the
  `/api/mcp` alias is also accepted).
- Authentication: API Token only (`Authorization: Bearer pctl_...`); cookie
  sessions are rejected.
- Protocol: stateless Streamable HTTP / JSON-RPC over a single POST, supporting
  `initialize`, `tools/list`, `tools/call` and `ping`.
- Tools (12): `whoami`, `list_sites`, `get_site_status`, `create_site`,
  `get_site_context`, `run_site_sql`, `deploy_site_function`,
  `report_deployed`, `enable_site`, `disable_site`, `delete_site` and
  `request_expansion`. Call `whoami` first to confirm `portal_mode=sites` and
  remaining quota.
- `initialize.instructions` embeds the site publishing workflow and hard
  requirements, so an agent can create the site, run SQL/RLS, deploy the
  function and publish without installing `poolctl` or a Skill locally.

Example MCP configuration:

```json
{
  "mcpServers": {
    "rds-supabase": {
      "url": "https://<control-plane-domain>/functions/v1/pool-api/mcp",
      "headers": { "Authorization": "Bearer pctl_..." }
    }
  }
}
```

Security boundaries:

- `get_site_context` returns `supabase_url`, `anon_key`, schema, bucket/prefix,
  `function_slug` and the site URL, but never the `service_key`.
- `run_site_sql` executes inside the site's isolated schema. It creates a
  restricted `mcp_<schema>` role on demand (only `usage`/`create` on that
  schema, with `public` access revoked), wraps statements in a transaction, and
  rejects transaction control, `set/reset role` and `copy ... program`.
- `deploy_site_function` assembles and deploys to the fixed `function_slug`
  (callers cannot choose another slug), uses `verify_jwt=false` for public
  sites, and captures a function snapshot for disable/enable flows.

## Monitoring and alerts

The control plane records heartbeats for the `pool-api` request layer and the background worker chain. A `pg_cron` watchdog in `supabase_db` writes stale-heartbeat events to `alert_outbox`; a separate `pool-notifier` Edge Function sends DingTalk alerts and recovery notices.

- **`DINGTALK_WEBHOOK` is the external alert switch.** When set, DingTalk delivery is enabled. When omitted, heartbeats, the watchdog and the outbox remain active, but the notifier is not called and the main service is unaffected.
- `DINGTALK_SECRET` is only required when the robot uses signing; a keyword-secured robot does not need it.
- For a new deployment, pass both optional values to `bootstrap.sh`; it writes them to Edge Secrets.
- For an existing deployment, use `./edge/upgrade.sh`. It updates `pool-api` / `pool-ui` / `pool-notifier` and re-hooks the watchdog. Except for an explicit `RESET_WORKER_TOKEN=1`, it does not change Edge Secrets; to add or replace the webhook, run:

```bash
DINGTALK_WEBHOOK="https://..." DINGTALK_SECRET="SEC..." ./edge/upgrade.sh
```

The optional secrets are updated only when `DINGTALK_WEBHOOK` is explicitly provided; otherwise the existing configuration is preserved.
- With no webhook configured, failed delivery does not affect the service; `alert_outbox` remains available for inspection.
- **Suspected-idle reminders** are configured under Settings (enable flag, threshold, repeat period). The worker scans portal activity for `InUse` applications, writes `idle_reminder_outbox`, and `pool-notifier` delivers the message. Nothing is stopped or reclaimed automatically.
- `pool-ui` is a static function and has no heartbeat; monitor it with cloud monitoring or an external uptime check.

Alert text is written for customers: impact and recommended action come first; internal identifiers and heartbeat timestamps are at the end. A recovery notice is sent when service health returns.

## Security

- Keep AK/SK, service keys, JWT secrets and database passwords in Edge Secrets or a local `0600` file. Never commit them.
- `edge/.bootstrap.env` is ignored by Git and contains deployment secrets.
- Supabase instance allowlists are stored in the dedicated `pool_white` group; the instance's `default` group and VPC rules are left untouched.
- Admin sessions use HttpOnly cookies; PATs are stored as hashes with scopes and expiry.
- Users can only access their own instances. Only admins can delete resources.
- Do not publish real credentials, instance IDs or customer data in public content.

## Known limitations

- `run_site_sql` rejects transaction control, role switching and `copy ... program`; split complex migrations or run them from the admin side.
- After deploying a site function, the instance gateway may take a few seconds to refresh; a bare URL can briefly return 401 and succeed on retry.
- There is no account deletion API yet; admins can only disable accounts.
- `full` / `lite` only changes the UI layout and theme; permissions, data and API behavior are identical. Remote MCP is designed for the site publishing flow.

## Development

```bash
cd frontend && npm ci && npm test && npm run build
uvx ruff check cli edge
python3 -m unittest discover -s cli/tests -v
python3 -m unittest discover -s edge/tests -v
```

A local mock development path is documented in [docs/development.md](docs/development.md).

For the MCP end-to-end test, set `MCP_TEST_BASE`, `MCP_TEST_PASS`,
`RDS_POOL_CONSOLE_ADMIN_USER` and `RDS_POOL_CONSOLE_ADMIN_PASSWORD`, then run
`python3 edge/tests/mcp_e2e.py`. The script contains no hard-coded credentials.

## License

Copyright 2026 Alibaba Cloud.

Apache License 2.0. See [LICENSE](LICENSE).
