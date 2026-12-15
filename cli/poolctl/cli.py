from __future__ import annotations

import argparse
import json
import os
import stat
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

CONFIG_DIR = Path(os.environ.get("POOLCTL_CONFIG_DIR") or (Path.home() / ".config" / "poolctl"))
CONFIG_FILE = CONFIG_DIR / "config.json"
DEFAULT_TIMEOUT = 30


class PoolCtlError(RuntimeError):
    pass


def load_config() -> dict[str, str]:
    try:
        data = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def save_config(data: dict[str, str]) -> None:
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    file = CONFIG_FILE
    file.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    file.chmod(stat.S_IRUSR | stat.S_IWUSR)


def resolve_config(args: argparse.Namespace) -> tuple[str, str]:
    config = load_config()
    url = (args.url or os.environ.get("POOLCTL_URL") or config.get("url") or "").rstrip("/")
    token = os.environ.get("POOLCTL_TOKEN") or config.get("token") or ""
    if not url:
        raise PoolCtlError("缺少服务地址，请先执行 poolctl login --url ... --token ...")
    if not token:
        raise PoolCtlError("缺少 API Token，请先执行 poolctl login，或设置 POOLCTL_TOKEN")
    return url, token


def api(
    args: argparse.Namespace,
    method: str,
    path: str,
    body: dict[str, Any] | None = None,
) -> Any:
    url, token = resolve_config(args)
    data = json.dumps(body).encode("utf-8") if body is not None else None
    request = urllib.request.Request(
        f"{url}{path}",
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=DEFAULT_TIMEOUT) as response:
            raw = response.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            payload = json.loads(raw)
            detail = payload.get("detail") or raw
        except json.JSONDecodeError:
            detail = raw or exc.reason
        raise PoolCtlError(f"HTTP {exc.code}: {detail}") from exc
    except urllib.error.URLError as exc:
        raise PoolCtlError(f"无法连接控制面：{exc.reason}") from exc


def output_json(value: Any) -> None:
    print(json.dumps(value, ensure_ascii=False, indent=2))


def output_table(headers: list[str], rows: list[list[Any]]) -> None:
    widths = [len(header) for header in headers]
    for row in rows:
        for index, value in enumerate(row):
            widths[index] = max(widths[index], len(str(value)))
    print("  ".join(header.ljust(widths[index]) for index, header in enumerate(headers)))
    print("  ".join("-" * width for width in widths))
    for row in rows:
        print("  ".join(str(value).ljust(widths[index]) for index, value in enumerate(row)))


def find_app(overview: dict[str, Any], app_name: str) -> dict[str, Any]:
    matches = [item for item in overview.get("instances", []) if item.get("app_name") == app_name]
    if not matches:
        raise PoolCtlError(f"未找到自己的应用：{app_name}")
    return matches[0]


def task_status(args: argparse.Namespace, task_id: str) -> dict[str, Any]:
    return api(args, "GET", f"/api/v1/portal/tasks/{task_id}")


def wait_task(args: argparse.Namespace, task_id: str, quiet: bool = False) -> dict[str, Any]:
    deadline = time.time() + max(1, args.timeout)
    last_message = ""
    while time.time() < deadline:
        task = task_status(args, task_id)
        message = f"{task.get('progress', 0)}% {task.get('message') or ''}".strip()
        if not quiet and message != last_message:
            print(f"[{task.get('status')}] {message}", file=sys.stderr)
            last_message = message
        if task.get("status") == "succeeded":
            return task
        if task.get("status") == "failed":
            raise PoolCtlError(f"任务失败：{task.get('error') or task.get('message') or task_id}")
        time.sleep(2)
    raise PoolCtlError(f"等待任务超时（{args.timeout}s）：{task_id}")


def cmd_login(args: argparse.Namespace) -> None:
    url = (args.url or "").rstrip("/")
    if not url:
        raise PoolCtlError("登录需要 --url")
    if not args.token:
        raise PoolCtlError("登录需要 --token（在门户「API Token」中创建）")
    # 用一个轻量请求验证 token 和地址，验证失败不覆盖原配置。
    previous = load_config()
    save_config({"url": url, "token": args.token})
    try:
        payload = api(args, "GET", "/api/v1/portal/overview")
    except Exception:
        save_config(previous)
        raise
    user = payload.get("user") or {}
    print(f"已登录 {user.get('display_name') or user.get('username')} ({user.get('username')}) @ {url}")


