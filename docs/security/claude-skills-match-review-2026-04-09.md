---
summary: "Review of Tyler's Claude skills that map well to Moltbot/OpenClaw"
title: "2026-04-09 Claude Skills Match Review"
---

# 2026-04-09 Claude Skills Match Review

This review covers the skill set currently present under `~/.claude/skills` and
evaluates which ones are strong candidates for OpenClaw/Moltbot adaptation.

## Best matches

### 1. `vps`

Strong match for Moltbot as an operator-only workspace skill.

Why it fits:

- maps directly to operational runbooks
- already has concise command-style behavior
- useful over chat or CLI for personal infrastructure

Recommended OpenClaw form:

- workspace-local skill, not bundled
- operator-only agent allowlist
- target-specific commands limited to approved hosts/services

Do not port as-is if it allows arbitrary remote exec. Keep `exec` either
disabled or heavily constrained.

### 2. `status`

Strong match as a personal operations dashboard skill.

Why it fits:

- good synthesis pattern for multi-source health reporting
- aligns with OpenClaw's channel-driven interaction model
- complements gateway health and VPS status nicely

Recommended OpenClaw form:

- workspace skill that reads gateway health, service status, and selected
  personal data sources
- keep output short and channel-friendly

### 3. `sync`

Strong match for repo hygiene and fork maintenance.

Why it fits:

- you already use upstream/fork sync heavily
- OpenClaw can expose this as a narrowly-scoped maintenance skill
- low ambiguity, high repeat value

Recommended OpenClaw form:

- workspace skill with explicit repo allowlist
- no destructive sync steps without confirmation

### 4. `github-workflow`

Good match, but mostly as process guidance rather than a new capability.

Why it fits:

- overlaps with existing GitHub and coding workflows
- useful as a repo-maintainer skill/rule set

Recommended OpenClaw form:

- personal or workspace skill
- keep it focused on policy and branch hygiene, not broad automation

### 5. `source-code-scanning`

Good match for security review workflows.

Why it fits:

- aligns with the hardened-fork direction
- useful when reviewing plugins, channels, and deploy assets

Recommended OpenClaw form:

- operator/security-only skill
- keep it read-mostly
- use it to drive audits, not automatic exploitation

## Partial matches

### `research`

Useful for buying/building decisions, but this is not OpenClaw-specific. Better
kept as a personal general-purpose skill unless you want the assistant to do
tool/vendor evaluation regularly.

### `plan`, `inbox`, `journal`, `followup`, `email`

These can work with OpenClaw, especially through Telegram or local channels, but
they are personal productivity workflows rather than fork-specific matches.
They are best added later once the gateway, skills, and auth surfaces are
stable.

## Poor matches

Most offensive security/pentest orchestration skills under
`~/.claude/skills/security/*` are not good direct fits for Moltbot as an
always-on personal assistant. They are too broad, high-risk, or too easy to
misuse when exposed through channels.

Examples to avoid porting directly:

- exploitation-oriented cloud/container testing
- broad pentest orchestration
- automatic PoC generation
- social engineering workflows

## Recommended port order

1. `vps` as a constrained operator skill
2. `status` as a concise daily ops dashboard
3. `sync` as a repo maintenance skill
4. `source-code-scanning` as a review-only security skill

## Suggested OpenClaw constraints

For any adapted Claude skill:

- keep it workspace-local first
- allowlist it only for a trusted operator agent
- prefer read-only commands
- require confirmation for restart, deploy, or remote mutation actions
- do not expose arbitrary shell execution through a user-invocable skill
