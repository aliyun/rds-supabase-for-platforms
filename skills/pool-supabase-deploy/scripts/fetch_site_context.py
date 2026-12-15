#!/usr/bin/env python3
"""Create or reuse an RDS Supabase site and fetch its deploy context.

Uses a portal API token (pctl_...) against:
  GET  /api/v1/portal/sites/lookup?name=...
  POST /api/v1/portal/sites
  GET  /api/v1/portal/sites/{site_id}
  GET  /api/v1/portal/sites/{site_id}/deploy-context

Writes RDS_SUPABASE_* and RDS_SITE_* variables into a 0600 env file.
"""
from __future__ import annotations

import argparse
import json
import os
import stat
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


def mask(value: str) -> str:
    if not value:
        return ""
    if len(value) <= 12:
        return "***"
    return f"{value[:6]}...{value[-4:]}"


def api(url: str, token: str, method: str, path: str, body: dict | None = None, timeout: int = 30) -> tuple[int, dict]:
    endpoint = f"{url.rstrip('/')}{path}"
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/json",
    }
    if body is not None:
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(endpoint, method=method, headers=headers, data=data)
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read().decode("utf-8")
            return response.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            payload = {"detail": raw or str(exc.reason)}
        return exc.code, payload
    except urllib.error.URLError as exc:
        raise SystemExit(f"无法连接门户 API：{exc.reason}") from exc


def shell_quote(value: str) -> str:
    if not value:
        return "''"
    if all(char.isalnum() or char in "._:/@%+-" for char in value):
        return value
    return "'" + value.replace("'", "'\"'\"'") + "'"


