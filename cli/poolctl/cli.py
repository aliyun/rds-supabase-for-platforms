from __future__ import annotations

import argparse
import json
import os
import stat
import sys
import tempfile
import time
import urllib.error
import urllib.parse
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
    url = (
        args.url
        or os.environ.get("POOLCTL_URL")
        or os.environ.get("POOL_DEPLOY_URL")
        or config.get("url")
        or ""
    ).rstrip("/")
    token = (
        os.environ.get("POOLCTL_TOKEN")
        or os.environ.get("POOL_DEPLOY_TOKEN")
        or config.get("token")
        or ""
    )
    if not url:
        raise PoolCtlError("缺少服务地址，请设置 POOLCTL_URL / POOL_DEPLOY_URL，或执行 poolctl login --url ... --token ...")
    if not token:
        raise PoolCtlError("缺少 API Token，请设置 POOLCTL_TOKEN / POOL_DEPLOY_TOKEN，或执行 poolctl login")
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


def requested_network(args: argparse.Namespace) -> dict[str, Any] | None:
    if args.public and args.allow_cidr:
        raise PoolCtlError("--public 和 --allow-cidr 不能同时使用")
    if args.public:
        return {"mode": "public", "cidrs": []}
    if args.allow_cidr:
        return {"mode": "restricted", "cidrs": args.allow_cidr}
    return None


def cmd_apply(args: argparse.Namespace) -> None:
    network = requested_network(args)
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
    body = requested_network(args)
    if body is not None:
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
        for key, value in site_context_pairs(context):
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


def site_context_pairs(context: dict[str, Any]) -> list[tuple[str, str]]:
    return [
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


def app_context_pairs(context: dict[str, Any], instance: dict[str, Any] | None = None) -> list[tuple[str, str]]:
    instance = instance or {}
    return [
        ("RDS_SUPABASE_URL", context.get("supabase_url")),
        ("RDS_SUPABASE_ANON_KEY", context.get("anon_key")),
        ("RDS_SUPABASE_SERVICE_KEY", context.get("service_key")),
        ("RDS_APP_ID", context.get("app_id") or instance.get("application_id")),
        ("RDS_APP_NAME", context.get("app_name") or instance.get("app_name")),
        ("RDS_INSTANCE_ID", context.get("instance_id") or instance.get("id")),
    ]


def require_context_fields(context: dict[str, Any], fields: tuple[str, ...], subject: str) -> None:
    missing = [field for field in fields if not str(context.get(field) or "").strip()]
    if missing:
        raise PoolCtlError(f"{subject}部署上下文缺少字段：{', '.join(missing)}")


def write_env_file(path_str: str, pairs: list[tuple[str, str]]) -> Path:
    path = Path(path_str).expanduser()
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=str(path.parent))
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            for key, value in pairs:
                handle.write(f"export {key}={shell_quote(str(value or ''))}\n")
        os.replace(tmp_name, path)
        path.chmod(0o600)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise
    return path


def mask_secret(value: Any) -> str:
    text = str(value or "")
    if not text:
        return "-"
    if len(text) <= 12:
        return "***"
    return f"{text[:6]}...{text[-4:]}"


def info(args: argparse.Namespace, message: str) -> None:
    print(message, file=sys.stderr if getattr(args, "json", False) else sys.stdout)


def ensure_portal_mode(args: argparse.Namespace, expected: str) -> dict[str, Any]:
    overview = api(args, "GET", "/api/v1/portal/overview")
    user = overview.get("user") or {}
    mode = overview.get("portal_mode") or user.get("portal_mode") or "apps"
    if mode != expected:
        if expected == "sites":
            raise PoolCtlError("当前账号不是站点模式；应用模式请使用 poolctl app-bootstrap")
        raise PoolCtlError("当前账号为站点模式；请使用 poolctl site-bootstrap")
    return overview


