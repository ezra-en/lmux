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

## Commands

- `lmux me` — auth probe (viewer + org)
- `lmux list [--team KEY] [--project NAME] [--workspace W] [--json]`
- `lmux get <id> [--workspace W] [--json]`
- `lmux update <id> --team KEY [--state NAME] [--assignee EMAIL] [--priority 0-4] [--workspace W]`
- `lmux transition <id> <state> --team KEY [--workspace W]`
- `lmux comment <id> <body> [--workspace W]`
- `lmux create --team KEY --title "..." [--project NAME --state NAME --assignee EMAIL --priority 0-4 --estimate N --labels a,b --parent ID --description "..." --workspace W]`
- `lmux migrate --from W --to W --project NAME [--team KEY] [--dry-run]`

## License

MIT
