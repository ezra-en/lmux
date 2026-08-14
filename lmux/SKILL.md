---
name: lmux
description: Use when working with Linear issues, projects, states, assignees, labels, comments, or migrating work between Linear workspaces — list/get/update/create/transition/migrate issues. lmux is the fast, correct replacement for the buggy linmux CLI.
---

# lmux — Linear CLI

Thin single-file Bun/TypeScript CLI wrapping Linear's GraphQL API directly. One command = one GraphQL call. Replaces `linmux`, which silently mutates the wrong workspace (it ignores `LINEAR_API_KEY` and always hits its config's active workspace).

## Invocation

`lmux <command>` — installed as a global binary from npm (`npm i -g @ezraen/lmux`, requires Node >= 23.6). During dev: `bun run ~/Projects/lmux/lmux.ts <command>`. Prefer `lmux` over `npx linmux` or `bunx linmux`.

## Config

`~/.lmux/config.json`:

```json
{
  "defaultWorkspace": "ezraen",
  "workspaces": {
    "ezraen":  { "apiKey": "lin_api_..." },
    "between": { "apiKey": "lin_api_..." }
  }
}
```

Keys are personal Linear API keys. Every command targets a workspace via `--workspace W`; the default comes from `defaultWorkspace`.

## Commands

- `lmux me` — auth probe (viewer + org). **Always run first to confirm the right workspace.**
- `lmux list [--team KEY] [--project NAME] [--workspace W] [--json]` — issues with state/assignee/priority
- `lmux get <id> [--workspace W] [--json]` — full issue: description, comments, sub-issues, labels, estimate
- `lmux update <id> --team KEY [--state NAME] [--assignee EMAIL] [--priority 0-4] [--workspace W]` — patch fields
- `lmux transition <id> <state> --team KEY [--workspace W]` — move to a workflow state
- `lmux comment <id> <body> [--workspace W]` — add a comment
- `lmux create --team KEY --title "..." [--project NAME --state NAME --assignee EMAIL --priority 0-4 --estimate N --labels a,b --parent ID --description "..." --workspace W]` — create an issue
- `lmux migrate --from W --to W --project NAME [--team KEY] [--dry-run]` — cross-workspace project migration

## Gotchas

- **Workspace routing**: every command resolves its workspace from `--workspace` or config `defaultWorkspace`. `lmux me` first — a wrong key = mutating the wrong org.
- **IDs resolved at runtime**: team, state, assignee, and label IDs are looked up by key/name/email on every call. Never guess or store IDs.
- **`update`/`transition` require `--team KEY`** to resolve state/assignee IDs.
- **Custom states supported**: states come from the live `workflowStates` list per team (e.g. the custom states in dhdigilabsdnbhd), not a hardcoded Backlog/Todo/In Progress/Done set.
- **`migrate`**: copies project + issues + comments + hierarchy + backdated `createdAt` + attachments/images; leaves the source untouched; run `--dry-run` first to see the plan. States/labels missing in the destination team are created; unmapped assignees are left unassigned and flagged.
- **Confirmation**: read-only commands (`me`, `list`, `get`, `--dry-run`) need no confirmation. Writes (`update`, `transition`, `comment`, `create`, `migrate`) do — confirm intent with the user first.