def cmd_whoami(args: argparse.Namespace) -> None:
    payload = api(args, "GET", "/api/v1/portal/overview")
    if args.json:
        output_json({
            "user": payload.get("user") or {},
            "portal_mode": payload.get("portal_mode"),
            "allocation_mode": payload.get("allocation_mode"),
            "quota": payload.get("quota"),
            "space": payload.get("space"),
            "site_quota": payload.get("site_quota"),
        })
        return
    user = payload.get("user") or {}
    mode = payload.get("allocation_mode") or "per_app"
    quota = payload.get("quota") or {}
    space = payload.get("space") or {}
    portal_mode = payload.get("portal_mode") or user.get("portal_mode") or "apps"
    print(f"{user.get('display_name') or user.get('username')}  {user.get('username')}  {user.get('role')}  {portal_mode}")
    if portal_mode == "sites":
        site_quota = payload.get("site_quota") or {}
        limit = site_quota.get("limit")
        quota_display = "不限" if site_quota.get("unlimited") else f"{site_quota.get('used_sites', 0)}/{limit or 0}"
        print(f"站点模式  已用 {site_quota.get('used_sites', 0)} 个站点 · 额度 {quota_display}")
        if mode == "per_space":
            print(f"分配模式  per_space · 空间 {space.get('name') or '-'} · 分组额度 {quota.get('used', 0)}/{quota.get('limit', 0)}")
        else:
            limit_groups = quota.get("limit", 0)
            print(f"分配模式  per_app · 已用 {quota.get('used', 0)} · 配额 {'不限' if not limit_groups else limit_groups}")
        return
    if mode == "per_space":
        print(f"分配模式  per_space · 空间 {space.get('name') or '-'} · 额度 {quota.get('used', 0)}/{quota.get('limit', 0)}")
    else:
        limit = quota.get("limit", 0)
        print(f"分配模式  per_app · 已用 {quota.get('used', 0)} · 配额 {'不限' if not limit else limit}")


def cmd_regions(args: argparse.Namespace) -> None:
    payload = api(args, "GET", "/api/v1/portal/overview")
    if args.json:
        output_json(payload.get("regions") or [])
        return
    rows = []
    for region in payload.get("regions", []):
        for pool in region.get("pools", []):
            rows.append(
                [
                    region.get("region_id", ""),
                    region.get("name", ""),
                    pool.get("mode_label", pool.get("mode", "")),
                    pool.get("available", 0),
                    pool.get("in_use", 0),
                    pool.get("target", 0),
                ]
            )
    if not rows:
        print("当前没有可申请的地域")
        return
    output_table(["REGION", "NAME", "MODE", "AVAILABLE", "IN_USE", "TARGET"], rows)


def cmd_apps(args: argparse.Namespace) -> None:
    payload = api(args, "GET", "/api/v1/portal/overview")
    if args.json:
        output_json(payload.get("instances") or [])
        return
    instances = payload.get("instances") or []
    mode = payload.get("allocation_mode") or "per_app"
    quota = payload.get("quota") or {}
    if mode == "per_space":
        space = payload.get("space") or {}
        print(f"个人空间 {space.get('name') or '-'} · 额度 {quota.get('used', 0)}/{quota.get('limit', 0)}")
    rows = [
        [
            item.get("app_name", ""),
            item.get("region_name", ""),
            item.get("mode", ""),
            item.get("status", ""),
            item.get("space_name") or "-",
            "yes" if item.get("reserved") else "no",
            item.get("id", ""),
            item.get("supabase_instance_id") or "-",
        ]
        for item in instances
    ]
    if not rows:
        print("当前没有应用实例")
        return
    output_table(["APP", "REGION", "MODE", "STATUS", "SPACE", "RESERVED", "INSTANCE", "SUPABASE"], rows)


