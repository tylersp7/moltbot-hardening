# Security Hardening Design for VPS Deployment

**Date:** 2026-01-29
**Status:** Approved
**Threat Model:** Semi-public gateway with automations, curated plugins

## Overview

This design hardens a local moltbot fork for VPS deployment. The threat model assumes:
- Primary user is the operator, but automations receive external content
- Plugins are reviewed before installation (not arbitrary third-party)
- Browser automation is used, but dynamic JS execution is unnecessary

## Changes

### 1. Block Browser Evaluate Action

**Files:** `src/security/hardening.ts` (new), `src/agents/tools/browser-tool.ts`

Create a central hardening config with blocked browser actions. The blocklist includes `evaluate` which currently uses dynamic code execution patterns in `pw-tools-core.interactions.ts:227-257`.

In `browser-tool.ts`, check before executing `act` requests and return a helpful error message guiding the AI to use specific actions like click, type, or snapshot instead.

**Rationale:** The `evaluate` action runs arbitrary JS in the browser context. While input comes from AI tool calls (not raw user messages), prompt injection via automation content could manipulate the AI into executing malicious code.

### 2. Plugin Install Hardening

**File:** `src/plugins/install.ts`

**2a. Add `--ignore-scripts` to npm install:**

Change the npm install command to include `--ignore-scripts` flag.

**Rationale:** Prevents `preinstall`, `postinstall`, and other npm lifecycle scripts from executing during plugin installation. This is a common supply chain attack vector.

**2b. Add confirmation prompt:**

Before installing, display plugin source and require confirmation:

```
Warning: Plugin install: my-plugin
    Source: npm:my-plugin@1.2.0

    Plugins run with full system access. Only install plugins you trust.

    Continue? [y/N]
```

Add `--yes` flag to bypass for scripted installs.

### 3. Gateway Token Auto-Generation

**Files:** `src/gateway/auth.ts`, `src/security/hardening.ts`

When `resolveGatewayAuth()` is called with no token configured:

- Generate 32-byte cryptographically random token using `crypto.randomBytes`
- Encode as base64url (43 chars, 256 bits entropy)
- Save to config automatically
- Log once: "Generated secure gateway token (first run)"

### 4. Token Generation Command

**File:** `src/commands/config.ts`

New subcommand `moltbot config generate-token`:

```
$ moltbot config generate-token

Generated new gateway token:
  xK7m2...  (shown once)

Token saved to config. Previous token invalidated.
Restart gateway for change to take effect.
```

Flags:
- `--print-only` - Generate without saving (for external secret managers)
- `--force` - Skip confirmation when replacing existing token

### 5. Strict Security Mode

**Files:** `src/security/hardening.ts`, `src/security/audit.ts`, `src/gateway/server.ts`

**5a. Default strict mode on:**

Read `MOLTBOT_SECURITY_STRICT` env var, default to enabled.

**5b. Run audit on gateway startup:**

Before binding the server, run security audit. If strict mode is enabled and critical findings exist:
- Log each critical finding with title, detail, and remediation
- Exit with code 1, refusing to start

**5c. Escape hatch:**

`MOLTBOT_SECURITY_STRICT=0` disables enforcement but logs a prominent warning.

### 6. Webhook Signature Validation (No Changes Needed)

Audit confirmed all channels with inbound webhooks have proper validation:

| Channel | Method | Validation |
|---------|--------|------------|
| Line | HTTP webhook | Custom HMAC-SHA256 + timing-safe |
| Telegram | HTTP webhook | grammy `secretToken` (built-in) |
| Slack | HTTP webhook | `@slack/bolt` `signingSecret` (built-in) |
| Discord | WebSocket | N/A (outbound connection) |

## Files Changed

| File | Change |
|------|--------|
| `src/security/hardening.ts` | New - central hardening config |
| `src/agents/tools/browser-tool.ts` | Add blocklist check for browser actions |
| `src/plugins/install.ts` | Add `--ignore-scripts`, confirmation prompt |
| `src/gateway/auth.ts` | Auto-generate token on first run |
| `src/commands/config.ts` | Add `generate-token` subcommand |
| `src/gateway/server.ts` | Run security audit before startup |
| `src/security/audit.ts` | Export audit runner for gateway use |

## Testing

- Unit tests for `isBrowserActionBlocked()`
- Unit tests for `generateSecureToken()` entropy
- Integration test: gateway refuses to start with critical findings
- Integration test: plugin install with `--yes` bypasses prompt
- Manual test: `moltbot config generate-token` flow

## Security Properties

After implementation:
- No dynamic JS execution in browser context
- npm lifecycle scripts cannot run during plugin install
- Gateway tokens have 256 bits of entropy minimum
- Gateway refuses to start with critical security issues
- All webhook endpoints have signature validation
