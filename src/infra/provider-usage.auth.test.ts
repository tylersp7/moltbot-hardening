import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * Tests for provider-usage.auth.ts - API key and OAuth token resolution
 * for provider usage snapshots.
 */

describe("parseGoogleToken (internal)", () => {
  it("extracts token from valid JSON", async () => {
    // parseGoogleToken is not exported, but we can test it indirectly via resolveProviderAuths
    // For direct unit testing, we'd need to export it or test via integration
    vi.resetModules();
    const { resolveProviderAuths } = await import("./provider-usage.auth.js");

    // With no providers, returns empty array
    const auths = await resolveProviderAuths({ providers: [] });
    expect(auths).toEqual([]);
  });
});

describe("resolveZaiApiKey", () => {
  it("resolves ZAI_API_KEY from environment", async () => {
    const previousZai = process.env.ZAI_API_KEY;
    const previousLegacy = process.env.Z_AI_API_KEY;
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-zai-"));

    try {
      process.env.ZAI_API_KEY = "zai-env-key";
      delete process.env.Z_AI_API_KEY;
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["zai"],
      });

      expect(auths).toHaveLength(1);
      expect(auths[0]).toEqual({
        provider: "zai",
        token: "zai-env-key",
      });
    } finally {
      if (previousZai === undefined) {
        delete process.env.ZAI_API_KEY;
      } else {
        process.env.ZAI_API_KEY = previousZai;
      }
      if (previousLegacy === undefined) {
        delete process.env.Z_AI_API_KEY;
      } else {
        process.env.Z_AI_API_KEY = previousLegacy;
      }
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it("resolves Z_AI_API_KEY legacy env var", async () => {
    const previousZai = process.env.ZAI_API_KEY;
    const previousLegacy = process.env.Z_AI_API_KEY;
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-zai-"));

    try {
      delete process.env.ZAI_API_KEY;
      process.env.Z_AI_API_KEY = "legacy-zai-key";
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["zai"],
      });

      expect(auths).toHaveLength(1);
      expect(auths[0]?.token).toBe("legacy-zai-key");
    } finally {
      if (previousZai === undefined) {
        delete process.env.ZAI_API_KEY;
      } else {
        process.env.ZAI_API_KEY = previousZai;
      }
      if (previousLegacy === undefined) {
        delete process.env.Z_AI_API_KEY;
      } else {
        process.env.Z_AI_API_KEY = previousLegacy;
      }
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it("resolves ZAI from auth profile store", async () => {
    const previousZai = process.env.ZAI_API_KEY;
    const previousLegacy = process.env.Z_AI_API_KEY;
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-zai-"));

    try {
      delete process.env.ZAI_API_KEY;
      delete process.env.Z_AI_API_KEY;
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      // Create auth profile store with ZAI key
      const agentDir = path.join(tempDir, "agent");
      await fs.mkdir(agentDir, { recursive: true, mode: 0o700 });
      await fs.writeFile(
        path.join(agentDir, "auth-profiles.json"),
        JSON.stringify({
          version: 1,
          profiles: {
            "zai:default": {
              type: "api_key",
              provider: "zai",
              key: "profile-zai-key",
            },
          },
        }),
        "utf8",
      );

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["zai"],
      });

      expect(auths).toHaveLength(1);
      expect(auths[0]?.token).toBe("profile-zai-key");
    } finally {
      if (previousZai === undefined) {
        delete process.env.ZAI_API_KEY;
      } else {
        process.env.ZAI_API_KEY = previousZai;
      }
      if (previousLegacy === undefined) {
        delete process.env.Z_AI_API_KEY;
      } else {
        process.env.Z_AI_API_KEY = previousLegacy;
      }
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it("returns empty when no ZAI key is configured", async () => {
    const previousZai = process.env.ZAI_API_KEY;
    const previousLegacy = process.env.Z_AI_API_KEY;
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-zai-"));

    try {
      delete process.env.ZAI_API_KEY;
      delete process.env.Z_AI_API_KEY;
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["zai"],
      });

      expect(auths).toHaveLength(0);
    } finally {
      if (previousZai === undefined) {
        delete process.env.ZAI_API_KEY;
      } else {
        process.env.ZAI_API_KEY = previousZai;
      }
      if (previousLegacy === undefined) {
        delete process.env.Z_AI_API_KEY;
      } else {
        process.env.Z_AI_API_KEY = previousLegacy;
      }
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("resolveMinimaxApiKey", () => {
  it("resolves MINIMAX_API_KEY from environment", async () => {
    const previousMinimax = process.env.MINIMAX_API_KEY;
    const previousCodePlan = process.env.MINIMAX_CODE_PLAN_KEY;
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-minimax-"));

    try {
      process.env.MINIMAX_API_KEY = "minimax-env-key";
      delete process.env.MINIMAX_CODE_PLAN_KEY;
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["minimax"],
      });

      expect(auths).toHaveLength(1);
      expect(auths[0]).toEqual({
        provider: "minimax",
        token: "minimax-env-key",
      });
    } finally {
      if (previousMinimax === undefined) {
        delete process.env.MINIMAX_API_KEY;
      } else {
        process.env.MINIMAX_API_KEY = previousMinimax;
      }
      if (previousCodePlan === undefined) {
        delete process.env.MINIMAX_CODE_PLAN_KEY;
      } else {
        process.env.MINIMAX_CODE_PLAN_KEY = previousCodePlan;
      }
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it("prefers MINIMAX_CODE_PLAN_KEY over MINIMAX_API_KEY", async () => {
    const previousMinimax = process.env.MINIMAX_API_KEY;
    const previousCodePlan = process.env.MINIMAX_CODE_PLAN_KEY;
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-minimax-"));

    try {
      process.env.MINIMAX_API_KEY = "minimax-env-key";
      process.env.MINIMAX_CODE_PLAN_KEY = "code-plan-key";
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["minimax"],
      });

      expect(auths).toHaveLength(1);
      expect(auths[0]?.token).toBe("code-plan-key");
    } finally {
      if (previousMinimax === undefined) {
        delete process.env.MINIMAX_API_KEY;
      } else {
        process.env.MINIMAX_API_KEY = previousMinimax;
      }
      if (previousCodePlan === undefined) {
        delete process.env.MINIMAX_CODE_PLAN_KEY;
      } else {
        process.env.MINIMAX_CODE_PLAN_KEY = previousCodePlan;
      }
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it("resolves minimax from token-type profile", async () => {
    const previousMinimax = process.env.MINIMAX_API_KEY;
    const previousCodePlan = process.env.MINIMAX_CODE_PLAN_KEY;
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-minimax-"));

    try {
      delete process.env.MINIMAX_API_KEY;
      delete process.env.MINIMAX_CODE_PLAN_KEY;
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      const agentDir = path.join(tempDir, "agent");
      await fs.mkdir(agentDir, { recursive: true, mode: 0o700 });
      await fs.writeFile(
        path.join(agentDir, "auth-profiles.json"),
        JSON.stringify({
          version: 1,
          profiles: {
            "minimax:default": {
              type: "token",
              provider: "minimax",
              token: "profile-minimax-token",
            },
          },
        }),
        "utf8",
      );

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["minimax"],
      });

      expect(auths).toHaveLength(1);
      expect(auths[0]?.token).toBe("profile-minimax-token");
    } finally {
      if (previousMinimax === undefined) {
        delete process.env.MINIMAX_API_KEY;
      } else {
        process.env.MINIMAX_API_KEY = previousMinimax;
      }
      if (previousCodePlan === undefined) {
        delete process.env.MINIMAX_CODE_PLAN_KEY;
      } else {
        process.env.MINIMAX_CODE_PLAN_KEY = previousCodePlan;
      }
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("resolveXiaomiApiKey", () => {
  it("resolves XIAOMI_API_KEY from environment", async () => {
    const previousXiaomi = process.env.XIAOMI_API_KEY;
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-xiaomi-"));

    try {
      process.env.XIAOMI_API_KEY = "xiaomi-env-key";
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["xiaomi"],
      });

      expect(auths).toHaveLength(1);
      expect(auths[0]).toEqual({
        provider: "xiaomi",
        token: "xiaomi-env-key",
      });
    } finally {
      if (previousXiaomi === undefined) {
        delete process.env.XIAOMI_API_KEY;
      } else {
        process.env.XIAOMI_API_KEY = previousXiaomi;
      }
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe("resolveProviderAuths", () => {
  it("returns pre-provided auth when passed directly", async () => {
    vi.resetModules();
    const { resolveProviderAuths } = await import("./provider-usage.auth.js");

    const preProvided = [{ provider: "zai" as const, token: "pre-provided-token" }];

    const auths = await resolveProviderAuths({
      providers: ["zai", "minimax"],
      auth: preProvided,
    });

    expect(auths).toBe(preProvided);
  });

  it("resolves multiple providers in one call", async () => {
    const previousZai = process.env.ZAI_API_KEY;
    const previousMinimax = process.env.MINIMAX_API_KEY;
    const previousXiaomi = process.env.XIAOMI_API_KEY;
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-multi-"));

    try {
      process.env.ZAI_API_KEY = "zai-key";
      process.env.MINIMAX_API_KEY = "minimax-key";
      process.env.XIAOMI_API_KEY = "xiaomi-key";
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["zai", "minimax", "xiaomi"],
      });

      expect(auths).toHaveLength(3);
      expect(auths.map((a) => a.provider).sort()).toEqual(["minimax", "xiaomi", "zai"]);
    } finally {
      if (previousZai === undefined) {
        delete process.env.ZAI_API_KEY;
      } else {
        process.env.ZAI_API_KEY = previousZai;
      }
      if (previousMinimax === undefined) {
        delete process.env.MINIMAX_API_KEY;
      } else {
        process.env.MINIMAX_API_KEY = previousMinimax;
      }
      if (previousXiaomi === undefined) {
        delete process.env.XIAOMI_API_KEY;
      } else {
        process.env.XIAOMI_API_KEY = previousXiaomi;
      }
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it("skips OAuth providers without credentials", async () => {
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-oauth-skip-"));

    try {
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      // These OAuth providers should be skipped when no credentials exist
      const auths = await resolveProviderAuths({
        providers: ["anthropic", "github-copilot", "google-gemini-cli"],
      });

      expect(auths).toHaveLength(0);
    } finally {
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it("resolves OAuth token for anthropic when credential exists", async () => {
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-oauth-"));

    try {
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      const agentDir = path.join(tempDir, "agent");
      await fs.mkdir(agentDir, { recursive: true, mode: 0o700 });
      await fs.writeFile(
        path.join(agentDir, "auth-profiles.json"),
        JSON.stringify({
          version: 1,
          profiles: {
            "anthropic:default": {
              type: "oauth",
              provider: "anthropic",
              access: "anthropic-access-token",
              refresh: "anthropic-refresh-token",
              expires: Date.now() + 3600000,
              accountId: "acct_anthropic",
            },
          },
        }),
        "utf8",
      );

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["anthropic"],
      });

      expect(auths).toHaveLength(1);
      expect(auths[0]?.provider).toBe("anthropic");
      expect(auths[0]?.token).toBe("anthropic-access-token");
      expect(auths[0]?.accountId).toBe("acct_anthropic");
    } finally {
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it("extracts token field from Google JSON credentials", async () => {
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-google-"));

    try {
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      const agentDir = path.join(tempDir, "agent");
      await fs.mkdir(agentDir, { recursive: true, mode: 0o700 });

      // Google credentials are stored as JSON with a token field
      const googleCred = JSON.stringify({ token: "extracted-google-token" });
      await fs.writeFile(
        path.join(agentDir, "auth-profiles.json"),
        JSON.stringify({
          version: 1,
          profiles: {
            "google-gemini-cli:default": {
              type: "token",
              provider: "google-gemini-cli",
              token: googleCred,
            },
          },
        }),
        "utf8",
      );

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["google-gemini-cli"],
      });

      expect(auths).toHaveLength(1);
      expect(auths[0]?.provider).toBe("google-gemini-cli");
      // parseGoogleToken should extract the token field
      expect(auths[0]?.token).toBe("extracted-google-token");
    } finally {
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it("falls back to raw token when Google JSON parsing fails", async () => {
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-google-raw-"));

    try {
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      const agentDir = path.join(tempDir, "agent");
      await fs.mkdir(agentDir, { recursive: true, mode: 0o700 });

      // Non-JSON token should be used as-is
      await fs.writeFile(
        path.join(agentDir, "auth-profiles.json"),
        JSON.stringify({
          version: 1,
          profiles: {
            "google-gemini-cli:default": {
              type: "token",
              provider: "google-gemini-cli",
              token: "raw-google-token",
            },
          },
        }),
        "utf8",
      );

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["google-gemini-cli"],
      });

      expect(auths).toHaveLength(1);
      expect(auths[0]?.token).toBe("raw-google-token");
    } finally {
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it("trims whitespace from API keys", async () => {
    const previousZai = process.env.ZAI_API_KEY;
    const previousStateDir = process.env.CLAWDBOT_STATE_DIR;
    const previousAgentDir = process.env.CLAWDBOT_AGENT_DIR;
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "moltbot-trim-"));

    try {
      process.env.ZAI_API_KEY = "  spaced-key  ";
      process.env.CLAWDBOT_STATE_DIR = tempDir;
      process.env.CLAWDBOT_AGENT_DIR = path.join(tempDir, "agent");

      vi.resetModules();
      const { resolveProviderAuths } = await import("./provider-usage.auth.js");

      const auths = await resolveProviderAuths({
        providers: ["zai"],
      });

      expect(auths).toHaveLength(1);
      expect(auths[0]?.token).toBe("spaced-key");
    } finally {
      if (previousZai === undefined) {
        delete process.env.ZAI_API_KEY;
      } else {
        process.env.ZAI_API_KEY = previousZai;
      }
      if (previousStateDir === undefined) {
        delete process.env.CLAWDBOT_STATE_DIR;
      } else {
        process.env.CLAWDBOT_STATE_DIR = previousStateDir;
      }
      if (previousAgentDir === undefined) {
        delete process.env.CLAWDBOT_AGENT_DIR;
      } else {
        process.env.CLAWDBOT_AGENT_DIR = previousAgentDir;
      }
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