def wait_site_ready(args: argparse.Namespace, site_id: str) -> dict[str, Any]:
    deadline = time.time() + max(1, args.timeout)
    last_status = ""
    while True:
        site = api(args, "GET", f"/api/v1/portal/sites/{site_id}")
        status = str(site.get("status") or "")
        if status != last_status:
            print(f"[site] {status}", file=sys.stderr)
            last_status = status
        if status in {"pending_deploy", "active"}:
            return site
        if status == "failed":
            raise PoolCtlError(f"站点资源准备失败：{site.get('error') or 'unknown error'}")
        if status == "disabled":
            raise PoolCtlError("站点已停用，请先由用户确认启用（poolctl site-enable <站点> --wait）后再部署")
        if status in {"deleting", "deleted", "disabling"}:
            raise PoolCtlError(f"站点当前状态为 {status}，无法部署")
        if time.time() >= deadline:
            raise PoolCtlError(f"等待站点资源就绪超时（{args.timeout}s），当前状态：{status or 'unknown'}")
        time.sleep(2)


def cmd_site_bootstrap(args: argparse.Namespace) -> None:
    ensure_portal_mode(args, "sites")
    name = (args.name or "").strip()
    if not name:
        raise PoolCtlError("站点名称不能为空")
    lookup_path = f"/api/v1/portal/sites/lookup?name={urllib.parse.quote(name, safe='')}"
    lookup = api(args, "GET", lookup_path)
    if args.lookup_only:
        if args.json:
            output_json(lookup)
            return
        existing = lookup.get("site") if lookup.get("exists") else None
        if existing:
            print(f"站点已存在：{existing.get('name')} ({existing.get('id')}) 状态 {existing.get('status')}")
        else:
            print(f"站点不存在：{name}")
        return

    reused = bool(lookup.get("exists"))
    if reused:
        site = lookup.get("site") or {}
        if not args.overwrite:
            raise PoolCtlError(
                f"站点已存在：{site.get('name')} ({site.get('id')})。"
                "请追加 --overwrite 复用现有站点，或更换站点名称。"
            )
        site_id = str(site.get("id") or "")
        if not site_id:
            raise PoolCtlError("站点查询响应缺少站点 ID")
        if args.description:
            site = api(args, "PATCH", f"/api/v1/portal/sites/{site_id}", {"description": args.description})
        info(args, f"复用已有站点：{site.get('name')} ({site_id})")
    else:
        created = api(args, "POST", "/api/v1/portal/sites", {
            "name": name,
            "description": args.description or "",
        })
        site = created.get("site") or {}
        site_id = str(site.get("id") or "")
        if not site_id:
            raise PoolCtlError("创建站点响应缺少站点 ID")
        info(args, f"站点已创建：{site.get('name')} ({site_id}) task={created.get('task_id')}")

    site = wait_site_ready(args, site_id)
    context = api(args, "GET", f"/api/v1/portal/sites/{site_id}/deploy-context")
    require_context_fields(
        context,
        ("supabase_url", "anon_key", "service_key", "schema_name", "storage_bucket", "function_slug"),
        "站点",
    )
    pairs = site_context_pairs(context)
    env_path = write_env_file(args.env_file, pairs)
    summary = {
        "portal_mode": "sites",
        "reused": reused,
        "site_id": context.get("site_id") or site_id,
        "site_name": context.get("site_name") or site.get("name"),
        "site_status": context.get("site_status") or site.get("status"),
        "function_slug": context.get("function_slug"),
        "schema_name": context.get("schema_name"),
        "storage_bucket": context.get("storage_bucket"),
        "storage_prefix": context.get("storage_prefix") or "",
        "supabase_url": context.get("supabase_url"),
        "network": context.get("network"),
        "env_file": str(env_path),
    }
    if args.json:
        output_json(summary)
        return
    print(f"站点      {summary['site_name']} ({summary['site_id']})")
    print(f"状态      {summary['site_status']}")
    print(f"Supabase  {summary['supabase_url']}")
    print(f"Schema    {summary['schema_name']}")
    print(f"Bucket    {summary['storage_bucket']} / {summary['storage_prefix']}")
    print(f"Function  {summary['function_slug']}")
    print(f"Anon Key  {mask_secret(context.get('anon_key'))}")
    print(f"Service   {mask_secret(context.get('service_key'))}")
    print(f"环境文件  {env_path} (0600)")
    print(f"下一步    source {shell_quote(str(env_path))}  # 部署完成后删除该文件")


