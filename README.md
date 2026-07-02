# pi-codebase-memory-adapter

Enforces the **"graph first"** code discovery rule in pi. Blocks `grep`, `find`, `ls`, and `glob` when the LLM tries to use them for code exploration, redirecting to [codebase-memory-mcp](https://github.com/VandeeFeng/codebase-memory-mcp) graph tools instead.

## Why?

When a project is indexed with codebase-memory-mcp, the knowledge graph gives the LLM far better code discovery (find functions by name, trace call chains, see architecture) than raw grep/find/ls. This extension ensures the LLM uses those tools instead of falling back to text search.

## Install

```bash
pi install git:github.com/EricssonXD/pi-codebase-memory-adapter@main
```

## What it blocks

| Tool | When blocked |
|------|-------------|
| `grep` | Searching code files or code directories |
| `find` | Searching code file patterns |
| `ls` | Listing code directories |
| `glob` | Globbing code file patterns |
| `bash grep` | Grep wrapped in a bash command |
| `bash find` | Find wrapped in a bash command |
| `bash ls` | Ls wrapped in a bash command |

## What it allows

- Config files: `.yaml`, `.json`, `.env`, `.toml`, `.properties`
- Docs & markdown: `.md`, `README`, `CHANGELOG`, `docs/`
- Translations & localization files
- Images & assets: `.png`, `.jpg`, `.svg`, `.ttf`, etc.
- CI & shell scripts: `.sh`, `.github/`, `Dockerfile`, `Makefile`
- Bare `ls` on the project root (orientation)
- Tests & platform directories: `test/`, `android/`, `ios/`

## Requirements

- [codebase-memory-mcp](https://github.com/VandeeFeng/codebase-memory-mcp) MCP server connected to pi
- The project must be indexed (the gate is unconditional — it gates **all** code discovery regardless of whether the MCP server is available)

## License

MIT
