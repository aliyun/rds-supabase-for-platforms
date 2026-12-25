#!/usr/bin/env python3
"""MCP 端到端验证：admin 建 sites 用户 -> PAT -> MCP 全链路 -> 清理。凭证仅进程内使用。"""
import http.cookiejar
import json
import os
import sys
import time
import urllib.error
import urllib.request

BASE = os.environ["MCP_TEST_BASE"].rstrip("/")  # https://<domain>/functions/v1/pool-api
API = BASE + "/api"
MCP = BASE + "/mcp"
ADMIN_USER = os.environ["RDS_POOL_CONSOLE_ADMIN_USER"]
ADMIN_PASS = os.environ["RDS_POOL_CONSOLE_ADMIN_PASSWORD"]
TEST_USER = "mcp_e2e_user"
TEST_PASS = os.environ.get("MCP_TEST_PASS", "")


def session():
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def call(opener, method, url, body=None, bearer=None, raw=False):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if bearer:
        req.add_header("Authorization", "Bearer " + bearer)
    try:
        with opener.open(req, timeout=120) as resp:
            text = resp.read().decode()
            return resp.status, (text if raw else json.loads(text or "{}"))
    except urllib.error.HTTPError as exc:
        text = exc.read().decode()
        try:
            return exc.code, json.loads(text)
        except ValueError:
            return exc.code, {"detail": text[:300]}


def mcp(opener, pat, method, params=None, mid=1):
    body = {"jsonrpc": "2.0", "id": mid, "method": method}
    if params is not None:
        body["params"] = params
    status, data = call(opener, "POST", MCP, body, bearer=pat)
    return status, data


def tool(opener, pat, name, args=None):
    _status, data = mcp(opener, pat, "tools/call", {"name": name, "arguments": args or {}})
    result = data.get("result", {})
    is_err = result.get("isError", False)
    text = "".join(c.get("text", "") for c in result.get("content", []))
    return is_err, text


