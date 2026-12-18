import argparse
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from poolctl import cli


class FindAppTests(unittest.TestCase):
    def test_returns_first_matching_instance(self):
        overview = {
            "instances": [
                {"app_name": "other", "id": "1"},
                {"app_name": "demo", "id": "2"},
                {"app_name": "demo", "id": "3"},
            ]
        }
        self.assertEqual(cli.find_app(overview, "demo")["id"], "2")

    def test_raises_when_app_is_missing(self):
        with self.assertRaises(cli.PoolCtlError):
            cli.find_app({"instances": []}, "missing")


class ShellQuoteTests(unittest.TestCase):
    def test_plain_value_is_unchanged(self):
        self.assertEqual(cli.shell_quote("abc-123:/x@y%+z"), "abc-123:/x@y%+z")

    def test_value_with_spaces_is_quoted(self):
        self.assertEqual(cli.shell_quote("hello world"), "'hello world'")

    def test_single_quote_is_escaped(self):
        self.assertEqual(cli.shell_quote("a'b"), "'a'\"'\"'b'")


class EnvConfigTests(unittest.TestCase):
    def resolve(self, url=None, env=None):
        args = argparse.Namespace(url=url)
        with mock.patch.object(cli, "load_config", return_value={}), mock.patch.dict(os.environ, env or {}, clear=True):
            return cli.resolve_config(args)

    def test_deploy_env_fallbacks(self):
        url, token = self.resolve(env={
            "POOL_DEPLOY_URL": "https://example.test/functions/v1/pool-api/",
            "POOL_DEPLOY_TOKEN": "deploy-token",
        })
        self.assertEqual(url, "https://example.test/functions/v1/pool-api")
        self.assertEqual(token, "deploy-token")

    def test_poolctl_env_overrides_deploy_env(self):
        url, token = self.resolve(env={
            "POOLCTL_URL": "https://poolctl.test",
            "POOLCTL_TOKEN": "poolctl-token",
            "POOL_DEPLOY_URL": "https://deploy.test",
            "POOL_DEPLOY_TOKEN": "deploy-token",
        })
        self.assertEqual(url, "https://poolctl.test")
        self.assertEqual(token, "poolctl-token")


class EnvFileTests(unittest.TestCase):
    def test_writes_private_shell_env_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "nested" / ".deploy.env"
            result = cli.write_env_file(str(path), [
                ("RDS_SUPABASE_URL", "https://example.test"),
                ("RDS_SITE_NAME", "员工 问卷"),
            ])
            self.assertEqual(result, path)
            self.assertEqual(
                path.read_text(encoding="utf-8"),
                "export RDS_SUPABASE_URL=https://example.test\n"
                "export RDS_SITE_NAME='员工 问卷'\n",
            )
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)