def cmd_site_report_deployed(args: argparse.Namespace) -> None:
    reference = (args.site or os.environ.get("RDS_SITE_ID") or "").strip()
    if not reference:
        raise PoolCtlError("缺少站点 ID；请传入站点参数，或设置 RDS_SITE_ID（source .deploy.env 后可用）")
    if reference.startswith("site-"):
        site_id = reference
    else:
        overview = ensure_portal_mode(args, "sites")
        site_id = str(find_site(overview, reference)["id"])
    payload = api(args, "POST", f"/api/v1/portal/sites/{site_id}/report-deployed")
    if args.json:
        output_json(payload)
        return
    print(f"站点已标记部署完成：{payload.get('name') or reference} ({payload.get('id') or site_id})")


def find_app_optional(overview: dict[str, Any], app_name: str) -> dict[str, Any] | None:
    matches = [item for item in overview.get("instances", []) if item.get("app_name") == app_name]
    if not matches:
        return None
    for item in matches:
        if item.get("status") == "InUse":
            return item
    return matches[0]


def wait_app_ready(args: argparse.Namespace, app_name: str) -> dict[str, Any]:
    deadline = time.time() + max(1, args.timeout)
    last_progress = ""
    while True:
        overview = api(args, "GET", "/api/v1/portal/overview")
        instance = find_app_optional(overview, app_name)
        if instance:
            status = str(instance.get("status") or "")
            network = instance.get("network") or {}
            managed = network.get("managed") is True
            state = str(network.get("state") or "unknown")
            progress = f"{status} / network={state}"
            if progress != last_progress:
                print(f"[app] {progress}", file=sys.stderr)
                last_progress = progress
            if status == "Failed":
                raise PoolCtlError(f"实例分配失败：{instance.get('error') or 'unknown error'}")
            if status == "Releasing":
                raise PoolCtlError("应用实例正在归还，请稍后重试")
            if status == "InUse":
                if not managed or state == "applied":
                    return instance
                if state == "error":
                    raise PoolCtlError(f"网络白名单配置失败：{network.get('last_error') or 'unknown error'}")
                if state in {"closed", "unknown"}:
                    raise PoolCtlError(
                        f"网络白名单状态为 {state}；请使用 poolctl network {app_name} 配置后再试"
                    )
        if time.time() >= deadline:
            current = (instance or {}).get("status") if instance else "not-found"
            raise PoolCtlError(f"等待应用实例就绪超时（{args.timeout}s），当前状态：{current}")
        time.sleep(2)


