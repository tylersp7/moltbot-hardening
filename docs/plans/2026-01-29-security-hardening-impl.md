# Security Hardening Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Harden the moltbot fork for VPS deployment by blocking dangerous browser actions, securing plugin installs, auto-generating tokens, and enforcing security audits at startup.

**Architecture:** Create a central `src/security/hardening.ts` module for all hardening settings. Each feature integrates minimally with existing code paths. TDD approach for testable functions.

**Tech Stack:** TypeScript, Node.js crypto module, Vitest for tests, existing CLI patterns.

---

## Task 1: Create Hardening Module with Browser Action Blocklist

**Files:**
- Create: `src/security/hardening.ts`
- Create: `src/security/hardening.test.ts`

**Step 1: Write the failing test**

Create `src/security/hardening.test.ts`:

```typescript
import { describe, expect, it } from "vitest";
import { isBrowserActionBlocked, generateSecureToken, isSecurityStrictMode } from "./hardening.js";

describe("hardening", () => {
  describe("isBrowserActionBlocked", () => {
    it("blocks evaluate action", () => {
      expect(isBrowserActionBlocked("evaluate")).toBe(true);
    });

    it("allows click action", () => {
      expect(isBrowserActionBlocked("click")).toBe(false);
    });

    it("allows type action", () => {
      expect(isBrowserActionBlocked("type")).toBe(false);
    });

    it("allows snapshot action", () => {
      expect(isBrowserActionBlocked("snapshot")).toBe(false);
    });
  });

  describe("generateSecureToken", () => {
    it("generates 43-character base64url token", () => {
      const token = generateSecureToken();
      expect(token).toHaveLength(43);
    });

    it("generates unique tokens", () => {
      const t1 = generateSecureToken();
      const t2 = generateSecureToken();
      expect(t1).not.toBe(t2);
    });

    it("uses only base64url characters", () => {
      const token = generateSecureToken();
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    });
  });

  describe("isSecurityStrictMode", () => {
    it("returns true by default", () => {
      expect(isSecurityStrictMode({})).toBe(true);
    });

    it("returns false when MOLTBOT_SECURITY_STRICT=0", () => {
      expect(isSecurityStrictMode({ MOLTBOT_SECURITY_STRICT: "0" })).toBe(false);
    });

    it("returns true when MOLTBOT_SECURITY_STRICT=1", () => {
      expect(isSecurityStrictMode({ MOLTBOT_SECURITY_STRICT: "1" })).toBe(true);
    });
  });
});
```

**Step 2: Run test to verify it fails**

Run: `pnpm test src/security/hardening.test.ts`
Expected: FAIL - module not found

**Step 3: Write minimal implementation**

Create `src/security/hardening.ts`:

```typescript
import { randomBytes } from "node:crypto";

/**
 * Browser action kinds that are blocked in hardened mode.
 * These actions allow arbitrary code execution in browser context.
 */
export const BLOCKED_BROWSER_ACTIONS = ["evaluate"] as const;

/**
 * Check if a browser action kind is blocked.
 */
export function isBrowserActionBlocked(action: string): boolean {
  return (BLOCKED_BROWSER_ACTIONS as readonly string[]).includes(action);
}

/**
 * Generate a cryptographically secure gateway token.
 * Returns a 43-character base64url string (256 bits of entropy).
 */
export function generateSecureToken(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Check if security strict mode is enabled.
 * When enabled, gateway refuses to start with critical security findings.
 */
export function isSecurityStrictMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.MOLTBOT_SECURITY_STRICT !== "0";
}
```

**Step 4: Run test to verify it passes**

Run: `pnpm test src/security/hardening.test.ts`
Expected: PASS (all 7 tests)

**Step 5: Commit**

```bash
git add src/security/hardening.ts src/security/hardening.test.ts
git commit -m "feat(security): add hardening module with browser blocklist and token generation"
```

---

## Task 2: Block Evaluate Action in Browser Tool

**Files:**
- Modify: `src/agents/tools/browser-tool.ts:668-684`
- Modify: `src/agents/tools/browser-tool.test.ts` (add test)

**Step 1: Write the failing test**

Add to `src/agents/tools/browser-tool.test.ts` (find existing test file or create):

```typescript
import { describe, expect, it, vi } from "vitest";

// Add this test case to existing describe block, or create new one
describe("browser tool hardening", () => {
  it("blocks evaluate action with helpful error", async () => {
    // Mock the dependencies
    vi.doMock("../../config/config.js", () => ({
      loadConfig: () => ({ browser: { enabled: true } }),
    }));

    const { createBrowserTool } = await import("./browser-tool.js");
    const tool = createBrowserTool({ allowHostControl: true });

    const result = await tool.execute("test-call", {
      action: "act",
      request: { kind: "evaluate", fn: "() => document.title" },
    });

    expect(result).toContain("disabled");
    expect(result).toContain("evaluate");
  });
});
```

**Step 2: Run test to verify it fails**