def cmd_apply(args: argparse.Namespace) -> None:
    network = None
    if args.public:
        network = {"mode": "public", "cidrs": []}
    elif args.allow_cidr:
        network = {"mode": "restricted", "cidrs": args.allow_cidr}
    body = {"region_id": args.region, "app_name": args.app, "mode": args.mode}
    if args.description:
        body["app_description"] = args.description
    if network is not None:
        body["network"] = network
    payload = api(args, "POST", "/api/v1/portal/instances/apply", body)
    if args.json and not args.wait:
        output_json(payload)
        return
    print(
        f"申请已提交：app={args.app} region={args.region} mode={args.mode} "
        f"task={payload.get('task_id')} instance={payload.get('instance_id')}"
    )
    if args.wait:
        wait_task(args, payload["task_id"], quiet=args.json)
        if args.json:
            overview = api(args, "GET", "/api/v1/portal/overview")
            output_json(find_app(overview, args.app))
        else:
            print(f"实例已就绪：{args.app}（{payload.get('instance_id')}）")


def cmd_get(args: argparse.Namespace) -> None:
    deadline = time.time() + max(1, args.timeout)
    while True:
        overview = api(args, "GET", "/api/v1/portal/overview")
        try:
            instance = find_app(overview, args.app)
        except PoolCtlError:
            if not args.wait or time.time() >= deadline:
                raise
            time.sleep(2)
            continue
        if args.json:
            output_json(instance)
            return
        print(f"应用      {instance.get('app_name')}")
        if instance.get("app_description"):
            print(f"描述      {instance.get('app_description')}")
        if instance.get("space_name"):
            print(f"空间      {instance.get('space_name')}")
        print(f"地域      {instance.get('region_name')} / {instance.get('region_id')}")
        print(f"池模式    {instance.get('mode')}")
        print(f"状态      {instance.get('status')}")
        print(f"保留      {'yes' if instance.get('reserved') else 'no'}")
        print(f"实例 ID   {instance.get('id')}")
        print(f"Supabase  {instance.get('supabase_instance_id') or '-'}")
        if instance.get("error"):
            print(f"错误      {instance.get('error')}")
        if not args.wait:
            return
        if instance.get("status") in {"InUse", "InCold", "Failed"}:
            return
        if time.time() >= deadline:
            raise PoolCtlError(f"等待实例就绪超时（{args.timeout}s）")
        time.sleep(2)


def cmd_task(args: argparse.Namespace) -> None:
    task = task_status(args, args.task_id)
    if args.wait:
        task = wait_task(args, args.task_id, quiet=args.json)
    output_json(task)


def cmd_network(args: argparse.Namespace) -> None:
    overview = api(args, "GET", "/api/v1/portal/overview")
    instance = find_app(overview, args.app)
    path = f"/api/v1/portal/instances/{instance['id']}/network"
    if args.public or args.allow_cidr:
        if args.public and args.allow_cidr:
            raise PoolCtlError("--public 和 --allow-cidr 不能同时使用")
        body = {"mode": "public", "cidrs": []} if args.public else {"mode": "restricted", "cidrs": args.allow_cidr}
        result = api(args, "PATCH", path, body)
    else:
        result = api(args, "GET", path)
    if args.json:
        output_json(result)
        return
    print(f"应用      {instance.get('app_name')}")
    print(f"状态      {result.get('state')}")
    print(f"模式      {result.get('mode')}")
    print(f"生效      {', '.join(result.get('desired') or []) or '-'}")
    print(f"云端      {', '.join(result.get('observed') or []) or '-'}")
    if result.get("last_error"):
        print(f"错误      {result.get('last_error')}")


