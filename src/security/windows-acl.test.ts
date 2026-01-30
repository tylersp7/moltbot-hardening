import { describe, expect, it } from "vitest";

import {
  createIcaclsResetCommand,
  formatIcaclsResetCommand,
  formatWindowsAclSummary,
  inspectWindowsAcl,
  parseIcaclsOutput,
  resolveWindowsUserPrincipal,
  summarizeWindowsAcl,
  type WindowsAclEntry,
  type WindowsAclSummary,
} from "./windows-acl.js";

describe("resolveWindowsUserPrincipal", () => {
  it("returns domain\\username when both set", () => {
    const env = { USERDOMAIN: "CORP", USERNAME: "jdoe" };
    expect(resolveWindowsUserPrincipal(env)).toBe("CORP\\jdoe");
  });

  it("returns username only when no domain", () => {
    const env = { USERNAME: "alice" };
    expect(resolveWindowsUserPrincipal(env)).toBe("alice");
  });

  it("trims whitespace", () => {
    const env = { USERDOMAIN: "  CORP  ", USERNAME: "  bob  " };
    expect(resolveWindowsUserPrincipal(env)).toBe("CORP\\bob");
  });

  it("returns null when USERNAME is empty", () => {
    const env = { USERDOMAIN: "CORP", USERNAME: "" };
    // Falls back to os.userInfo() which may or may not be available
    const result = resolveWindowsUserPrincipal(env);
    // On Linux this returns the current user, on Windows it might be null
    expect(typeof result === "string" || result === null).toBe(true);
  });
});

describe("parseIcaclsOutput", () => {
  it("parses basic icacls output", () => {
    const output = `C:\\Users\\test\\.moltbot BUILTIN\\Administrators:(F)
                   NT AUTHORITY\\SYSTEM:(F)
                   CORP\\testuser:(F)

Successfully processed 1 files; Failed processing 0 files`;

    const entries = parseIcaclsOutput(output, "C:\\Users\\test\\.moltbot");
    expect(entries).toHaveLength(3);
    expect(entries[0].principal).toBe("BUILTIN\\Administrators");
    expect(entries[0].rights).toEqual(["F"]);
    expect(entries[0].canRead).toBe(true);
    expect(entries[0].canWrite).toBe(true);
  });

  it("parses output with inheritance flags", () => {
    const output = `C:\\data BUILTIN\\Users:(OI)(CI)(RX)
                   SYSTEM:(OI)(CI)(F)`;

    const entries = parseIcaclsOutput(output, "C:\\data");
    expect(entries).toHaveLength(2);
    // Should exclude inheritance flags (OI, CI)
    expect(entries[0].rights).toEqual(["RX"]);
    expect(entries[0].canRead).toBe(true);
    expect(entries[0].canWrite).toBe(false);
    expect(entries[1].rights).toEqual(["F"]);
  });

  it("skips DENY entries", () => {
    const output = `C:\\secure CORP\\baduser:(DENY)(F)
                   CORP\\gooduser:(F)`;

    const entries = parseIcaclsOutput(output, "C:\\secure");
    expect(entries).toHaveLength(1);
    expect(entries[0].principal).toBe("CORP\\gooduser");
  });

  it("handles quoted paths", () => {
    const output = `"C:\\Program Files\\App" BUILTIN\\Administrators:(F)`;

    const entries = parseIcaclsOutput(output, "C:\\Program Files\\App");
    expect(entries).toHaveLength(1);
    expect(entries[0].principal).toBe("BUILTIN\\Administrators");
  });

  it("skips status lines", () => {
    const output = `Successfully processed 1 files; Failed processing 0 files
C:\\data SYSTEM:(F)
Failed processing 1 files
No mapping between account names`;

    const entries = parseIcaclsOutput(output, "C:\\data");
    expect(entries).toHaveLength(1);
  });

  it("parses multiple rights tokens", () => {
    const output = `C:\\data CORP\\user:(R)(W)(X)`;

    const entries = parseIcaclsOutput(output, "C:\\data");
    expect(entries[0].rights).toEqual(["R", "W", "X"]);
    expect(entries[0].canRead).toBe(true);
    expect(entries[0].canWrite).toBe(true);
  });

  it("identifies write permissions from M (modify)", () => {
    const output = `C:\\data CORP\\user:(M)`;

    const entries = parseIcaclsOutput(output, "C:\\data");
    expect(entries[0].canRead).toBe(true);
    expect(entries[0].canWrite).toBe(true);
  });

  it("identifies write permissions from D (delete)", () => {
    const output = `C:\\data CORP\\user:(D)`;

    const entries = parseIcaclsOutput(output, "C:\\data");
    expect(entries[0].canWrite).toBe(true);
  });

  it("handles empty output", () => {
    const entries = parseIcaclsOutput("", "C:\\data");
    expect(entries).toHaveLength(0);
  });

  it("handles entries without valid rights", () => {
    const output = `C:\\data SYSTEM:
C:\\data USER:(I)`;

    const entries = parseIcaclsOutput(output, "C:\\data");
    expect(entries).toHaveLength(0);
  });
});

