Deno.env.set("PLATFORM_JWT_SECRET", "test-secret");
Deno.env.set("CONTROL_DB_URL", "postgres://user:pass@127.0.0.1:5432/test?sslmode=disable");
(Deno as any).serve = () => ({ shutdown: async () => {} });

const { poolConfig, prewarmAgentRuntimeStep } = await import("../index.ts");

function assertEqual<T>(actual: T, expected: T, message = "") {
  if (actual !== expected) {
    throw new Error(`${message || "assertion failed"}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test("prewarm enters enable_agent_runtime when config omits agent_runtime_enabled", () => {
  assertEqual(prewarmAgentRuntimeStep({}), "enable_agent_runtime", "empty config");
  assertEqual(
    prewarmAgentRuntimeStep({ auto_refill: false }),
    "enable_agent_runtime",
    "legacy config without agent_runtime_enabled",
  );
  assertEqual(
    prewarmAgentRuntimeStep({ agent_runtime_enabled: true }),
    "enable_agent_runtime",
    "explicitly enabled config",
  );
});

Deno.test("prewarm skips agent runtime only when explicitly disabled", () => {
  assertEqual(
    prewarmAgentRuntimeStep({ agent_runtime_enabled: false }),
    "close_network",
    "explicitly disabled config",
  );
});

Deno.test("pool config defaults allow_user_agent_runtime to true when missing", () => {
  const config = poolConfig({});
  assertEqual(config.agent_runtime_enabled, true, "default agent_runtime_enabled");
  assertEqual(config.allow_user_agent_runtime, true, "default allow_user_agent_runtime");
});