def cmd_connect(args: argparse.Namespace) -> None:
    overview = api(args, "GET", "/api/v1/portal/overview")
    instance = find_app(overview, args.app)
    instance_id = instance.get("id")
    endpoints = api(args, "GET", f"/api/v1/portal/instances/{instance_id}/endpoints")
    auth = api(args, "GET", f"/api/v1/portal/instances/{instance_id}/auth-info")
    if args.json:
        output_json({"instance": instance, "endpoints": endpoints, "auth": auth})
        return
    items = endpoints.get("instance_endpoints") or []
    preferred = None
    if args.vpc:
        preferred = next((item for item in items if str(item.get("ip_type", "")).lower() == "vpc"), None)
    if preferred is None:
        preferred = next((item for item in items if str(item.get("ip_type", "")).lower() == "public"), None)
    if preferred is None and items:
        preferred = items[0]
    keys = auth.get("api_keys") or {}
    if args.env:
        if preferred:
            host = str(preferred.get("ip") or str(preferred.get("connection_string", "")).rsplit(":", 1)[0])
            print(f"export SUPABASE_HOST={shell_quote(host)}")
            print(f"export SUPABASE_PORT={shell_quote(str(preferred.get('port', '')))}")
            print(f"export SUPABASE_CONNECTION={shell_quote(str(preferred.get('connection_string', '')))}")
        print(f"export SUPABASE_ANON_KEY={shell_quote(str(keys.get('anon_key', '')))}")
        if args.show_secrets:
            print(f"export SUPABASE_SERVICE_KEY={shell_quote(str(keys.get('service_key', '')))}")
        else:
            print("# Service Key 未输出；需要时追加 --show-secrets", file=sys.stderr)
        return
    print(f"应用      {instance.get('app_name')}")
    print(f"状态      {instance.get('status')}")
    for item in items:
        print(f"连接      [{item.get('ip_type', '-')}] {item.get('connection_string')}")
    print(f"Anon Key  {keys.get('anon_key') or '-'}")
    if args.show_secrets:
        print(f"Service   {keys.get('service_key') or '-'}")
    else:
        print("Service   （使用 --show-secrets 输出）")


def cmd_release(args: argparse.Namespace) -> None:
    overview = api(args, "GET", "/api/v1/portal/overview")
    instance = find_app(overview, args.app)
    if not args.yes:
        answer = input(f"确认归还应用 {args.app}？实例会停止但保留给同名应用复用 [y/N] ")
        if answer.strip().lower() not in {"y", "yes"}:
            print("已取消")
            return
    payload = api(args, "POST", f"/api/v1/portal/instances/{instance['id']}/release")
    if args.json and not args.wait:
        output_json(payload)
        return
    print(f"归还任务已提交：task={payload.get('task_id')}")
    if args.wait:
        wait_task(args, payload["task_id"], quiet=args.json)
        if args.json:
            output_json(task_status(args, payload["task_id"]))
        else:
            print(f"已归还：{args.app} 保留给同名应用复用")


def cmd_space(args: argparse.Namespace) -> None:
    if args.request:
        body = {
            "requested_instances": args.request,
            "message": args.message or "",
        }
        payload = api(args, "POST", "/api/v1/portal/space/expansion-requests", body)
        output_json(payload) if args.json else print(
            f"扩容申请已提交：增加 {payload.get('requested_instances')} 个实例额度，status={payload.get('status')}"
        )
        return
    payload = api(args, "GET", "/api/v1/portal/space")
    if args.json:
        output_json(payload)
        return
    space = payload.get("space") or {}
    quota = payload.get("quota") or {}
    pending = payload.get("pending_expansion")
    print(f"空间      {space.get('name') or '-'} ({space.get('id') or '-'})")
    print(f"额度      {quota.get('used', 0)}/{quota.get('limit', 0)}，剩余 {quota.get('remaining', 0)}")
    if pending:
        print(f"待审批    增加 {pending.get('requested_instances')} 个额度，提交于 {pending.get('created_at')}")
    apps = payload.get("applications") or []
    if not apps:
        print("空间内暂无应用")
        return
    rows = [
        [
            app.get("name", ""),
            app.get("instance_status") or "-",
            app.get("space_name") or "-",
            str(app.get("description") or "-")[:40],
            app.get("id", ""),
        ]
        for app in apps
    ]
    output_table(["APP", "STATUS", "SPACE", "DESCRIPTION", "APP_ID"], rows)


def application_id_for(instance: dict[str, Any]) -> str:
    app_id = instance.get("application_id") or instance.get("bound_app_id")
    if not app_id:
        raise PoolCtlError("该实例尚未关联应用")
    return str(app_id)


