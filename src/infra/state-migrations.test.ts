import { describe, expect, it } from "vitest";

import {
  canonicalizeSessionKeyForAgent,
  isLegacyGroupKey,
  isSurfaceGroupKey,
  mergeSessionEntry,
} from "./state-migrations.js";
import type { SessionEntryLike } from "./state-migrations.fs.js";

describe("state-migrations internal functions", () => {
  describe("isSurfaceGroupKey", () => {
    it("detects :group: keys", () => {
      expect(isSurfaceGroupKey("agent:main:whatsapp:group:123@g.us")).toBe(true);
      expect(isSurfaceGroupKey("whatsapp:group:abc")).toBe(true);
    });

    it("detects :channel: keys", () => {
      expect(isSurfaceGroupKey("agent:main:slack:channel:C123")).toBe(true);
      expect(isSurfaceGroupKey("discord:channel:456")).toBe(true);
    });

    it("rejects keys without group/channel markers", () => {
      expect(isSurfaceGroupKey("agent:main:main")).toBe(false);
      expect(isSurfaceGroupKey("+1555")).toBe(false);
      expect(isSurfaceGroupKey("whatsapp:+1555")).toBe(false);
    });
  });

  describe("isLegacyGroupKey", () => {
    it("detects group: prefix", () => {
      expect(isLegacyGroupKey("group:123@g.us")).toBe(true);
      expect(isLegacyGroupKey("group:abc")).toBe(true);
    });

    it("detects bare WhatsApp group JIDs", () => {
      expect(isLegacyGroupKey("123456789@g.us")).toBe(true);
      expect(isLegacyGroupKey("1234-5678@g.us")).toBe(true);
    });

    it("detects whatsapp: prefixed group JIDs without :group:", () => {
      expect(isLegacyGroupKey("whatsapp:123@g.us")).toBe(true);
      expect(isLegacyGroupKey("WhatsApp:ABC@g.us")).toBe(true);
    });

    it("rejects properly formatted group keys", () => {
      expect(isLegacyGroupKey("whatsapp:group:123@g.us")).toBe(false);
      expect(isLegacyGroupKey("agent:main:whatsapp:group:123@g.us")).toBe(false);
    });

    it("rejects non-group keys", () => {
      expect(isLegacyGroupKey("+1555")).toBe(false);
      expect(isLegacyGroupKey("whatsapp:+1555")).toBe(false);
      expect(isLegacyGroupKey("agent:main:main")).toBe(false);
    });

    it("handles empty and whitespace keys", () => {
      expect(isLegacyGroupKey("")).toBe(false);
      expect(isLegacyGroupKey("   ")).toBe(false);
      expect(isLegacyGroupKey("  group:abc  ")).toBe(true);
    });

    it("handles case-insensitive @g.us detection", () => {
      expect(isLegacyGroupKey("123@G.US")).toBe(true);
      expect(isLegacyGroupKey("123@G.Us")).toBe(true);
    });
  });

  describe("canonicalizeSessionKeyForAgent", () => {
    it("adds agent prefix to bare phone numbers", () => {
      expect(
        canonicalizeSessionKeyForAgent({
          key: "+1555",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:+1555");
    });

    it("canonicalizes main aliases", () => {
      expect(
        canonicalizeSessionKeyForAgent({
          key: "main",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:main");

      expect(
        canonicalizeSessionKeyForAgent({
          key: "work",
          agentId: "main",
          mainKey: "work",
        }),
      ).toBe("agent:main:work");
    });

    it("lowercases all keys", () => {
      // Keys with agent: prefix are recognized and lowercased
      expect(
        canonicalizeSessionKeyForAgent({
          key: "agent:MAIN:Slack:Channel:C123",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:slack:channel:c123");

      // Keys without agent: prefix get prefixed and lowercased
      expect(
        canonicalizeSessionKeyForAgent({
          key: "Slack:Channel:C123",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:slack:channel:c123");
    });

    it("canonicalizes legacy group: prefix", () => {
      expect(
        canonicalizeSessionKeyForAgent({
          key: "group:123@g.us",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:whatsapp:group:123@g.us");

      expect(
        canonicalizeSessionKeyForAgent({
          key: "group:abc",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:unknown:group:abc");
    });

    it("canonicalizes bare WhatsApp group JIDs", () => {
      expect(
        canonicalizeSessionKeyForAgent({
          key: "123456789@g.us",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:whatsapp:group:123456789@g.us");
    });

    it("canonicalizes whatsapp: prefixed group JIDs", () => {
      expect(
        canonicalizeSessionKeyForAgent({
          key: "whatsapp:123@g.us",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:whatsapp:group:123@g.us");

      expect(
        canonicalizeSessionKeyForAgent({
          key: "whatsapp:group:456@g.us",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:whatsapp:group:456@g.us");
    });

    it("canonicalizes subagent keys", () => {
      expect(
        canonicalizeSessionKeyForAgent({
          key: "subagent:task-123",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:subagent:task-123");
    });

    it("passes through global key unchanged", () => {
      expect(
        canonicalizeSessionKeyForAgent({
          key: "global",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("global");

      expect(
        canonicalizeSessionKeyForAgent({
          key: "GLOBAL",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("global");
    });

    it("passes through unknown key unchanged", () => {
      expect(
        canonicalizeSessionKeyForAgent({
          key: "unknown",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("unknown");
    });

    it("handles already-canonical keys", () => {
      expect(
        canonicalizeSessionKeyForAgent({
          key: "agent:main:+1555",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:+1555");
    });

    it("handles empty key", () => {
      expect(
        canonicalizeSessionKeyForAgent({
          key: "",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("");

      expect(
        canonicalizeSessionKeyForAgent({
          key: "   ",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("");
    });

    it("handles different agent IDs", () => {
      expect(
        canonicalizeSessionKeyForAgent({
          key: "+1555",
          agentId: "work",
          mainKey: "main",
        }),
      ).toBe("agent:work:+1555");
    });

    it("canonicalizes surface group keys", () => {
      expect(
        canonicalizeSessionKeyForAgent({
          key: "slack:channel:C123",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:slack:channel:c123");

      expect(
        canonicalizeSessionKeyForAgent({
          key: "discord:group:456",
          agentId: "main",
          mainKey: "main",
        }),
      ).toBe("agent:main:discord:group:456");
    });
  });

  describe("mergeSessionEntry", () => {
    it("returns incoming when no existing", () => {
      const incoming: SessionEntryLike = { sessionId: "a", updatedAt: 100 };
      const result = mergeSessionEntry({ existing: undefined, incoming });
      expect(result).toBe(incoming);
    });

    it("prefers newer entry by updatedAt", () => {
      const existing: SessionEntryLike = { sessionId: "old", updatedAt: 100 };
      const incoming: SessionEntryLike = { sessionId: "new", updatedAt: 200 };
      const result = mergeSessionEntry({ existing, incoming });
      expect(result.sessionId).toBe("new");
    });

    it("prefers existing when incoming is older", () => {
      const existing: SessionEntryLike = { sessionId: "old", updatedAt: 200 };
      const incoming: SessionEntryLike = { sessionId: "new", updatedAt: 100 };
      const result = mergeSessionEntry({ existing, incoming });
      expect(result.sessionId).toBe("old");
    });

    it("prefers existing on tie by default", () => {
      const existing: SessionEntryLike = { sessionId: "existing", updatedAt: 100 };
      const incoming: SessionEntryLike = { sessionId: "incoming", updatedAt: 100 };
      const result = mergeSessionEntry({ existing, incoming });
      expect(result.sessionId).toBe("existing");
    });

    it("prefers incoming on tie when preferIncomingOnTie is true", () => {
      const existing: SessionEntryLike = { sessionId: "existing", updatedAt: 100 };
      const incoming: SessionEntryLike = { sessionId: "incoming", updatedAt: 100 };
      const result = mergeSessionEntry({ existing, incoming, preferIncomingOnTie: true });
      expect(result.sessionId).toBe("incoming");
    });

    it("treats missing updatedAt as 0", () => {
      const existing: SessionEntryLike = { sessionId: "old" };
      const incoming: SessionEntryLike = { sessionId: "new", updatedAt: 1 };
      const result = mergeSessionEntry({ existing, incoming });
      expect(result.sessionId).toBe("new");
    });

    it("treats non-finite updatedAt as 0", () => {
      const existing: SessionEntryLike = { sessionId: "old", updatedAt: NaN };
      const incoming: SessionEntryLike = { sessionId: "new", updatedAt: 1 };
      const result = mergeSessionEntry({ existing, incoming });
      expect(result.sessionId).toBe("new");
    });

    it("handles both entries having missing updatedAt", () => {
      const existing: SessionEntryLike = { sessionId: "existing" };
      const incoming: SessionEntryLike = { sessionId: "incoming" };
      const result = mergeSessionEntry({ existing, incoming });
      expect(result.sessionId).toBe("existing");
    });
  });
});
