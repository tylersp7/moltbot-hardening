import { describe, expect, it, vi } from "vitest";

import type { RuntimeEnv } from "../runtime.js";
import type { WizardPrompter } from "../wizard/prompts.js";
import { createVpsAwareOAuthHandlers } from "./oauth-flow.js";

const noopAsync = async () => {};
const noop = () => {};

function createMockPrompter(overrides?: Partial<WizardPrompter>): WizardPrompter {
  return {
    intro: vi.fn(noopAsync),
    outro: vi.fn(noopAsync),
    note: vi.fn(noopAsync),
    select: vi.fn(async () => "" as never),
    multiselect: vi.fn(async () => []),
    text: vi.fn(async () => ""),
    confirm: vi.fn(async () => false),
    progress: vi.fn(() => ({ update: noop, stop: noop })),
    ...overrides,
  };
}

function createMockRuntime(): RuntimeEnv & { log: ReturnType<typeof vi.fn> } {
  return {
    log: vi.fn(),
    error: vi.fn(),
    exit: vi.fn((code: number) => {
      throw new Error(`exit:${code}`);
    }),
  };
}

describe("createVpsAwareOAuthHandlers", () => {
  describe("remote mode (isRemote=true)", () => {
    it("stops spinner and logs URL for manual entry", async () => {
      const text = vi.fn().mockResolvedValue("https://redirect.url?code=abc123");
      const prompter = createMockPrompter({ text });
      const runtime = createMockRuntime();
      const stop = vi.fn();
      const update = vi.fn();
      const spin = { update, stop };
      const openUrl = vi.fn();

      const handlers = createVpsAwareOAuthHandlers({
        isRemote: true,
        prompter,
        runtime,
        spin,
        openUrl,
        localBrowserMessage: "Opening browser...",
      });

      await handlers.onAuth({ url: "https://auth.example.com/oauth" });

      expect(stop).toHaveBeenCalledWith("OAuth URL ready");
      expect(runtime.log).toHaveBeenCalledWith(
        expect.stringContaining("https://auth.example.com/oauth"),
      );
      expect(openUrl).not.toHaveBeenCalled();
    });

    it("prompts for redirect URL with default message", async () => {
      const text = vi.fn().mockResolvedValue("https://redirect.url?code=abc123");
      const prompter = createMockPrompter({ text });
      const runtime = createMockRuntime();
      const spin = { update: noop, stop: noop };

      const handlers = createVpsAwareOAuthHandlers({
        isRemote: true,
        prompter,
        runtime,
        spin,
        openUrl: vi.fn(),
        localBrowserMessage: "Opening browser...",
      });

      await handlers.onAuth({ url: "https://auth.example.com" });

      expect(text).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Paste the redirect URL (or authorization code)",
        }),
      );
    });

    it("uses custom manualPromptMessage when provided", async () => {
      const text = vi.fn().mockResolvedValue("custom-code");
      const prompter = createMockPrompter({ text });
      const runtime = createMockRuntime();
      const spin = { update: noop, stop: noop };

      const handlers = createVpsAwareOAuthHandlers({
        isRemote: true,
        prompter,
        runtime,
        spin,
        openUrl: vi.fn(),
        localBrowserMessage: "Opening browser...",
        manualPromptMessage: "Enter the code from your browser",
      });

      await handlers.onAuth({ url: "https://auth.example.com" });

      expect(text).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Enter the code from your browser",
        }),
      );
    });

    it("onPrompt returns the manual code from the auth flow", async () => {
      const text = vi.fn().mockResolvedValue("manual-redirect-code");
      const prompter = createMockPrompter({ text });
      const runtime = createMockRuntime();
      const spin = { update: noop, stop: noop };

      const handlers = createVpsAwareOAuthHandlers({
        isRemote: true,
        prompter,
        runtime,
        spin,
        openUrl: vi.fn(),
        localBrowserMessage: "Opening browser...",
      });

      // Trigger onAuth to set up the manual code promise
      await handlers.onAuth({ url: "https://auth.example.com" });

      // onPrompt should return the same promise
      const code = await handlers.onPrompt({ message: "Enter code" });
      expect(code).toBe("manual-redirect-code");
    });
  });

  describe("local mode (isRemote=false)", () => {
    it("updates spinner and opens URL in browser", async () => {
      const prompter = createMockPrompter();
      const runtime = createMockRuntime();
      const stop = vi.fn();
      const update = vi.fn();
      const spin = { update, stop };
      const openUrl = vi.fn().mockResolvedValue(undefined);

      const handlers = createVpsAwareOAuthHandlers({
        isRemote: false,
        prompter,
        runtime,
        spin,
        openUrl,
        localBrowserMessage: "Opening your browser...",
      });

      await handlers.onAuth({ url: "https://auth.example.com/oauth" });

      expect(update).toHaveBeenCalledWith("Opening your browser...");
      expect(openUrl).toHaveBeenCalledWith("https://auth.example.com/oauth");
      expect(runtime.log).toHaveBeenCalledWith("Open: https://auth.example.com/oauth");
      expect(stop).not.toHaveBeenCalled();
    });

    it("onPrompt prompts user directly when no manual code promise", async () => {
      const text = vi.fn().mockResolvedValue("prompted-code");
      const prompter = createMockPrompter({ text });
      const runtime = createMockRuntime();
      const spin = { update: noop, stop: noop };

      const handlers = createVpsAwareOAuthHandlers({
        isRemote: false,
        prompter,
        runtime,
        spin,
        openUrl: vi.fn(),
        localBrowserMessage: "Opening browser...",
      });

      // Don't call onAuth first - go straight to onPrompt
      const code = await handlers.onPrompt({
        message: "Enter the code",
        placeholder: "code-here",
      });

      expect(text).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Enter the code",
          placeholder: "code-here",
        }),
      );
      expect(code).toBe("prompted-code");
    });
  });

  describe("input validation", () => {
    it("rejects empty input in text prompts", async () => {
      let capturedValidate: ((value: string) => string | undefined) | undefined;
      const text = vi.fn().mockImplementation(async (opts) => {
        capturedValidate = opts.validate;
        return "valid-input";
      });
      const prompter = createMockPrompter({ text });
      const runtime = createMockRuntime();
      const spin = { update: noop, stop: noop };

      const handlers = createVpsAwareOAuthHandlers({
        isRemote: true,
        prompter,
        runtime,
        spin,
        openUrl: vi.fn(),
        localBrowserMessage: "Opening browser...",
      });

      await handlers.onAuth({ url: "https://auth.example.com" });

      expect(capturedValidate).toBeDefined();
      expect(capturedValidate?.("")).toBe("Required");
      expect(capturedValidate?.("   ")).toBe("Required");
      expect(capturedValidate?.("valid")).toBeUndefined();
    });

    it("accepts non-empty input", async () => {
      let capturedValidate: ((value: string) => string | undefined) | undefined;
      const text = vi.fn().mockImplementation(async (opts) => {
        capturedValidate = opts.validate;
        return "valid-input";
      });
      const prompter = createMockPrompter({ text });
      const runtime = createMockRuntime();
      const spin = { update: noop, stop: noop };

      const handlers = createVpsAwareOAuthHandlers({
        isRemote: false,
        prompter,
        runtime,
        spin,
        openUrl: vi.fn(),
        localBrowserMessage: "Opening browser...",
      });

      await handlers.onPrompt({ message: "Enter code" });

      expect(capturedValidate).toBeDefined();
      expect(capturedValidate?.("abc123")).toBeUndefined();
      expect(capturedValidate?.("  spaced  ")).toBeUndefined();
    });
  });

  describe("edge cases", () => {
    it("converts text prompt result to string", async () => {
      // Simulates a prompt that might return a non-string value
      const text = vi.fn().mockResolvedValue(12345);
      const prompter = createMockPrompter({ text });
      const runtime = createMockRuntime();
      const spin = { update: noop, stop: noop };

      const handlers = createVpsAwareOAuthHandlers({
        isRemote: false,
        prompter,
        runtime,
        spin,
        openUrl: vi.fn(),
        localBrowserMessage: "Opening browser...",
      });

      const code = await handlers.onPrompt({ message: "Enter code" });
      expect(code).toBe("12345");
      expect(typeof code).toBe("string");
    });

    it("handles openUrl errors gracefully", async () => {
      const prompter = createMockPrompter();
      const runtime = createMockRuntime();
      const spin = { update: noop, stop: noop };
      const openUrl = vi.fn().mockRejectedValue(new Error("Failed to open"));

      const handlers = createVpsAwareOAuthHandlers({
        isRemote: false,
        prompter,
        runtime,
        spin,
        openUrl,
        localBrowserMessage: "Opening browser...",
      });

      // Should propagate the error
      await expect(handlers.onAuth({ url: "https://auth.example.com" })).rejects.toThrow(
        "Failed to open",
      );
    });
  });
});