def cmd_app_bootstrap(args: argparse.Namespace) -> None:
    overview = ensure_portal_mode(args, "apps")
    app_name = (args.app or "").strip()
    if not app_name:
        raise PoolCtlError("应用名称不能为空")
    existing = find_app_optional(overview, app_name)
    network = requested_network(args)

    if existing:
        status = str(existing.get("status") or "")
        if status == "Releasing":
            raise PoolCtlError("应用实例正在归还，请稍后重试")
        if status == "Failed":
            raise PoolCtlError(f"应用实例状态异常：{existing.get('error') or 'unknown error'}")
        if status == "InUse":
            if network is not None:
                raise PoolCtlError(f"应用已存在；如需修改网络白名单，请使用 poolctl network {app_name} ...")
            info(args, f"复用使用中的应用：{app_name} ({existing.get('id')})")
            if args.description:
                app_id = application_id_for(existing)
                api(args, "PATCH", f"/api/v1/portal/applications/{app_id}", {"description": args.description})
            instance = wait_app_ready(args, app_name)
            context = api(args, "GET", f"/api/v1/portal/instances/{instance['id']}/deploy-context")
            used_existing = True
        else:
            # Creating/Available wait for allocation; InCold wakes the reserved instance via apply.
            if status not in {"InCold"}:
                info(args, f"等待已有应用实例：{app_name} ({existing.get('id')}) 状态 {status}")
                instance = wait_app_ready(args, app_name)
                context = api(args, "GET", f"/api/v1/portal/instances/{instance['id']}/deploy-context")
                existing = instance
                used_existing = True
            else:
                used_existing = False
    else:
        used_existing = False

    if not used_existing:
        if existing is not None:
            region = existing.get("region_id") or args.region
            mode = existing.get("mode") or args.mode
            if network is None:
                saved_network = existing.get("network") or {}
                if saved_network.get("mode") == "public":
                    network = {"mode": "public", "cidrs": []}
                elif saved_network.get("cidrs"):
                    network = {"mode": "restricted", "cidrs": list(saved_network.get("cidrs") or [])}
            info(args, f"唤醒已保留的应用实例：{app_name} ({existing.get('id')})")
        else:
            region = args.region
            mode = args.mode
            if not region or not mode:
                raise PoolCtlError(
                    "创建新应用需要 --region 和 --mode（可先执行 poolctl regions 查看可申请地域和池模式）"
                )
        body: dict[str, Any] = {"region_id": region, "app_name": app_name, "mode": mode}
        if args.description:
            body["app_description"] = args.description
        if network is not None:
            body["network"] = network
        payload = api(args, "POST", "/api/v1/portal/instances/apply", body)
        info(
            args,
            f"申请已提交：app={app_name} region={region} mode={mode} "
            f"task={payload.get('task_id')} instance={payload.get('instance_id')}",
        )
        wait_task(args, payload["task_id"], quiet=args.json)
        instance = wait_app_ready(args, app_name)
        context = api(args, "GET", f"/api/v1/portal/instances/{instance['id']}/deploy-context")

    require_context_fields(context, ("supabase_url", "anon_key", "service_key"), "应用")
    pairs = app_context_pairs(context, instance or existing)
    env_path = write_env_file(args.env_file, pairs)
    summary = {
        "portal_mode": "apps",
        "reused": used_existing,
        "app_id": context.get("app_id") or (instance or existing or {}).get("application_id"),
        "app_name": context.get("app_name") or app_name,
        "instance_id": context.get("instance_id") or (instance or existing or {}).get("id"),
        "status": context.get("status") or (instance or existing or {}).get("status"),
        "region_id": context.get("region_id") or (instance or existing or {}).get("region_id"),
        "supabase_url": context.get("supabase_url"),
        "network": context.get("network"),
        "env_file": str(env_path),
    }
    if args.json:
        output_json(summary)
        return
    print(f"应用      {summary['app_name']} ({summary['app_id']})")
    print(f"实例      {summary['instance_id']} · {summary['status']}")
    print(f"Supabase  {summary['supabase_url']}")
    if summary.get("network"):
        network_info = summary["network"]
        print(f"网络      {network_info.get('mode')} / {network_info.get('state')}")
    print(f"Anon Key  {mask_secret(context.get('anon_key'))}")
    print(f"Service   {mask_secret(context.get('service_key'))}")
    print(f"环境文件  {env_path} (0600)")
    print(f"下一步    source {shell_quote(str(env_path))}  # 部署完成后删除该文件")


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

    app_bootstrap = sub.add_parser("app-bootstrap", help="一键创建/复用应用并写入部署环境文件（应用模式）", parents=[common])
    app_bootstrap.add_argument("--app", required=True, help="应用名称")
    app_bootstrap.add_argument("--region", help="地域 ID；创建新应用时必填")
    app_bootstrap.add_argument("--mode", choices=["single", "shared"], help="池模式；创建新应用时必填")
    app_bootstrap.add_argument("--description", default="", help="应用描述，最多 300 字")
    app_bootstrap.add_argument("--allow-cidr", action="append", default=[], help="允许访问的 IP/CIDR，可重复")
    app_bootstrap.add_argument("--public", action="store_true", help="允许任意公网地址访问")
    app_bootstrap.add_argument("--env-file", default=".deploy.env", help="部署环境文件路径，默认 .deploy.env")
    app_bootstrap.set_defaults(func=cmd_app_bootstrap)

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

    site_bootstrap = sub.add_parser("site-bootstrap", help="一键创建/复用站点并写入部署环境文件", parents=[common])
    site_bootstrap.add_argument("--name", required=True, help="站点名称")
    site_bootstrap.add_argument("--description", default="", help="站点描述，最多 300 字")
    site_bootstrap.add_argument("--overwrite", action="store_true", help="站点已存在时复用（可同时更新描述）")
    site_bootstrap.add_argument("--lookup-only", action="store_true", help="只查询站点是否存在，不创建")
    site_bootstrap.add_argument("--env-file", default=".deploy.env", help="部署环境文件路径，默认 .deploy.env")
    site_bootstrap.set_defaults(func=cmd_site_bootstrap)

    site_report = sub.add_parser("site-report-deployed", help="回报站点函数部署完成（站点模式）", parents=[common])
    site_report.add_argument("site", nargs="?", help="站点名称或 ID，默认读取 RDS_SITE_ID")
    site_report.set_defaults(func=cmd_site_report_deployed)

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
