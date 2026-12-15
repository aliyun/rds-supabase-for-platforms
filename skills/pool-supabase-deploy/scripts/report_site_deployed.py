#!/usr/bin/env python3
"""Report that a site's Edge Function deployment has completed."""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default=os.environ.get("POOL_DEPLOY_URL", ""))
    parser.add_argument("--token", default=os.environ.get("POOL_DEPLOY_TOKEN", ""))
    parser.add_argument("--site-id", default=os.environ.get("RDS_SITE_ID", ""))
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    if not args.url or not args.token:
        raise SystemExit("缺少 --url（或 POOL_DEPLOY_URL）和 --token（或 POOL_DEPLOY_TOKEN）")
    if not args.site_id:
        raise SystemExit("缺少 --site-id（或 RDS_SITE_ID）")

    endpoint = f"{args.url.rstrip('/')}/api/v1/portal/sites/{args.site_id}/report-deployed"
    request = urllib.request.Request(
        endpoint,
        method="POST",
        headers={
            "Authorization": f"Bearer {args.token}",
            "Accept": "application/json",
            "Content-Type": "application/json",
        },
        data=b"{}",
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            raw = response.read().decode("utf-8")
            payload = json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            payload = json.loads(raw)
            detail = payload.get("detail") or raw
        except json.JSONDecodeError:
            detail = raw or exc.reason
        raise SystemExit(f"上报部署完成失败（HTTP {exc.code}）：{detail}") from exc
    if args.json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        print(f"站点已标记部署完成：{payload.get('name')} ({payload.get('id')}) status={payload.get('status')}")


if __name__ == "__main__":
    main()