def wait_site_ready(url: str, token: str, site_id: str, timeout: int) -> dict:
    deadline = time.time() + max(5, timeout)
    last_status = ""
    while time.time() < deadline:
        status, payload = api(url, token, "GET", f"/api/v1/portal/sites/{site_id}")
        if status != 200:
            raise SystemExit(f"查询站点失败（HTTP {status}）：{payload.get('detail') or payload}")
        site_status = str(payload.get("status") or "")
        if site_status != last_status:
            print(f"[site] {site_status}", file=sys.stderr)
            last_status = site_status
        if site_status in ("pending_deploy", "active"):
            return payload
        if site_status == "failed":
            raise SystemExit(f"站点初始化失败：{payload.get('error') or 'unknown error'}")
        time.sleep(2)
    raise SystemExit(f"等待站点资源就绪超时（{timeout}s），当前状态：{last_status}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default=os.environ.get("POOL_DEPLOY_URL", ""), help="门户 API Base，例如 https://host/functions/v1/pool-api")
    parser.add_argument("--token", default=os.environ.get("POOL_DEPLOY_TOKEN", ""), help="API Token（建议用环境变量）")
    parser.add_argument("--name", help="站点名称；不存在时创建")
    parser.add_argument("--description", default="", help="站点描述，最多 300 字")
    parser.add_argument("--site-id", default="", help="已有站点 ID；设置后直接获取该站点上下文")
    parser.add_argument("--overwrite", action="store_true", help="站点已存在时复用覆盖，不询问")
    parser.add_argument("--lookup-only", action="store_true", help="只检查站点是否存在并输出 JSON")
    parser.add_argument("--env-file", default=".deploy.env", help="输出 env 文件路径，默认 .deploy.env")
    parser.add_argument("--print-env", action="store_true", help="把 export 行打印到 stdout（仅在受控终端使用）")
    parser.add_argument("--json", action="store_true", help="输出完整上下文 JSON（包含密钥）")
    parser.add_argument("--wait-timeout", type=int, default=240, help="等待站点初始化完成的秒数")
    args = parser.parse_args()

    if not args.url or not args.token:
        raise SystemExit("缺少 --url（或 POOL_DEPLOY_URL）和 --token（或 POOL_DEPLOY_TOKEN）")
    if not args.site_id and not args.name:
        raise SystemExit("需要 --name 或 --site-id")

    site = None
    if args.site_id:
        status, site = api(args.url, args.token, "GET", f"/api/v1/portal/sites/{args.site_id}")
        if status != 200:
            raise SystemExit(f"站点不存在（HTTP {status}）：{site.get('detail') or site}")
        site_id = args.site_id
    else:
        name = args.name.strip()
        if not name:
            raise SystemExit("站点名称不能为空")
        lookup_path = f"/api/v1/portal/sites/lookup?name={urllib.parse.quote(name)}"
        status, lookup = api(args.url, args.token, "GET", lookup_path)
        if status == 403 and "站点模式" in str(lookup.get("detail") or ""):
            raise SystemExit("当前账号不是站点模式；应用模式请使用 fetch_deploy_context.py")
        if status != 200:
            raise SystemExit(f"查询站点失败（HTTP {status}）：{lookup.get('detail') or lookup}")
        if args.lookup_only:
            print(json.dumps(lookup, ensure_ascii=False, indent=2))
            return
        if lookup.get("exists"):
            if not args.overwrite:
                existing = lookup.get("site") or {}
                print(
                    "站点已存在："
                    f"{existing.get('name')} ({existing.get('id')})。"
                    "请选择覆盖（追加 --overwrite）或更换站点名称重新创建。"
                )
                raise SystemExit(3)
            site = lookup["site"]
            site_id = str(site["id"])
            if args.description:
                patch_status, patched = api(
                    args.url, args.token, "PATCH", f"/api/v1/portal/sites/{site_id}", {"description": args.description}
                )
                if patch_status == 200:
                    site = patched
            print(f"复用已有站点：{site.get('name')} ({site_id})")
        else:
            status, created = api(
                args.url,
                args.token,
                "POST",
                "/api/v1/portal/sites",
                {"name": name, "description": args.description or ""},
            )
            if status not in (200, 201):
                raise SystemExit(f"创建站点失败（HTTP {status}）：{created.get('detail') or created}")
            site = created.get("site") or {}
            site_id = str(site.get("id") or "")
            print(f"站点已创建：{site.get('name')} ({site_id})，task={created.get('task_id')}")
        if args.lookup_only:
            print(json.dumps({"exists": lookup.get("exists"), "site": site}, ensure_ascii=False, indent=2))
            return

    site = wait_site_ready(args.url, args.token, site_id, args.wait_timeout)
    status, context = api(args.url, args.token, "GET", f"/api/v1/portal/sites/{site_id}/deploy-context")
    if status != 200:
        raise SystemExit(f"获取站点部署上下文失败（HTTP {status}）：{context.get('detail') or context}")
    required = ["supabase_url", "anon_key", "service_key", "schema_name", "storage_bucket", "function_slug"]
    missing = [key for key in required if not context.get(key)]
    if missing:
        raise SystemExit(f"部署上下文缺少字段：{', '.join(missing)}")

    if args.json:
        print(json.dumps(context, ensure_ascii=False, indent=2))
    else:
        print(f"站点        {context.get('site_name')} ({context.get('site_id')})")
        print(f"Supabase    {context.get('supabase_url')}")
        print(f"Schema      {context.get('schema_name')}")
        print(f"Bucket      {context.get('storage_bucket')} / {context.get('storage_prefix')}")
        print(f"Function    {context.get('function_slug')}")
        print(f"Anon Key    {mask(str(context.get('anon_key')))}")
        print(f"Service Key {mask(str(context.get('service_key')))}")
        print(f"网络        {context.get('network', {}).get('mode')} / {context.get('network', {}).get('state')}")

    env_lines = [
        f"export RDS_SUPABASE_URL={shell_quote(str(context['supabase_url']))}",
        f"export RDS_SUPABASE_ANON_KEY={shell_quote(str(context['anon_key']))}",
        f"export RDS_SUPABASE_SERVICE_KEY={shell_quote(str(context['service_key']))}",
        f"export RDS_SUPABASE_SCHEMA={shell_quote(str(context['schema_name']))}",
        f"export RDS_SUPABASE_STORAGE_BUCKET={shell_quote(str(context['storage_bucket']))}",
        f"export RDS_SUPABASE_STORAGE_PREFIX={shell_quote(str(context.get('storage_prefix') or ''))}",
        f"export RDS_SITE_ID={shell_quote(str(context['site_id']))}",
        f"export RDS_SITE_NAME={shell_quote(str(context.get('site_name') or site.get('name') or ''))}",
        f"export RDS_SITE_FUNCTION_SLUG={shell_quote(str(context['function_slug']))}",
    ]
    if args.print_env:
        print("\n".join(env_lines))
    elif args.env_file:
        path = Path(args.env_file)
        path.write_text("\n".join(env_lines) + "\n", encoding="utf-8")
        path.chmod(stat.S_IRUSR | stat.S_IWUSR)
        print(f"已写入 {path}（0600）。使用后请删除。")


if __name__ == "__main__":
    main()