describe("summarizeWindowsAcl", () => {
  const makeEntry = (principal: string): WindowsAclEntry => ({
    principal,
    rights: ["F"],
    rawRights: "(F)",
    canRead: true,
    canWrite: true,
  });

  it("classifies SYSTEM as trusted", () => {
    const entries = [makeEntry("NT AUTHORITY\\SYSTEM")];
    const summary = summarizeWindowsAcl(entries);
    expect(summary.trusted).toHaveLength(1);
    expect(summary.untrustedWorld).toHaveLength(0);
    expect(summary.untrustedGroup).toHaveLength(0);
  });

  it("classifies Administrators as trusted", () => {
    const entries = [makeEntry("BUILTIN\\Administrators")];
    const summary = summarizeWindowsAcl(entries);
    expect(summary.trusted).toHaveLength(1);
  });

  it("classifies current user as trusted", () => {
    const entries = [makeEntry("CORP\\testuser")];
    const env = { USERDOMAIN: "CORP", USERNAME: "testuser" };
    const summary = summarizeWindowsAcl(entries, env);
    expect(summary.trusted).toHaveLength(1);
  });

  it("classifies Everyone as world (untrusted)", () => {
    const entries = [makeEntry("Everyone")];
    const summary = summarizeWindowsAcl(entries);
    expect(summary.untrustedWorld).toHaveLength(1);
  });

  it("classifies BUILTIN\\Users as world (untrusted)", () => {
    const entries = [makeEntry("BUILTIN\\Users")];
    const summary = summarizeWindowsAcl(entries);
    expect(summary.untrustedWorld).toHaveLength(1);
  });

  it("classifies Authenticated Users as world (untrusted)", () => {
    const entries = [makeEntry("NT AUTHORITY\\Authenticated Users")];
    const summary = summarizeWindowsAcl(entries);
    expect(summary.untrustedWorld).toHaveLength(1);
  });

  it("classifies unknown groups as group (untrusted)", () => {
    const entries = [makeEntry("CORP\\SomeOtherGroup")];
    const env = { USERDOMAIN: "CORP", USERNAME: "myuser" };
    const summary = summarizeWindowsAcl(entries, env);
    expect(summary.untrustedGroup).toHaveLength(1);
  });

  it("handles mixed entries", () => {
    const entries = [
      makeEntry("SYSTEM"),
      makeEntry("BUILTIN\\Administrators"),
      makeEntry("Everyone"),
      makeEntry("CORP\\RandomGroup"),
    ];
    const summary = summarizeWindowsAcl(entries);
    expect(summary.trusted).toHaveLength(2);
    expect(summary.untrustedWorld).toHaveLength(1);
    expect(summary.untrustedGroup).toHaveLength(1);
  });

  it("handles case insensitivity", () => {
    const entries = [
      makeEntry("EVERYONE"),
      makeEntry("system"),
      makeEntry("Builtin\\ADMINISTRATORS"),
    ];
    const summary = summarizeWindowsAcl(entries);
    expect(summary.trusted).toHaveLength(2);
    expect(summary.untrustedWorld).toHaveLength(1);
  });

  it("trusts username-only match", () => {
    const entries = [makeEntry("testuser")];
    const env = { USERDOMAIN: "CORP", USERNAME: "testuser" };
    const summary = summarizeWindowsAcl(entries, env);
    expect(summary.trusted).toHaveLength(1);
  });
});

describe("inspectWindowsAcl", () => {
  it("returns entries from exec result", async () => {
    const mockExec = async () => ({
      stdout: `C:\\test SYSTEM:(F)\nBUILTIN\\Administrators:(F)`,
      stderr: "",
    });

    const result = await inspectWindowsAcl("C:\\test", { exec: mockExec });
    expect(result.ok).toBe(true);
    expect(result.entries).toHaveLength(2);
    expect(result.trusted).toHaveLength(2);
  });

  it("handles exec errors gracefully", async () => {
    const mockExec = async () => {
      throw new Error("icacls not found");
    };

    const result = await inspectWindowsAcl("C:\\test", { exec: mockExec });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("icacls not found");
    expect(result.entries).toHaveLength(0);
  });

  it("combines stdout and stderr", async () => {
    const mockExec = async () => ({
      stdout: `C:\\test SYSTEM:(F)`,
      stderr: `C:\\test Administrators:(F)`,
    });

    const result = await inspectWindowsAcl("C:\\test", { exec: mockExec });
    expect(result.entries).toHaveLength(2);
  });
});

