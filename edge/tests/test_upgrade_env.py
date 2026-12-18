import os
import shlex
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
UPGRADE_SH = REPO_ROOT / "edge" / "upgrade.sh"

MANAGED_ENV = {
    "DEPLOY_UI",
    "POOL_UI_RELEASE_TAG",
    "POOL_UI_RELEASE_REPO",
    "POOL_UI_RELEASE_URL",
    "POOL_UI_RELEASE_CHECKSUM_URL",
    "SUPABASE_URL",
    "SUPABASE_SERVICE_KEY",
    "WORKER_TOKEN",
    "RESET_WORKER_TOKEN",
    "INSTANCE_NAME",
    "REGION",
    "ALIBABA_CLOUD_ACCESS_KEY_ID",
    "ALIBABA_CLOUD_ACCESS_KEY_SECRET",
    "DINGTALK_WEBHOOK",
    "DINGTALK_SECRET",
    "RDS_SUPABASE_BUILDER_ZIP",
    "TEST_CAPTURE_FILE",
}

DEPLOY_STUB = """\
#!/usr/bin/env bash
set -euo pipefail
printf 'DEPLOY_UI=%s\\n' "${DEPLOY_UI:-}" > "$TEST_CAPTURE_FILE"
printf 'POOL_UI_RELEASE_TAG=%s\\n' "${POOL_UI_RELEASE_TAG:-}" >> "$TEST_CAPTURE_FILE"
"""

CURL_STUB = """\
#!/usr/bin/env bash
set -euo pipefail
out=""
url=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -w|-X|-H|-m) shift 2 ;;
    -fsS|-sS) shift ;;
    *) url="$1"; shift ;;
  esac
done
case "$url" in
  */api/health)
    printf '{"status":"ok"}'
    ;;
  */internal/worker/tick)
    printf '{"processed":0}' > "$out"
    printf '200'
    ;;
  */internal/scheduler/status)
    printf '{"jobs":[{"jobname":"pool-worker-tick","active":true},{"jobname":"pool-health-watchdog","active":true}],"heartbeat":[{"component":"pool-api"},{"component":"pool-worker"}]}' > "$out"
    printf '200'
    ;;
  *)
    echo "unexpected curl URL: $url" >&2
    exit 1
    ;;
esac
"""


class UpgradeDeployUiTests(unittest.TestCase):
    def run_upgrade(self, saved, caller=None):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            edge_dir = root / "edge"
            edge_dir.mkdir()
            shutil.copy2(UPGRADE_SH, edge_dir / "upgrade.sh")
            (edge_dir / "upgrade.sh").chmod(0o755)
            deploy_stub = edge_dir / "deploy.sh"
            deploy_stub.write_text(DEPLOY_STUB, encoding="utf-8")
            deploy_stub.chmod(0o755)

            bin_dir = root / "bin"
            bin_dir.mkdir()
            curl_stub = bin_dir / "curl"
            curl_stub.write_text(CURL_STUB, encoding="utf-8")
            curl_stub.chmod(0o755)

            capture = root / "capture.txt"
            env_file = edge_dir / ".bootstrap.env"
            if saved is not None:
                env_file.write_text(
                    "".join(f"export {key}={shlex.quote(value)}\n" for key, value in saved.items()),
                    encoding="utf-8",
                )
                env_file.chmod(0o600)
                saved_text = env_file.read_text(encoding="utf-8")

            env = {key: value for key, value in os.environ.items() if key not in MANAGED_ENV}
            env["PATH"] = f"{bin_dir}{os.pathsep}{env.get('PATH', '')}"
            env["TEST_CAPTURE_FILE"] = str(capture)
            env.update(caller or {})

            result = subprocess.run(
                [str(edge_dir / "upgrade.sh")],
                cwd=root,
                env=env,
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(result.returncode, 0, msg=result.stdout + result.stderr)
            values = {}
            for line in capture.read_text(encoding="utf-8").splitlines():
                key, value = line.split("=", 1)
                values[key] = value
            env_text = env_file.read_text(encoding="utf-8") if env_file.exists() else ""
            return values, env_text, saved_text if saved is not None else None

    def test_saved_deploy_ui_is_preserved(self):
        values, _, saved_text = self.run_upgrade(
            {
                "SUPABASE_URL": "https://example.test",
                "SUPABASE_SERVICE_KEY": "service-key",
                "WORKER_TOKEN": "worker-token",
                "DEPLOY_UI": "source",
                "POOL_UI_RELEASE_TAG": "v9.9.9",
            }
        )
        self.assertEqual(values["DEPLOY_UI"], "source")
        self.assertEqual(values["POOL_UI_RELEASE_TAG"], "v9.9.9")
        self.assertEqual(
            saved_text,
            "export SUPABASE_URL=https://example.test\n"
            "export SUPABASE_SERVICE_KEY=service-key\n"
            "export WORKER_TOKEN=worker-token\n"
            "export DEPLOY_UI=source\n"
            "export POOL_UI_RELEASE_TAG=v9.9.9\n",
        )

    def test_caller_deploy_ui_overrides_saved_source(self):
        values, _, _ = self.run_upgrade(
            {
                "SUPABASE_URL": "https://example.test",
                "SUPABASE_SERVICE_KEY": "service-key",
                "WORKER_TOKEN": "worker-token",
                "DEPLOY_UI": "source",
                "POOL_UI_RELEASE_TAG": "v9.9.9",
            },
            {"DEPLOY_UI": "release", "POOL_UI_RELEASE_TAG": "v1.2.3"},
        )
        self.assertEqual(values["DEPLOY_UI"], "release")
        self.assertEqual(values["POOL_UI_RELEASE_TAG"], "v1.2.3")

    def test_caller_source_overrides_saved_release(self):
        values, _, _ = self.run_upgrade(
            {
                "SUPABASE_URL": "https://example.test",
                "SUPABASE_SERVICE_KEY": "service-key",
                "WORKER_TOKEN": "worker-token",
                "DEPLOY_UI": "release",
            },
            {"DEPLOY_UI": "source"},
        )
        self.assertEqual(values["DEPLOY_UI"], "source")

    def test_saved_env_without_deploy_ui_defaults_to_release(self):
        values, _, _ = self.run_upgrade(
            {
                "SUPABASE_URL": "https://example.test",
                "SUPABASE_SERVICE_KEY": "service-key",
                "WORKER_TOKEN": "worker-token",
            }
        )
        self.assertEqual(values["DEPLOY_UI"], "release")

    def test_no_saved_env_defaults_to_release_and_persists(self):
        values, env_text, _ = self.run_upgrade(
            None,
            {
                "SUPABASE_URL": "https://example.test",
                "SUPABASE_SERVICE_KEY": "service-key",
                "WORKER_TOKEN": "worker-token",
            },
        )
        self.assertEqual(values["DEPLOY_UI"], "release")
        self.assertIn("export DEPLOY_UI=release\n", env_text)

    def test_no_saved_env_keeps_caller_source_and_persists(self):
        values, env_text, _ = self.run_upgrade(
            None,
            {
                "SUPABASE_URL": "https://example.test",
                "SUPABASE_SERVICE_KEY": "service-key",
                "WORKER_TOKEN": "worker-token",
                "DEPLOY_UI": "source",
            },
        )
        self.assertEqual(values["DEPLOY_UI"], "source")
        self.assertIn("export DEPLOY_UI=source\n", env_text)


if __name__ == "__main__":
    unittest.main()