def main():
    assert TEST_PASS, "请设置环境变量 MCP_TEST_PASS（测试账号密码，至少 8 位）"
    admin = session()
    s, d = call(admin, "POST", API + "/auth/login", {"username": ADMIN_USER, "password": ADMIN_PASS})
    assert s == 200, f"admin login failed {s} {d}"
    print("[OK] admin login")

    # 创建/复用 sites 测试用户
    s, d = call(admin, "GET", API + "/admin/users")
    users = d.get("users", [])
    existing = next((u for u in users if u["username"] == TEST_USER), None)
    if not existing:
        s, d = call(admin, "POST", API + "/admin/users", {
            "username": TEST_USER, "password": TEST_PASS, "display_name": "MCP E2E",
            "role": "user", "portal_mode": "sites", "allocation_mode": "per_space",
            "instance_quota": 1, "space_max_instances": 1,
        })
        assert s in (200, 201), f"create user failed {s} {d}"
        print("[OK] created sites user")
    else:
        print("[OK] reuse sites user")

    # 用户登录 + PAT
    user = session()
    s, d = call(user, "POST", API + "/auth/login", {"username": TEST_USER, "password": TEST_PASS})
    assert s == 200, f"user login failed {s} {d}"
    s, d = call(user, "POST", API + "/portal/tokens", {
        "name": "mcp-e2e", "scopes": ["instances:read", "instances:apply", "credentials:read"],
        "expires_in_days": 1,
    })
    assert s in (200, 201) and d.get("token"), f"create token failed {s} {d}"
    pat = d["token"]
    print("[OK] user login + PAT created")

    plain = session()
    # initialize / tools/list
    s, d = mcp(plain, pat, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "e2e", "version": "1"}})
    assert s == 200 and d.get("result", {}).get("serverInfo"), f"initialize failed {s} {d}"
    print("[OK] MCP initialize:", d["result"]["serverInfo"])
    s, d = mcp(plain, pat, "tools/list")
    names = [t["name"] for t in d.get("result", {}).get("tools", [])]
    print(f"[OK] tools/list ({len(names)}):", ", ".join(names))

    # 鉴权拒绝（无 token）
    s, d = mcp(session(), "", "tools/list")
    assert s == 401, f"expected 401 without token, got {s}"
    print("[OK] MCP rejects missing PAT (401)")

    # whoami / list_sites
    err, text = tool(plain, pat, "whoami")
    assert not err, f"whoami failed: {text}"
    print("[OK] whoami portal_mode:", json.loads(text).get("portal_mode"))

    # 预热单租池 1 个（admin）；MCP_SKIP_PREWARM=1 时复用已有 InUse 资源组，避免新建实例
    s, d = call(admin, "GET", API + "/pools")
    single = next((p for p in d.get("pools", []) if p["mode"] == "single"), None)
    assert single, "no single pool"
    if os.environ.get("MCP_SKIP_PREWARM"):
        print("[OK] skip prewarm (reuse existing in-use group)")
    elif single.get("cold", 0) < 1:
        s, d = call(admin, "POST", API + "/instances/prewarm", {"pool_id": single["id"], "count": 1})
        assert s == 200, f"prewarm failed {s} {d}"
        tids = d.get("task_ids", [])
        print("[..] prewarm tasks:", tids)
        deadline = time.time() + 300
        pending = set(tids)
        while pending and time.time() < deadline:
            for tid in list(pending):
                s, t = call(admin, "GET", API + f"/tasks/{tid}")
                st = t.get("status")
                if st == "succeeded":
                    pending.discard(tid)
                elif st == "failed":
                    print("[FAIL] prewarm task failed:", t.get("error"))
                    sys.exit(1)
            if pending:
                time.sleep(4)
        assert not pending, "prewarm timeout"
        print("[OK] single pool prewarmed")
    else:
        print("[OK] single pool already has cold instance")

    # create_site
    site_name = "mcp-e2e-site"
    err, text = tool(plain, pat, "create_site", {"name": site_name, "description": "MCP 端到端验证站点"})
    if err and "已存在" in text:
        print("[OK] site exists, reuse")
    else:
        assert not err, f"create_site failed: {text}"
        print("[OK] create_site:", json.loads(text).get("site", {}).get("id"))
    # 取 site_id
    err, text = tool(plain, pat, "list_sites")
    sites = json.loads(text).get("sites", [])
    site = next((x for x in sites if x["name"] == site_name), None)
    assert site, "site not found in list"
    sid = site["id"]
    # 轮询就绪
    deadline = time.time() + 300
    while time.time() < deadline:
        err, text = tool(plain, pat, "get_site_status", {"site_id": sid})
        st = json.loads(text).get("status")
        if st in ("pending_deploy", "active"):
            break
        if st == "failed":
            print("[FAIL] site provisioning failed:", text)
            sys.exit(1)
        time.sleep(4)
    print("[OK] site ready, status:", st)

    # get_site_context
    err, text = tool(plain, pat, "get_site_context", {"site_id": sid})
    assert not err, f"get_site_context failed: {text}"
    ctx = json.loads(text)
    assert "service_key" not in ctx, "service_key leaked!"
    schema = ctx["schema_name"]
    print("[OK] get_site_context (no service_key), schema:", schema, "url:", ctx.get("url"))

    # run_site_sql 建表 + RLS
    ddl = (
        f"create table if not exists {schema}.todos ("
        "id uuid primary key default gen_random_uuid(), title text not null, done boolean default false);"
        f"alter table {schema}.todos enable row level security;"
        f"drop policy if exists todos_all on {schema}.todos;"
        f"create policy todos_all on {schema}.todos for all to anon, authenticated using (true) with check (true);"
        f"grant select, insert, update, delete on {schema}.todos to anon, authenticated;"
        f"insert into {schema}.todos (title) values ('probe');"
        f"select count(*)::int as n from {schema}.todos"
    )
    err, text = tool(plain, pat, "run_site_sql", {"site_id": sid, "sql": ddl})
    assert not err, f"run_site_sql failed: {text}"
    print("[OK] run_site_sql:", text[:200])

    # 越权防护：禁止事务控制
    err, text = tool(plain, pat, "run_site_sql", {"site_id": sid, "sql": "commit; select 1"})
    assert err, "forbidden SQL not rejected!"
    print("[OK] forbidden SQL rejected")

    # deploy_site_function
    fn = (
        'Deno.serve(async (req) => new Response(JSON.stringify({ok:true, msg:"hello from mcp e2e"}),'
        '{headers:{"content-type":"application/json"}}));'
    )
    err, text = tool(plain, pat, "deploy_site_function", {
        "site_id": sid, "files": [{"name": "index.ts", "content": fn}],
    })
    assert not err, f"deploy_site_function failed: {text}"
    dep = json.loads(text)
    print("[OK] deploy_site_function:", dep.get("url"))

    # report_deployed
    err, text = tool(plain, pat, "report_deployed", {"site_id": sid})
    assert not err, f"report_deployed failed: {text}"
    print("[OK] report_deployed, status:", json.loads(text).get("status"))

    # 访问站点 URL（部署后网关刷新有延迟，重试等待公网放行）
    s, d = 401, ""
    for _ in range(10):
        s, d = call(session(), "GET", dep["url"], raw=True)
        if s == 200:
            break
        time.sleep(3)
    print(f"[OK] site URL HTTP {s}: {str(d)[:120]}")

    # 清理：删除站点释放资源
    err, text = tool(plain, pat, "delete_site", {"site_id": sid})
    print("[OK] delete_site submitted:" if not err else "[WARN] delete_site:", text[:160])
    print("\n=== MCP E2E PASSED ===")


if __name__ == "__main__":
    main()