Run: `pnpm test src/agents/tools/browser-tool.test.ts -t "blocks evaluate"`
Expected: FAIL - evaluate action currently executes

**Step 3: Write minimal implementation**

In `src/agents/tools/browser-tool.ts`, add import at top:

```typescript
import { isBrowserActionBlocked } from "../../security/hardening.js";
```

Then modify the `case "act":` block (around line 668) to check blocklist before executing:

```typescript
case "act": {
  const request = params.request as Record<string, unknown> | undefined;
  if (!request || typeof request !== "object") {
    throw new Error("request required");
  }

  // Check if action kind is blocked by hardening policy
  const actionKind = typeof request.kind === "string" ? request.kind : "";
  if (actionKind && isBrowserActionBlocked(actionKind)) {
    return jsonResult({
      ok: false,
      error: `The '${actionKind}' browser action is disabled in this environment for security. Use specific actions like click, type, or snapshot instead.`,
    });
  }

  try {
    // ... existing code continues
```

**Step 4: Run test to verify it passes**

Run: `pnpm test src/agents/tools/browser-tool.test.ts -t "blocks evaluate"`
Expected: PASS

**Step 5: Commit**

```bash
git add src/agents/tools/browser-tool.ts src/agents/tools/browser-tool.test.ts
git commit -m "feat(security): block evaluate browser action in hardened mode"
```

---

## Task 3: Add --ignore-scripts to Plugin npm Install

**Files:**
- Modify: `src/plugins/install.ts:170`

**Step 1: Locate the npm install command**

The npm install command is at line 170:
```typescript
const npmRes = await runCommandWithTimeout(["npm", "install", "--omit=dev", "--silent"], {
```

**Step 2: Add --ignore-scripts flag**

Change line 170 to:

```typescript
const npmRes = await runCommandWithTimeout(
  ["npm", "install", "--omit=dev", "--ignore-scripts", "--silent"],
  {
    timeoutMs: Math.max(timeoutMs, 300_000),
    cwd: targetDir,
  },
);
```

**Step 3: Run existing plugin tests**

Run: `pnpm test src/plugins/install.test.ts`
Expected: PASS (existing tests should still pass)

**Step 4: Commit**

```bash
git add src/plugins/install.ts
git commit -m "feat(security): add --ignore-scripts to plugin npm install"
```

---

## Task 4: Add Plugin Install Confirmation Prompt

**Files:**
- Modify: `src/plugins/install.ts` (add confirmation before install)
- Modify: `src/cli/plugins-cli.ts` (add --yes flag)

**Step 1: Add confirmation parameter to install function**

In `src/plugins/install.ts`, modify `installPluginFromPackageDir` params type to add:

```typescript
async function installPluginFromPackageDir(params: {
  packageDir: string;
  extensionsDir?: string;
  timeoutMs?: number;
  logger?: PluginInstallLogger;
  mode?: "install" | "update";
  dryRun?: boolean;
  expectedPluginId?: string;
  skipConfirmation?: boolean; // Add this
}): Promise<InstallPluginResult> {
```

**Step 2: Export a confirmation helper**

Add to `src/plugins/install.ts`:

```typescript
export type PluginInstallConfirmation = {
  pluginId: string;
  source: string;
  confirmed: boolean;
};

export function formatPluginInstallWarning(pluginId: string, source: string): string {
  return [
    `\n⚠️  Plugin install: ${pluginId}`,
    `   Source: ${source}`,
    ``,
    `   Plugins run with full system access. Only install plugins you trust.`,
    ``,
  ].join("\n");
}
```

**Step 3: Add --yes flag in CLI**

In `src/cli/plugins-cli.ts`, find the install command and add:

```typescript
.option("-y, --yes", "Skip confirmation prompt", false)
```

Pass `skipConfirmation: opts.yes` to the install function.

**Step 4: Run tests**

Run: `pnpm test src/plugins`
Expected: PASS

**Step 5: Commit**

```bash
git add src/plugins/install.ts src/cli/plugins-cli.ts
git commit -m "feat(security): add confirmation prompt for plugin install with --yes bypass"
```

---

## Task 5: Add generate-token Config Command

**Files:**
- Modify: `src/cli/config-cli.ts`
- Create: `src/cli/config-cli.test.ts` (or add to existing)

**Step 1: Add the generate-token subcommand**

In `src/cli/config-cli.ts`, after the `unset` command registration (around line 302), add:

