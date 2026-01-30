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
