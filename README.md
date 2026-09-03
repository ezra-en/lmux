# lmux

A thin Linear CLI. Wraps Linear's GraphQL API directly — one command, one GraphQL call. Multi-workspace, fast, and fixes what `linmux` gets wrong.

## Install

```sh
npm install -g @ezraen/lmux
```

Requires [Node.js](https://nodejs.org) >= 23.6 (for TypeScript type-stripping). Or install the skill:

```sh
npx skills add ezra-en/lmux
```

## Config

Global `~/.lmux/config.json`:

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

Or per-scope file `~/projects/DH/.lmux/config.json` (takes precedence over `scopes[DH]`):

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

Porting your current 4-workspace global — move the two DH workspaces out of global and into `scopes.DH` (or the file above). Then `ezraen`/`between` stay personal-only, DH workspaces are **only** visible under `~/projects/DH/...`.

### Scoped configs

`lmux` resolves its workspace from the current directory (cwd) — no `--workspace` needed in the common case.

Precedence (highest wins):

1. `--workspace W` flag (always wins, for overrides — even in strict scopes it falls back to all known workspaces)
2. Nearest ancestor `.lmux/config.json` — walk from `cwd` up to `/`. Example: `~/projects/DH/.lmux/config.json` overrides the global default when you are anywhere under `~/projects/DH/...`. Works “anywhere”, not just `~/projects`.
3. `scopes[scopeName]` in the global config — `scopeName` is the first directory under `~/projects/` (e.g. `DH`, `ezraen`, `lndfll`). Example above: being in `~/projects/DH/nh4-svg-interactive` automatically picks `dhdigilabsdnbhd`.
4. Global `defaultWorkspace`

**Strict vs soft:** Without `strict`, `workspaces` are merged (`global ∪ scopes[scope] ∪ .lmux/config.json`) — shared scopes like `ezraen`/`lndfll` just change the default but keep all workspaces visible. With `"strict": true` (recommended for `DH`), the scope **replaces** global: inside `DH` only `dhdigilabsdnbhd` + `su11` are visible; outside `DH` they are hidden. Explicit `--workspace` still resolves via fallback to all workspaces, and `migrate --from/--to` always can reference any workspace.

Verify with:

```sh
lmux scope          # human-readable: cwd, scope, globalPath, scopedPath, resolved, strict
lmux scope --json   # JSON for agents
```

## Commands

- `lmux me` — auth probe (viewer + org)
- `lmux scope [--json]` — show resolved scope/workspace/config (no API call)
- `lmux list [--team KEY] [--project NAME] [--workspace W] [--json]`
- `lmux get <id> [--workspace W] [--json]`
- `lmux update <id> --team KEY [--state NAME] [--assignee EMAIL] [--priority 0-4] [--workspace W]`
- `lmux transition <id> <state> --team KEY [--workspace W]`
- `lmux comment <id> <body> [--workspace W]`
- `lmux create --team KEY --title "..." [--project NAME --state NAME --assignee EMAIL --priority 0-4 --estimate N --labels a,b --parent ID --description "..." --workspace W]`
- `lmux migrate --from W --to W --project NAME [--team KEY] [--dry-run]`

## License

MIT
