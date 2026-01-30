import { describe, expect, it } from "vitest";

import {
  inferParamBFromIdOrName,
  isClaude45OrHigher,
  isClaudeModel,
  isGpt5OrHigher,
  isGptModel,
  isProbablySyncedPath,
  looksLikeEnvRef,
  collectAttackSurfaceSummaryFindings,
  collectSyncedFolderFindings,
  collectSecretsInConfigFindings,
  collectHooksHardeningFindings,
  collectModelHygieneFindings,
  collectExposureMatrixFindings,
} from "./audit-extra.js";
import type { MoltbotConfig } from "../config/config.js";

describe("audit-extra internal functions", () => {
  describe("isProbablySyncedPath", () => {
    it("detects iCloud paths", () => {
      expect(isProbablySyncedPath("/Users/test/Library/Mobile Documents/iCloud~com~app")).toBe(
        true,
      );
      expect(isProbablySyncedPath("C:\\Users\\test\\iCloud Drive\\folder")).toBe(true);
    });

    it("detects Dropbox paths", () => {
      expect(isProbablySyncedPath("/Users/test/Dropbox/.moltbot")).toBe(true);
      expect(isProbablySyncedPath("C:\\Users\\test\\DROPBOX\\data")).toBe(true);
    });

    it("detects Google Drive paths", () => {
      expect(isProbablySyncedPath("/Users/test/Google Drive/folder")).toBe(true);
      expect(isProbablySyncedPath("C:\\Users\\test\\GoogleDrive\\data")).toBe(true);
    });

    it("detects OneDrive paths", () => {
      expect(isProbablySyncedPath("/Users/test/OneDrive/folder")).toBe(true);
      expect(isProbablySyncedPath("C:\\Users\\test\\ONEDRIVE\\data")).toBe(true);
    });

    it("rejects non-synced paths", () => {
      expect(isProbablySyncedPath("/home/user/.moltbot")).toBe(false);
      expect(isProbablySyncedPath("C:\\Users\\test\\.moltbot")).toBe(false);
      expect(isProbablySyncedPath("/var/lib/moltbot")).toBe(false);
    });
  });

  describe("looksLikeEnvRef", () => {
    it("detects env var references", () => {
      expect(looksLikeEnvRef("${MY_SECRET}")).toBe(true);
      expect(looksLikeEnvRef("  ${ENV_VAR}  ")).toBe(true);
    });

    it("rejects non-env refs", () => {
      expect(looksLikeEnvRef("plain-value")).toBe(false);
      expect(looksLikeEnvRef("${incomplete")).toBe(false);
      expect(looksLikeEnvRef("incomplete}")).toBe(false);
      expect(looksLikeEnvRef("$ENV")).toBe(false);
      expect(looksLikeEnvRef("")).toBe(false);
    });
  });

  describe("inferParamBFromIdOrName", () => {
    it("extracts parameter size from model IDs", () => {
      expect(inferParamBFromIdOrName("mistral-8b")).toBe(8);
      expect(inferParamBFromIdOrName("llama-70b")).toBe(70);
      expect(inferParamBFromIdOrName("phi-3.5b")).toBe(3.5);
      expect(inferParamBFromIdOrName("ollama/mistral-8b")).toBe(8);
    });

    it("returns largest value when multiple sizes present", () => {
      expect(inferParamBFromIdOrName("model-7b-fine-tuned-from-70b")).toBe(70);
    });

    it("returns null when no size found", () => {
      expect(inferParamBFromIdOrName("gpt-4")).toBe(null);
      expect(inferParamBFromIdOrName("claude-opus")).toBe(null);
      expect(inferParamBFromIdOrName("random-model")).toBe(null);
    });

    it("handles edge cases", () => {
      expect(inferParamBFromIdOrName("")).toBe(null);
      expect(inferParamBFromIdOrName("b8")).toBe(null); // b before number
      expect(inferParamBFromIdOrName("8")).toBe(null); // no b suffix
    });
  });

  describe("isGptModel", () => {
    it("detects GPT models", () => {
      expect(isGptModel("gpt-4")).toBe(true);
      expect(isGptModel("gpt-3.5-turbo")).toBe(true);
      expect(isGptModel("openai/gpt-4")).toBe(true);
      expect(isGptModel("GPT-4o")).toBe(true);
    });

    it("rejects non-GPT models", () => {
      expect(isGptModel("claude-3")).toBe(false);
      expect(isGptModel("llama-2")).toBe(false);
      expect(isGptModel("mistral-7b")).toBe(false);
    });
  });

  describe("isGpt5OrHigher", () => {
    it("detects GPT-5 and higher", () => {
      expect(isGpt5OrHigher("gpt-5")).toBe(true);
      expect(isGpt5OrHigher("gpt-5-turbo")).toBe(true);
      expect(isGpt5OrHigher("openai/gpt-5")).toBe(true);
    });

    it("rejects GPT-4 and lower", () => {
      expect(isGpt5OrHigher("gpt-4")).toBe(false);
      expect(isGpt5OrHigher("gpt-4o")).toBe(false);
      expect(isGpt5OrHigher("gpt-3.5-turbo")).toBe(false);
    });
  });

  describe("isClaudeModel", () => {
    it("detects Claude models", () => {
      expect(isClaudeModel("claude-3")).toBe(true);
      expect(isClaudeModel("claude-opus")).toBe(true);
      expect(isClaudeModel("anthropic/claude-3.5-sonnet")).toBe(true);
      expect(isClaudeModel("CLAUDE-3-haiku")).toBe(true);
    });

    it("rejects non-Claude models", () => {
      expect(isClaudeModel("gpt-4")).toBe(false);
      expect(isClaudeModel("llama-2")).toBe(false);
    });
  });

  describe("isClaude45OrHigher", () => {
    it("detects Claude 4.5 and higher", () => {
      expect(isClaude45OrHigher("claude-opus-4-5")).toBe(true);
      expect(isClaude45OrHigher("claude-opus-45")).toBe(true);
      expect(isClaude45OrHigher("claude-4.5")).toBe(true);
      expect(isClaude45OrHigher("venice/claude-opus-45")).toBe(true);
    });

    it("rejects older Claude versions", () => {
      expect(isClaude45OrHigher("claude-3")).toBe(false);
      expect(isClaude45OrHigher("claude-3.5-sonnet")).toBe(false);
      expect(isClaude45OrHigher("claude-opus")).toBe(false);
      expect(isClaude45OrHigher("claude-haiku-4-5")).toBe(true); // haiku 4.5 counts
    });
  });
});