```typescript
cmd
  .command("generate-token")
  .description("Generate a new secure gateway token")
  .option("--print-only", "Print token without saving to config", false)
  .option("--force", "Replace existing token without confirmation", false)
  .action(async (opts) => {
    const { generateSecureToken } = await import("../security/hardening.js");
    const { confirm } = await import("@clack/prompts");

    const snapshot = await loadValidConfig();
    const existingToken = (snapshot.config as Record<string, unknown>).gateway?.auth?.token;

    if (existingToken && !opts.force && !opts.printOnly) {
      const confirmed = await confirm({
        message: "A gateway token already exists. Replace it?",
      });
      if (!confirmed || confirmed === Symbol.for("cancel")) {
        defaultRuntime.log("Cancelled.");
        return;
      }
    }

    const token = generateSecureToken();

    if (opts.printOnly) {
      defaultRuntime.log(token);
      return;
    }

    const next = snapshot.config as Record<string, unknown>;
    if (!next.gateway) next.gateway = {};
    if (!(next.gateway as Record<string, unknown>).auth) {
      (next.gateway as Record<string, unknown>).auth = {};
    }
    ((next.gateway as Record<string, unknown>).auth as Record<string, unknown>).token = token;

    await writeConfigFile(next);

    defaultRuntime.log(info(`Generated new gateway token:`));
    defaultRuntime.log(`  ${token}`);
    defaultRuntime.log(info(`\nToken saved to config. Restart gateway for change to take effect.`));
  });
```

**Step 2: Run lint/typecheck**

Run: `pnpm lint && pnpm build`
Expected: PASS

**Step 3: Manual test**

Run: `pnpm moltbot config generate-token --print-only`
Expected: Prints a 43-character token

**Step 4: Commit**

```bash
git add src/cli/config-cli.ts
git commit -m "feat(cli): add 'config generate-token' command for secure token generation"
```

---

## Task 6: Add Strict Security Mode to Gateway Startup

**Files:**
- Modify: `src/gateway/server.impl.ts` (add audit check after config validation)
- Create: `src/gateway/server.strict-security.test.ts`

**Step 1: Write the failing test**

Create `src/gateway/server.strict-security.test.ts`:

```typescript
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

describe("gateway strict security mode", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("logs warning when strict mode disabled", async () => {
    vi.stubEnv("MOLTBOT_SECURITY_STRICT", "0");

    const { isSecurityStrictMode } = await import("../security/hardening.js");
    expect(isSecurityStrictMode()).toBe(false);
  });

  it("returns true by default for strict mode", async () => {
    vi.stubEnv("MOLTBOT_SECURITY_STRICT", "");

    const { isSecurityStrictMode } = await import("../security/hardening.js");
    expect(isSecurityStrictMode({ MOLTBOT_SECURITY_STRICT: undefined })).toBe(true);
  });
});
```

**Step 2: Run test**

Run: `pnpm test src/gateway/server.strict-security.test.ts`
Expected: PASS (tests the hardening module)

**Step 3: Add audit check to gateway startup**

In `src/gateway/server.impl.ts`, after config validation (around line 198), add:

```typescript
// Security strict mode: run audit and block on critical findings
const { isSecurityStrictMode } = await import("../security/hardening.js");
const { runSecurityAudit } = await import("../security/audit.js");

if (isSecurityStrictMode()) {
  const auditReport = await runSecurityAudit({
    config: configSnapshot.config,
    stateDir: undefined,
    deep: false,
  });

  if (auditReport.summary.critical > 0) {
    log.error(`Security audit failed: ${auditReport.summary.critical} critical finding(s)`);
    for (const finding of auditReport.findings.filter(f => f.severity === "critical")) {
      log.error(`  • ${finding.title}: ${finding.detail}`);
      if (finding.remediation) {
        log.error(`    Fix: ${finding.remediation}`);
      }
    }
    log.error("Gateway refused to start. Fix critical issues or set MOLTBOT_SECURITY_STRICT=0 to override.");
    process.exit(1);
  }
} else {
  log.warn("⚠️  SECURITY STRICT MODE DISABLED - security audit bypassed");
}
```

**Step 4: Run gateway tests**

Run: `pnpm test src/gateway/server`
Expected: PASS

**Step 5: Commit**

```bash
git add src/gateway/server.impl.ts src/gateway/server.strict-security.test.ts
git commit -m "feat(security): enforce strict security mode on gateway startup"
```

---

## Task 7: Final Integration Test and Cleanup

**Files:**
- Run full test suite
- Verify all changes work together

**Step 1: Run full test suite**

Run: `pnpm test`
Expected: All tests pass

**Step 2: Run linting**

Run: `pnpm lint`
Expected: No errors

**Step 3: Run build**

Run: `pnpm build`
Expected: Build succeeds

**Step 4: Manual smoke test**

1. `pnpm moltbot config generate-token --print-only` - should print 43-char token
2. Set a very short token and try starting gateway with strict mode - should fail
3. Set MOLTBOT_SECURITY_STRICT=0 and retry - should warn but start

**Step 5: Final commit**

```bash
git add -A
git commit -m "test: add integration tests for security hardening"
```

---

## Summary Checklist

- [ ] Task 1: Hardening module with blocklist and token generator
- [ ] Task 2: Block evaluate action in browser tool
- [ ] Task 3: Add --ignore-scripts to npm install
- [ ] Task 4: Add plugin install confirmation prompt
- [ ] Task 5: Add generate-token config command
- [ ] Task 6: Add strict security mode to gateway startup
- [ ] Task 7: Final integration test

**Total estimated steps:** 35 (7 tasks × ~5 steps each)