def cmd_describe(args: argparse.Namespace) -> None:
    overview = api(args, "GET", "/api/v1/portal/overview")
    instance = find_app(overview, args.app)
    app_id = application_id_for(instance)
    payload = api(args, "PATCH", f"/api/v1/portal/applications/{app_id}", {"description": args.text})
    if args.json:
        output_json(payload)
        return
    print(f"应用描述已更新：{args.app} · {args.text}")


def cmd_mark_active(args: argparse.Namespace) -> None:
    overview = api(args, "GET", "/api/v1/portal/overview")
    instance = find_app(overview, args.app)
    app_id = application_id_for(instance)
    payload = api(args, "POST", f"/api/v1/portal/applications/{app_id}/mark-active")
    if args.json:
        output_json(payload)
        return
    print(f"已标记为使用中：{args.app}")


def shell_quote(value: str) -> str:
    if not value:
        return "''"
    if all(char.isalnum() or char in "._:/@%+-" for char in value):
        return value
    return "'" + value.replace("'", "'\"'\"'") + "'"


def find_site(overview: dict[str, Any], name_or_id: str) -> dict[str, Any]:
    sites = overview.get("sites") or []
    matches = [
        item for item in sites
        if item.get("id") == name_or_id or item.get("name") == name_or_id
    ]
    if not matches:
        raise PoolCtlError(f"未找到自己的站点：{name_or_id}")
    return matches[0]


def cmd_sites(args: argparse.Namespace) -> None:
    payload = api(args, "GET", "/api/v1/portal/sites")
    if args.json:
        output_json(payload)
        return
    sites = payload.get("sites") or []
    quota = payload.get("site_quota") or {}
    limit = quota.get("limit")
    print(
        f"站点额度  {quota.get('used_sites', 0)}/{'不限' if quota.get('unlimited') else (limit or 0)}"
        f" · 分配模式 {quota.get('allocation_mode', '-')}"
    )
    if not sites:
        print("当前没有站点")
        return
    rows = [
        [
            item.get("name", ""),
            item.get("status", ""),
            item.get("url") or "-",
            item.get("function_slug", ""),
            item.get("schema_name", ""),
            item.get("id", ""),
        ]
        for item in sites
    ]
    output_table(["SITE", "STATUS", "URL", "FUNCTION", "SCHEMA", "ID"], rows)


def cmd_site_create(args: argparse.Namespace) -> None:
    payload = api(args, "POST", "/api/v1/portal/sites", {
        "name": args.name,
        "description": args.description or "",
    })
    if args.json:
        output_json(payload)
        return
    site = payload.get("site") or {}
    print(f"站点已创建：{site.get('name')} ({site.get('id')}) task={payload.get('task_id')}")


def cmd_site_describe(args: argparse.Namespace) -> None:
    overview = api(args, "GET", "/api/v1/portal/overview")
    site = find_site(overview, args.site)
    payload = api(args, "PATCH", f"/api/v1/portal/sites/{site['id']}", {"description": args.text})
    if args.json:
        output_json(payload)
        return
    print(f"站点描述已更新：{site.get('name')} · {args.text}")


def cmd_site_context(args: argparse.Namespace) -> None:
    overview = api(args, "GET", "/api/v1/portal/overview")
    site = find_site(overview, args.site)
    context = api(args, "GET", f"/api/v1/portal/sites/{site['id']}/deploy-context")
    if args.json:
        output_json(context)
        return
    if args.env:
        pairs = [
            ("RDS_SUPABASE_URL", context.get("supabase_url")),
            ("RDS_SUPABASE_ANON_KEY", context.get("anon_key")),
            ("RDS_SUPABASE_SERVICE_KEY", context.get("service_key")),
            ("RDS_SUPABASE_SCHEMA", context.get("schema_name")),
            ("RDS_SUPABASE_STORAGE_BUCKET", context.get("storage_bucket")),
            ("RDS_SUPABASE_STORAGE_PREFIX", context.get("storage_prefix")),
            ("RDS_SITE_ID", context.get("site_id")),
            ("RDS_SITE_NAME", context.get("site_name")),
            ("RDS_SITE_FUNCTION_SLUG", context.get("function_slug")),
        ]
        for key, value in pairs:
            print(f"export {key}={shell_quote(str(value or ''))}")
        return
    print(f"站点      {context.get('site_name')} ({context.get('site_id')})")
    print(f"状态      {context.get('site_status')}")
    print(f"Supabase  {context.get('supabase_url')}")
    print(f"Schema    {context.get('schema_name')}")
    print(f"Bucket    {context.get('storage_bucket')} / {context.get('storage_prefix')}")
    print(f"Function  {context.get('function_slug')}")
    print(f"Anon Key  {context.get('anon_key')}")

    if args.show_secrets:
        print(f"Service   {context.get('service_key')}")
    else:
        print("Service   （使用 --show-secrets 输出）")


