import { describe, expect, it } from "vitest";

import { buildMentionRegexes, matchesMentionPatterns } from "../../auto-reply/reply/mentions.js";
import { resolveMentionGatingWithBypass } from "../../channels/mention-gating.js";
import { resolveChannelGroupRequireMention } from "../../config/group-policy.js";
import type { MoltbotConfig } from "../../config/config.js";

describe("signal mention gating", () => {
  const baseCfg: MoltbotConfig = {};

  it("gates group messages when requireMention is true and not mentioned", () => {
    const requireMention = resolveChannelGroupRequireMention({
      cfg: baseCfg,
      channel: "signal",
      groupId: "test-group",
    });
    // Default is true when no config overrides
    expect(requireMention).toBe(true);

    const mentionRegexes = buildMentionRegexes({
      messages: { groupChat: { mentionPatterns: ["\\bTestBot\\b"] } },
    });
    expect(mentionRegexes.length).toBeGreaterThan(0);

    const wasMentioned = matchesMentionPatterns("hello everyone", mentionRegexes);
    expect(wasMentioned).toBe(false);

    const gate = resolveMentionGatingWithBypass({
      isGroup: true,
      requireMention: true,
      canDetectMention: true,
      wasMentioned: false,
      allowTextCommands: true,
      hasControlCommand: false,
      commandAuthorized: false,
    });
    expect(gate.shouldSkip).toBe(true);
  });

  it("allows group messages when bot is mentioned", () => {
    const mentionRegexes = buildMentionRegexes({
      messages: { groupChat: { mentionPatterns: ["\\bTestBot\\b"] } },
    });

    const wasMentioned = matchesMentionPatterns("hey TestBot what do you think?", mentionRegexes);
    expect(wasMentioned).toBe(true);

    const gate = resolveMentionGatingWithBypass({
      isGroup: true,
      requireMention: true,
      canDetectMention: true,
      wasMentioned: true,
      allowTextCommands: true,
      hasControlCommand: false,
      commandAuthorized: false,
    });
    expect(gate.shouldSkip).toBe(false);
  });

  it("bypasses mention gating for authorized control commands", () => {
    const gate = resolveMentionGatingWithBypass({
      isGroup: true,
      requireMention: true,
      canDetectMention: true,
      wasMentioned: false,
      allowTextCommands: true,
      hasControlCommand: true,
      commandAuthorized: true,
    });
    expect(gate.shouldSkip).toBe(false);
    expect(gate.shouldBypassMention).toBe(true);
  });

  it("does not gate when requireMention is false", () => {
    const cfg: MoltbotConfig = {
      channels: {
        signal: { groups: { "*": { requireMention: false } } },
      },
    };
    const requireMention = resolveChannelGroupRequireMention({
      cfg,
      channel: "signal",
      groupId: "any-group",
    });
    expect(requireMention).toBe(false);

    const gate = resolveMentionGatingWithBypass({
      isGroup: true,
      requireMention: false,
      canDetectMention: true,
      wasMentioned: false,
      allowTextCommands: true,
      hasControlCommand: false,
      commandAuthorized: false,
    });
    expect(gate.shouldSkip).toBe(false);
  });
});