describe("audit-extra collection functions", () => {
  describe("collectAttackSurfaceSummaryFindings", () => {
    it("returns info-level attack surface summary", () => {
      const cfg: MoltbotConfig = {
        channels: { whatsapp: { groupPolicy: "open" }, telegram: { groupPolicy: "allowlist" } },
        tools: { elevated: { enabled: true } },
        hooks: { enabled: true },
        browser: { enabled: true },
      };

      const findings = collectAttackSurfaceSummaryFindings(cfg);

      expect(findings).toHaveLength(1);
      expect(findings[0].checkId).toBe("summary.attack_surface");
      expect(findings[0].severity).toBe("info");
      expect(findings[0].detail).toContain("open=1");
      expect(findings[0].detail).toContain("allowlist=1");
      expect(findings[0].detail).toContain("tools.elevated: enabled");
      expect(findings[0].detail).toContain("hooks: enabled");
      expect(findings[0].detail).toContain("browser control: enabled");
    });

    it("handles empty config", () => {
      const findings = collectAttackSurfaceSummaryFindings({});

      expect(findings).toHaveLength(1);
      expect(findings[0].detail).toContain("open=0");
      expect(findings[0].detail).toContain("tools.elevated: enabled"); // default enabled
    });
  });

  describe("collectSyncedFolderFindings", () => {
    it("warns about synced state dir", () => {
      const findings = collectSyncedFolderFindings({
        stateDir: "/Users/test/Dropbox/.moltbot",
        configPath: "/Users/test/.moltbot/moltbot.json",
      });

      expect(findings).toHaveLength(1);
      expect(findings[0].checkId).toBe("fs.synced_dir");
      expect(findings[0].severity).toBe("warn");
    });

    it("warns about synced config path", () => {
      const findings = collectSyncedFolderFindings({
        stateDir: "/Users/test/.moltbot",
        configPath: "/Users/test/iCloud Drive/moltbot.json",
      });

      expect(findings).toHaveLength(1);
      expect(findings[0].checkId).toBe("fs.synced_dir");
    });

    it("returns empty for non-synced paths", () => {
      const findings = collectSyncedFolderFindings({
        stateDir: "/home/user/.moltbot",
        configPath: "/home/user/.moltbot/moltbot.json",
      });

      expect(findings).toHaveLength(0);
    });
  });

  describe("collectSecretsInConfigFindings", () => {
    it("warns about gateway password in config", () => {
      const cfg: MoltbotConfig = {
        gateway: { auth: { password: "my-plaintext-password" } },
      };

      const findings = collectSecretsInConfigFindings(cfg);

      expect(findings).toContainEqual(
        expect.objectContaining({
          checkId: "config.secrets.gateway_password_in_config",
          severity: "warn",
        }),
      );
    });

    it("does not warn when password is env ref", () => {
      const cfg: MoltbotConfig = {
        gateway: { auth: { password: "${GATEWAY_PASSWORD}" } },
      };

      const findings = collectSecretsInConfigFindings(cfg);

      expect(findings).not.toContainEqual(
        expect.objectContaining({ checkId: "config.secrets.gateway_password_in_config" }),
      );
    });

    it("warns about hooks token in config", () => {
      const cfg: MoltbotConfig = {
        hooks: { enabled: true, token: "my-hooks-token" },
      };

      const findings = collectSecretsInConfigFindings(cfg);

      expect(findings).toContainEqual(
        expect.objectContaining({
          checkId: "config.secrets.hooks_token_in_config",
          severity: "info",
        }),
      );
    });
  });

  describe("collectHooksHardeningFindings", () => {
    it("warns when hooks token is too short", () => {
      const cfg: MoltbotConfig = {
        hooks: { enabled: true, token: "short" },
      };

      const findings = collectHooksHardeningFindings(cfg);

      expect(findings).toContainEqual(
        expect.objectContaining({
          checkId: "hooks.token_too_short",
          severity: "warn",
        }),
      );
    });

    it("flags critical when hooks path is /", () => {
      const cfg: MoltbotConfig = {
        hooks: { enabled: true, path: "/" },
      };

      const findings = collectHooksHardeningFindings(cfg);

      expect(findings).toContainEqual(
        expect.objectContaining({
          checkId: "hooks.path_root",
          severity: "critical",
        }),
      );
    });

    it("returns empty when hooks disabled", () => {
      const cfg: MoltbotConfig = {
        hooks: { enabled: false, token: "x" },
      };

      const findings = collectHooksHardeningFindings(cfg);

      expect(findings).toHaveLength(0);
    });
  });

  describe("collectModelHygieneFindings", () => {
    it("warns about legacy GPT-3.5 models", () => {
      const cfg: MoltbotConfig = {
        agents: { defaults: { model: { primary: "openai/gpt-3.5-turbo" } } },
      };

      const findings = collectModelHygieneFindings(cfg);

      expect(findings).toContainEqual(
        expect.objectContaining({
          checkId: "models.legacy",
          severity: "warn",
        }),
      );
    });

    it("warns about weak tier (Haiku) models", () => {
      const cfg: MoltbotConfig = {
        agents: { defaults: { model: { primary: "anthropic/claude-3-haiku" } } },
      };

      const findings = collectModelHygieneFindings(cfg);

      expect(findings).toContainEqual(
        expect.objectContaining({
          checkId: "models.weak_tier",
          severity: "warn",
        }),
      );
    });

    it("returns empty for modern models", () => {
      const cfg: MoltbotConfig = {
        agents: { defaults: { model: { primary: "anthropic/claude-opus-4-5" } } },
      };

      const findings = collectModelHygieneFindings(cfg);

      expect(findings).toHaveLength(0);
    });
  });

  describe("collectExposureMatrixFindings", () => {
    it("flags open groups with elevated tools", () => {
      const cfg: MoltbotConfig = {
        channels: { whatsapp: { groupPolicy: "open" } },
        tools: { elevated: { enabled: true } },
      };

      const findings = collectExposureMatrixFindings(cfg);

      expect(findings).toContainEqual(
        expect.objectContaining({
          checkId: "security.exposure.open_groups_with_elevated",
          severity: "critical",
        }),
      );
    });

    it("returns empty when elevated disabled", () => {
      const cfg: MoltbotConfig = {
        channels: { whatsapp: { groupPolicy: "open" } },
        tools: { elevated: { enabled: false } },
      };

      const findings = collectExposureMatrixFindings(cfg);

      expect(findings).toHaveLength(0);
    });

    it("returns empty when groups use allowlist", () => {
      const cfg: MoltbotConfig = {
        channels: { whatsapp: { groupPolicy: "allowlist" } },
        tools: { elevated: { enabled: true } },
      };

      const findings = collectExposureMatrixFindings(cfg);

      expect(findings).toHaveLength(0);
    });
  });
});