class BootstrapTests(unittest.TestCase):
    def site_args(self, **overrides):
        values = {
            "json": True,
            "timeout": 2,
            "name": "员工问卷",
            "description": "收集反馈",
            "overwrite": False,
            "lookup_only": False,
        }
        values.update(overrides)
        return argparse.Namespace(**values)

    def app_args(self, **overrides):
        values = {
            "json": True,
            "timeout": 2,
            "app": "orders",
            "region": None,
            "mode": None,
            "description": "",
            "allow_cidr": [],
            "public": False,
        }
        values.update(overrides)
        return argparse.Namespace(**values)

    def test_site_bootstrap_requires_overwrite_when_existing(self):
        calls = []

        def fake_api(_args, method, path, body=None):
            calls.append((method, path, body))
            if path == "/api/v1/portal/overview":
                return {"portal_mode": "sites"}
            if path.startswith("/api/v1/portal/sites/lookup"):
                return {"exists": True, "site": {"id": "site-1", "name": "员工问卷", "status": "active"}}
            raise AssertionError(f"unexpected call {method} {path}")

        with tempfile.TemporaryDirectory() as tmp:
            env_file = str(Path(tmp) / ".deploy.env")
            with mock.patch.object(cli, "api", side_effect=fake_api), self.assertRaisesRegex(cli.PoolCtlError, "--overwrite"):
                cli.cmd_site_bootstrap(self.site_args(overwrite=False, env_file=env_file))
            self.assertFalse(Path(env_file).exists())
        self.assertEqual([call[0] for call in calls], ["GET", "GET"])

    def test_site_bootstrap_overwrite_reuses_and_writes_env(self):
        calls = []

        def fake_api(_args, method, path, body=None):
            calls.append((method, path, body))
            if path == "/api/v1/portal/overview":
                return {"portal_mode": "sites"}
            if path.startswith("/api/v1/portal/sites/lookup"):
                return {"exists": True, "site": {"id": "site-1", "name": "员工问卷", "status": "active"}}
            if path == "/api/v1/portal/sites/site-1" and method == "PATCH":
                return {"id": "site-1", "name": "员工问卷", "description": "新描述", "status": "active"}
            if path == "/api/v1/portal/sites/site-1" and method == "GET":
                return {"id": "site-1", "name": "员工问卷", "status": "active"}
            if path == "/api/v1/portal/sites/site-1/deploy-context":
                return {
                    "site_id": "site-1",
                    "site_name": "员工问卷",
                    "site_status": "active",
                    "function_slug": "site-demo",
                    "schema_name": "site_site1",
                    "storage_bucket": "site-demo",
                    "storage_prefix": "sites/site-1/",
                    "supabase_url": "https://example.test",
                    "anon_key": "anon-key",
                    "service_key": "service-key",
                    "network": {"mode": "public", "state": "applied", "cidrs": []},
                }
            raise AssertionError(f"unexpected call {method} {path}")

        with tempfile.TemporaryDirectory() as tmp:
            env_file = str(Path(tmp) / ".deploy.env")
            with mock.patch.object(cli, "api", side_effect=fake_api):
                cli.cmd_site_bootstrap(self.site_args(overwrite=True, description="新描述", env_file=env_file))
            content = Path(env_file).read_text(encoding="utf-8")
            self.assertEqual(stat.S_IMODE(Path(env_file).stat().st_mode), 0o600)
        self.assertIn("RDS_SITE_ID=site-1\n", content)
        self.assertIn("RDS_SITE_FUNCTION_SLUG=site-demo\n", content)
        self.assertIn("RDS_SUPABASE_SCHEMA=site_site1\n", content)
        self.assertIn("RDS_SUPABASE_SERVICE_KEY=service-key\n", content)
        self.assertEqual(calls[2], ("PATCH", "/api/v1/portal/sites/site-1", {"description": "新描述"}))

    def test_site_bootstrap_creates_new_site(self):
        calls = []

        def fake_api(_args, method, path, body=None):
            calls.append((method, path, body))
            if path == "/api/v1/portal/overview":
                return {"portal_mode": "sites"}
            if path.startswith("/api/v1/portal/sites/lookup"):
                return {"exists": False, "site": None}
            if path == "/api/v1/portal/sites" and method == "POST":
                return {"site": {"id": "site-2", "name": "新站点", "status": "provisioning"}, "task_id": "task-1"}
            if path == "/api/v1/portal/sites/site-2":
                return {"id": "site-2", "name": "新站点", "status": "pending_deploy"}
            if path == "/api/v1/portal/sites/site-2/deploy-context":
                return {
                    "site_id": "site-2",
                    "site_name": "新站点",
                    "site_status": "pending_deploy",
                    "function_slug": "site-new",
                    "schema_name": "site_site2",
                    "storage_bucket": "site-new",
                    "storage_prefix": "sites/site-2/",
                    "supabase_url": "https://example.test",
                    "anon_key": "anon-key",
                    "service_key": "service-key",
                }
            raise AssertionError(f"unexpected call {method} {path}")

        with tempfile.TemporaryDirectory() as tmp:
            env_file = str(Path(tmp) / ".deploy.env")
            with mock.patch.object(cli, "api", side_effect=fake_api):
                cli.cmd_site_bootstrap(self.site_args(name="新站点", description="描述", env_file=env_file))
            self.assertTrue(Path(env_file).exists())
        self.assertEqual(calls[2], ("POST", "/api/v1/portal/sites", {"name": "新站点", "description": "描述"}))

    def test_app_bootstrap_reuses_active_app(self):
        calls = []

        def fake_api(_args, method, path, body=None):
            calls.append((method, path, body))
            if path == "/api/v1/portal/overview":
                return {
                    "portal_mode": "apps",
                    "instances": [{
                        "id": "inst-1",
                        "application_id": "app-1",
                        "app_name": "orders",
                        "status": "InUse",
                        "region_id": "cn-shanghai",
                        "mode": "shared",
                        "network": {"managed": True, "state": "applied", "mode": "restricted", "cidrs": ["203.0.113.10/32"]},
                    }],
                }
            if path == "/api/v1/portal/instances/inst-1/deploy-context":
                return {
                    "instance_id": "inst-1",
                    "app_id": "app-1",
                    "app_name": "orders",
                    "status": "InUse",
                    "region_id": "cn-shanghai",
                    "supabase_url": "https://example.test",
                    "anon_key": "anon-key",
                    "service_key": "service-key",
                    "network": {"mode": "restricted", "state": "applied", "cidrs": ["203.0.113.10/32"]},
                }
            raise AssertionError(f"unexpected call {method} {path}")

        with tempfile.TemporaryDirectory() as tmp:
            env_file = str(Path(tmp) / ".deploy.env")
            with mock.patch.object(cli, "api", side_effect=fake_api):
                cli.cmd_app_bootstrap(self.app_args(env_file=env_file))
            content = Path(env_file).read_text(encoding="utf-8")
        self.assertIn("RDS_APP_ID=app-1\n", content)
        self.assertIn("RDS_APP_NAME=orders\n", content)
        self.assertIn("RDS_INSTANCE_ID=inst-1\n", content)
        self.assertFalse(any(method == "POST" for method, _, _ in calls))

    def test_app_bootstrap_wakes_reserved_instance_with_saved_network(self):
        overviews = [
            {
                "portal_mode": "apps",
                "instances": [{
                    "id": "inst-2",
                    "application_id": "app-2",
                    "app_name": "orders",
                    "status": "InCold",
                    "reserved": True,
                    "region_id": "cn-shanghai",
                    "mode": "single",
                    "network": {"managed": True, "state": "closed", "mode": "restricted", "cidrs": ["203.0.113.10/32"]},
                }],
            },
            {
                "portal_mode": "apps",
                "instances": [{
                    "id": "inst-2",
                    "application_id": "app-2",
                    "app_name": "orders",
                    "status": "InUse",
                    "region_id": "cn-shanghai",
                    "mode": "single",
                    "network": {"managed": True, "state": "applied", "mode": "restricted", "cidrs": ["203.0.113.10/32"]},
                }],
            },
        ]
        calls = []

        def fake_api(_args, method, path, body=None):
            calls.append((method, path, body))
            if path == "/api/v1/portal/overview":
                return overviews.pop(0)
            if path == "/api/v1/portal/instances/apply":
                return {"task_id": "task-2", "instance_id": "inst-2", "app_id": "app-2", "app_name": "orders"}
            if path == "/api/v1/portal/instances/inst-2/deploy-context":
                return {
                    "instance_id": "inst-2",
                    "app_id": "app-2",
                    "app_name": "orders",
                    "status": "InUse",
                    "region_id": "cn-shanghai",
                    "supabase_url": "https://example.test",
                    "anon_key": "anon-key",
                    "service_key": "service-key",
                }
            raise AssertionError(f"unexpected call {method} {path}")

        with tempfile.TemporaryDirectory() as tmp:
            env_file = str(Path(tmp) / ".deploy.env")
            with mock.patch.object(cli, "api", side_effect=fake_api), mock.patch.object(cli, "wait_task", return_value={"status": "succeeded"}):
                cli.cmd_app_bootstrap(self.app_args(env_file=env_file))
            self.assertTrue(Path(env_file).exists())
        apply_body = next(body for method, path, body in calls if path == "/api/v1/portal/instances/apply")
        self.assertEqual(apply_body["region_id"], "cn-shanghai")
        self.assertEqual(apply_body["mode"], "single")
        self.assertEqual(apply_body["network"], {"mode": "restricted", "cidrs": ["203.0.113.10/32"]})

    def test_app_bootstrap_requires_region_and_mode_for_new_app(self):
        with mock.patch.object(cli, "api", return_value={"portal_mode": "apps", "instances": []}), self.assertRaisesRegex(cli.PoolCtlError, "--region"):
            cli.cmd_app_bootstrap(self.app_args())

    def test_mode_mismatch_is_rejected(self):
        with mock.patch.object(cli, "api", return_value={"portal_mode": "apps"}), self.assertRaisesRegex(cli.PoolCtlError, "app-bootstrap"):
            cli.cmd_site_bootstrap(self.site_args())
        with mock.patch.object(cli, "api", return_value={"portal_mode": "sites"}), self.assertRaisesRegex(cli.PoolCtlError, "site-bootstrap"):
            cli.cmd_app_bootstrap(self.app_args())

    def test_site_report_deployed_reads_rds_site_id(self):
        calls = []

        def fake_api(_args, method, path, body=None):
            calls.append((method, path, body))
            return {"id": "site-1", "name": "员工问卷", "status": "active"}

        with mock.patch.object(cli, "api", side_effect=fake_api), mock.patch.dict(os.environ, {"RDS_SITE_ID": "site-1"}):
            cli.cmd_site_report_deployed(argparse.Namespace(json=True, site=None))
        self.assertEqual(calls, [("POST", "/api/v1/portal/sites/site-1/report-deployed", None)])


if __name__ == "__main__":
    unittest.main()