def cmd_site_action(args: argparse.Namespace) -> None:
    overview = api(args, "GET", "/api/v1/portal/overview")
    site = find_site(overview, args.site)
    action = args.site_command
    if action == "delete":
        if not args.yes:
            answer = input(f"确认删除站点 {site.get('name')}？会删除函数、Schema 和存储数据且不可恢复 [y/N] ")
            if answer.strip().lower() not in {"y", "yes"}:
                print("已取消")
                return
        payload = api(args, "DELETE", f"/api/v1/portal/sites/{site['id']}")
    elif action == "mark-active":
        payload = api(args, "POST", f"/api/v1/portal/sites/{site['id']}/mark-active")
    else:
        payload = api(args, "POST", f"/api/v1/portal/sites/{site['id']}/{action}")
    if args.json and not args.wait:
        output_json(payload)
        return
    if action == "mark-active":
        print(f"已标记为使用中：{site.get('name')}")
        return
    print(f"站点任务已提交：site={site.get('name')} status={payload.get('status')} task={payload.get('task_id')}")
    if args.wait and payload.get("task_id"):
        wait_task(args, payload["task_id"], quiet=args.json)
        if args.json:
            output_json(task_status(args, payload["task_id"]))
        else:
            print(f"任务完成：{site.get('name')}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="poolctl", description="RDS Supabase 资源门户 CLI")
    parser.add_argument("--url", help="控制面地址，例如 https://<domain>/functions/v1/pool-api（也可用 POOLCTL_URL）")
    parser.add_argument("--json", action="store_true", help="以 JSON 输出")
    parser.add_argument("--timeout", type=int, default=900, help="等待任务/实例的秒数，默认 900")
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--json", action="store_true", default=argparse.SUPPRESS, help="以 JSON 输出")
    common.add_argument("--timeout", type=int, default=argparse.SUPPRESS, help="等待秒数")
    sub = parser.add_subparsers(dest="command", required=True)

    login = sub.add_parser("login", help="验证并保存 API Token")
    login.add_argument("--url", required=True)
    login.add_argument("--token", required=True, help="在门户 API Token 页面创建")
    login.set_defaults(func=cmd_login)

    whoami = sub.add_parser("whoami", help="显示当前账号", parents=[common])
    whoami.set_defaults(func=cmd_whoami)

    regions = sub.add_parser("regions", help="查看可申请地域和池模式", parents=[common])
    regions.set_defaults(func=cmd_regions)

    apps = sub.add_parser("apps", help="查看我的应用实例", parents=[common])
    apps.set_defaults(func=cmd_apps)

    apply_cmd = sub.add_parser("apply", help="申请实例", parents=[common])
    apply_cmd.add_argument("--app", required=True, help="应用名称")
    apply_cmd.add_argument("--region", required=True, help="地域 ID")
    apply_cmd.add_argument("--mode", required=True, choices=["single", "shared"], help="池模式")
    apply_cmd.add_argument("--description", default="", help="应用描述，最多 300 字")
    apply_cmd.add_argument("--allow-cidr", action="append", default=[], help="允许访问的 IP/CIDR，可重复")
    apply_cmd.add_argument("--public", action="store_true", help="允许任意公网地址访问")
    apply_cmd.add_argument("--wait", action="store_true", help="等待任务完成")
    apply_cmd.set_defaults(func=cmd_apply)

    get = sub.add_parser("get", help="查看应用实例", parents=[common])
    get.add_argument("app")
    get.add_argument("--wait", action="store_true", help="等待实例离开创建中状态")
    get.set_defaults(func=cmd_get)

    network = sub.add_parser("network", help="查看或更新应用网络白名单", parents=[common])
    network.add_argument("app")
    network.add_argument("--allow-cidr", action="append", default=[], help="允许访问的 IP/CIDR，可重复；传入即更新")
    network.add_argument("--public", action="store_true", help="允许任意公网地址访问；传入即更新")
    network.set_defaults(func=cmd_network)

    task = sub.add_parser("task", help="查看异步任务", parents=[common])
    task.add_argument("task_id")
    task.add_argument("--wait", action="store_true")
    task.set_defaults(func=cmd_task)

    connect = sub.add_parser("connect", help="查看连接信息", parents=[common])
    connect.add_argument("app")
    connect.add_argument("--env", action="store_true", help="输出 shell 环境变量")
    connect.add_argument("--show-secrets", action="store_true", help="包含 Service Key")
    connect.add_argument("--vpc", action="store_true", help="优先使用 VPC 连接地址")
    connect.set_defaults(func=cmd_connect)

    release = sub.add_parser("release", help="归还实例", parents=[common])
    release.add_argument("app")
    release.add_argument("--yes", action="store_true")
    release.add_argument("--wait", action="store_true")
    release.set_defaults(func=cmd_release)

    space = sub.add_parser("space", help="查看个人空间额度，或提交扩容申请", parents=[common])
    space.add_argument("--request", type=int, help="申请增加的实例额度")
    space.add_argument("--message", default="", help="扩容申请说明")
    space.set_defaults(func=cmd_space)

    describe = sub.add_parser("describe", help="更新应用描述", parents=[common])
    describe.add_argument("app")
    describe.add_argument("--text", required=True, help="新的应用描述，最多 300 字")
    describe.set_defaults(func=cmd_describe)

    mark_active = sub.add_parser("mark-active", help="标记应用为使用中（重置闲置计时）", parents=[common])
    mark_active.add_argument("app")
    mark_active.set_defaults(func=cmd_mark_active)

    sites = sub.add_parser("sites", help="查看我的站点（站点模式）", parents=[common])
    sites.set_defaults(func=cmd_sites)

    site_create = sub.add_parser("site-create", help="创建站点（站点模式）", parents=[common])
    site_create.add_argument("--name", required=True, help="站点名称")
    site_create.add_argument("--description", default="", help="站点描述，最多 300 字")
    site_create.set_defaults(func=cmd_site_create)

    site_describe = sub.add_parser("site-describe", help="更新站点描述", parents=[common])
    site_describe.add_argument("site", help="站点名称或 ID")
    site_describe.add_argument("--text", required=True, help="新的站点描述，最多 300 字")
    site_describe.set_defaults(func=cmd_site_describe)

    site_context = sub.add_parser("site-context", help="查看站点部署上下文", parents=[common])
    site_context.add_argument("site", help="站点名称或 ID")
    site_context.add_argument("--env", action="store_true", help="输出 shell 环境变量")
    site_context.add_argument("--show-secrets", action="store_true", help="包含 Service Key")
    site_context.set_defaults(func=cmd_site_context)

    for action, label in [
        ("site-disable", "停用站点"),
        ("site-enable", "启用站点"),
        ("site-delete", "删除站点"),
        ("site-mark-active", "标记站点为使用中"),
    ]:
        cmd_name = action.replace("site-", "")
        p = sub.add_parser(action, help=f"{label}（站点模式）", parents=[common])
        p.add_argument("site", help="站点名称或 ID")
        if action == "site-delete":
            p.add_argument("--yes", action="store_true", help="跳过确认")
        if action != "site-mark-active":
            p.add_argument("--wait", action="store_true", help="等待任务完成")
        p.set_defaults(func=cmd_site_action, site_command=cmd_name)
    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    try:
        args.func(args)
    except PoolCtlError as exc:
        print(f"错误：{exc}", file=sys.stderr)
        raise SystemExit(1) from exc
    except KeyboardInterrupt:
        print("已取消", file=sys.stderr)
        raise SystemExit(130) from None


if __name__ == "__main__":
    main()