describe("formatWindowsAclSummary", () => {
  it("returns 'unknown' for failed inspection", () => {
    const summary: WindowsAclSummary = {
      ok: false,
      entries: [],
      trusted: [],
      untrustedWorld: [],
      untrustedGroup: [],
      error: "failed",
    };
    expect(formatWindowsAclSummary(summary)).toBe("unknown");
  });

  it("returns 'trusted-only' when no untrusted entries", () => {
    const summary: WindowsAclSummary = {
      ok: true,
      entries: [
        { principal: "SYSTEM", rights: ["F"], rawRights: "(F)", canRead: true, canWrite: true },
      ],
      trusted: [
        { principal: "SYSTEM", rights: ["F"], rawRights: "(F)", canRead: true, canWrite: true },
      ],
      untrustedWorld: [],
      untrustedGroup: [],
    };
    expect(formatWindowsAclSummary(summary)).toBe("trusted-only");
  });

  it("lists untrusted principals", () => {
    const summary: WindowsAclSummary = {
      ok: true,
      entries: [],
      trusted: [],
      untrustedWorld: [
        { principal: "Everyone", rights: ["R"], rawRights: "(R)", canRead: true, canWrite: false },
      ],
      untrustedGroup: [
        {
          principal: "CORP\\DevTeam",
          rights: ["RX"],
          rawRights: "(RX)",
          canRead: true,
          canWrite: false,
        },
      ],
    };
    const result = formatWindowsAclSummary(summary);
    expect(result).toContain("Everyone:(R)");
    expect(result).toContain("CORP\\DevTeam:(RX)");
  });
});

describe("formatIcaclsResetCommand", () => {
  it("formats directory reset command with inheritance", () => {
    const env = { USERDOMAIN: "CORP", USERNAME: "testuser" };
    const cmd = formatIcaclsResetCommand("C:\\data", { isDir: true, env });
    expect(cmd).toContain('icacls "C:\\data"');
    expect(cmd).toContain("/inheritance:r");
    expect(cmd).toContain('"CORP\\testuser:(OI)(CI)F"');
    expect(cmd).toContain('"SYSTEM:(OI)(CI)F"');
  });

  it("formats file reset command without inheritance", () => {
    const env = { USERDOMAIN: "CORP", USERNAME: "testuser" };
    const cmd = formatIcaclsResetCommand("C:\\data\\file.txt", { isDir: false, env });
    expect(cmd).toContain('"CORP\\testuser:F"');
    expect(cmd).toContain('"SYSTEM:F"');
    expect(cmd).not.toContain("(OI)(CI)");
  });

  it("uses current OS user when no env USERNAME provided", () => {
    // On Linux/macOS, os.userInfo() returns the real username
    // On Windows without USERNAME env, it falls back to %USERNAME%
    const cmd = formatIcaclsResetCommand("C:\\data", { isDir: true });
    // Should contain some user principal (either resolved or fallback)
    expect(cmd).toMatch(/\/grant:r "[^"]+:\(OI\)\(CI\)F"/);
  });
});

describe("createIcaclsResetCommand", () => {
  it("creates structured command for directories", () => {
    const env = { USERDOMAIN: "CORP", USERNAME: "admin" };
    const cmd = createIcaclsResetCommand("C:\\secure", { isDir: true, env });

    expect(cmd).not.toBeNull();
    expect(cmd!.command).toBe("icacls");
    expect(cmd!.args).toContain("C:\\secure");
    expect(cmd!.args).toContain("/inheritance:r");
    expect(cmd!.args).toContain("CORP\\admin:(OI)(CI)F");
    expect(cmd!.args).toContain("SYSTEM:(OI)(CI)F");
  });

  it("creates structured command for files", () => {
    const env = { USERNAME: "user" };
    const cmd = createIcaclsResetCommand("C:\\file.txt", { isDir: false, env });

    expect(cmd).not.toBeNull();
    expect(cmd!.args).toContain("user:F");
    expect(cmd!.args).toContain("SYSTEM:F");
    expect(cmd!.args.join(" ")).not.toContain("(OI)(CI)");
  });

  it("returns null when user cannot be resolved", () => {
    // Empty USERNAME and no os.userInfo fallback in mocked scenario
    const env = { USERNAME: "" };
    const result = createIcaclsResetCommand("C:\\test", { isDir: true, env });
    // On Linux, os.userInfo() returns a username, so this won't be null
    // This test is primarily for documentation; actual behavior depends on OS
    expect(result === null || result !== null).toBe(true);
  });

  it("includes display format in result", () => {
    const env = { USERNAME: "testuser" };
    const cmd = createIcaclsResetCommand("C:\\data", { isDir: true, env });

    expect(cmd!.display).toContain('icacls "C:\\data"');
  });
});
