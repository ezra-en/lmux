---
name: lmux
description: Use when working with Linear issues, projects, states, assignees, labels, comments, or migrating work between Linear workspaces — list/get/update/create/transition/migrate issues. lmux is the fast, correct replacement for the buggy linmux CLI.
---

# lmux — Linear CLI

Thin single-file Bun/TypeScript CLI wrapping Linear's GraphQL API directly. One command = one GraphQL call. Replaces `linmux`, which silently mutates the wrong workspace (it ignores `LINEAR_API_KEY` and always hits its config's active workspace).

## Invocation

`lmux <command>` — installed as a global binary from npm (`npm i -g @ezraen/lmux`, requires Node >= 23.6). During dev: `bun run ~/projects/ezraen/lmux/lmux.ts <command>`. Prefer `lmux` over `npx linmux` or `bunx linmux`.

## Config

Global `~/.lmux/config.json` (strict DH example — two DH workspaces isolated to `~/projects/DH/...`):

```json
{
  "defaultWorkspace": "ezraen",
  "workspaces": {
    "ezraen":  { "apiKey": "lin_api_..." },
    "between": { "apiKey": "lin_api_..." }
  },
  "scopes": {
    "DH": {
      "defaultWorkspace": "dhdigilabsdnbhd",
      "strict": true,
      "workspaces": {
        "dhdigilabsdnbhd": { "apiKey": "lin_api_..." },
        "su11":            { "apiKey": "lin_api_..." }
      }
    }
  }
}
```

Per-scope file alternative `~/projects/DH/.lmux/config.json` (wins over `scopes[DH]`):

```json
{
  "defaultWorkspace": "dhdigilabsdnbhd",
  "strict": true,
  "workspaces": {
    "dhdigilabsdnbhd": { "apiKey": "lin_api_..." },
    "su11": { "apiKey": "lin_api_..." }
  }
}
```

Keys are personal Linear API keys.

### Scoped configs (DH isolation)

`lmux` is cwd-aware — every command resolves its workspace without `--workspace` in the common case. Precedence:

1. `--workspace W` flag (always wins — even in strict scopes it falls back to all known workspaces, so you can override if needed; `migrate --from/--to` always can reference any workspace)
2. Nearest ancestor `.lmux/config.json` walking from `cwd` to `/` (e.g. `~/projects/DH/.lmux/config.json` overrides when under `~/projects/DH/...` — works anywhere, `strict: true` makes it isolated)
3. `scopes[scopeName]` in global config where `scopeName` is first dir under `~/projects/` (`DH`/`ezraen`/`lndfll`). So `~/projects/DH/...` auto-picks `dhdigilabsdnbhd`.
4. Global `defaultWorkspace`

**Strict vs soft:** Without `strict`, `workspaces` are merged (`global ∪ scopes[scope] ∪ ancestor file`) — shared scopes like `ezraen`/`between` just change the default but keep all workspaces visible. With `"strict": true` (recommended for `DH`), the scope **replaces** global: inside `DH` only `dhdigilabsdnbhd` + `su11` are visible; outside `DH` they are hidden. Explicit `--workspace` still resolves.

Verify: `lmux scope` or `lmux scope --json` (no API call) shows `cwd`, `scope` (+ `(strict)`), `globalPath`, `scopedPath`, `resolvedWorkspace`, and `workspaces` vs `all`.

Every command targets a workspace via resolved default; `--workspace` only needed for overrides or cross-scope work.

## Commands

- `lmux me` — auth probe (viewer + org). **Always run first to confirm the right workspace.** In a scoped dir, it already hits the scoped workspace.
- `lmux scope [--json]` — show resolved scope/workspace/config (no API call). Use to verify DH vs personal context before listing.
- `lmux list [--team KEY] [--project NAME] [--workspace W] [--json]` — issues with state/assignee/priority
- `lmux get <id> [--workspace W] [--json]` — full issue: description, comments, sub-issues, labels, estimate
- `lmux update <id> --team KEY [--state NAME] [--assignee EMAIL] [--priority 0-4] [--workspace W]` — patch fields; when `--state` is used, reports `[old] -> [new]`
- `lmux transition <id> <state> --team KEY [--workspace W]` — move to a workflow state; output includes `"transition": "[old] -> [new]"`
- `lmux comment <id> <body> [--workspace W]` — add a comment
- `lmux create --team KEY --title "..." [--project NAME --state NAME --assignee EMAIL --priority 0-4 --estimate N --labels a,b --parent ID --description "..." --workspace W]` — create an issue
- `lmux migrate --from W --to W --project NAME --team KEY [--dry-run]` — cross-workspace project migration

## Gotchas

- **Scoped routing**: in `~/projects/DH/...` lmux auto-uses `dhdigilabsdnbhd` **strict** — only `dhdigilabsdnbhd` + `su11` visible there, personal workspaces (`ezraen`/`between`) are hidden to avoid token waste. `lmux scope` first, then `lmux me` — proves isolation. Outside `DH`, DH workspaces are hidden. Explicit `--workspace` still works via fallback if you must cross scopes.
- **Workspace routing**: every command resolves its workspace from `--workspace` (with fallback to all) > ancestor `.lmux/config.json` > `scopes[scope]` > global `defaultWorkspace`. `lmux me` first — a wrong key = mutating the wrong org.
- **IDs resolved at runtime**: team, state, assignee, and label IDs are looked up by key/name/email on every call. Never guess or store IDs.
- **`update`/`transition` require `--team KEY`** to resolve state/assignee IDs.
- **Custom states supported**: states come from the live `workflowStates` list per team (e.g. the custom states in dhdigilabsdnbhd), not a hardcoded Backlog/Todo/In Progress/Done set.
- **`migrate`**: copies project + issues + comments + hierarchy + backdated `createdAt` + attachments/images; leaves the source untouched; run `--dry-run` first to see the plan. States/labels missing in the destination team are created; unmapped assignees are left unassigned and flagged.
- **Confirmation**: read-only commands (`me`, `list`, `get`, `--dry-run`, `scope`) need no confirmation. Writes (`update`, `transition`, `comment`, `create`, `migrate`) do — confirm intent with the user first.

## Board etiquette (state writes)

Boards are shared with humans who move issues while you work. These rules come
from a real session where an issue was moved to Done mid-task and another write
was overridden seconds after it succeeded:

- **Re-read immediately before every write.** Any earlier `list`/`get` result is stale the moment a teammate touches the board. `transition` and `update --state` fetch the live state themselves for this reason.
- **Quote `[old] -> [new]` in your summary.** The CLI reports it; pass it on so the next agent or human sees exactly what moved and can spot overrides.
- **Verify after writing.** `success:true` is not the final state. Re-list before reporting completion — concurrent edits can override your write seconds later.
- **Treat Done as deliberate.** If an issue already moved (especially into Done), assume a human did it on purpose. Never regress it to satisfy an earlier instruction without asking first.
- **On conflict, stop and surface.** Report what you saw, what you wrote, and what changed under you. Never re-apply writes to "fix" a board that disagrees with you — that is how agents fight humans in public.

## Launcher fallback

If `lmux` dies with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`, the npm shim regenerated with node as its interpreter. Run via bun instead:

```bash
bun run "$(npm root -g 2>/dev/null)/@ezraen/lmux/lmux.ts" <command>   # or resolve the package path directly
```
