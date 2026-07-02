/**
 * pi-codebase-memory-adapter — Enforces the "graph first" rule.
 *
 * Intercepts `grep`, `find`, `ls`, and `glob` tool calls — plus any `bash`
 * invocation that wraps those tools — and blocks them when they target
 * code files. Redirects the LLM to codebase-memory-mcp graph tools instead.
 *
 * Designed to work with https://github.com/VandeeFeng/codebase-memory-mcp
 * or any MCP server exposing: search_graph, search_code, trace_path,
 * get_code_snippet, get_architecture.
 *
 * Installed globally, it automatically gates code discovery in every
 * project that has the codebase-memory-mcp tools available.
 *
 * Allowed uses of blocked tools:
 * - Config files (.yaml, .json, .env, .toml, .properties)
 * - Docs & markdown (.md, README, CHANGELOG, docs/)
 * - Translations / localization files
 * - Images & assets (.png, .jpg, .svg, .ttf, etc.)
 * - Shell scripts & CI configs (.sh, .github/, Dockerfile, Makefile)
 * - Bare `ls` with no code-looking path (quick dir listing)
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// ── Blocked tool names ────────────────────────────────────────────────────
const BLOCKED_TOOLS = new Set(["grep", "find", "ls", "glob"]);

// ── Patterns that signal "non-code" use — allow the tool call ─────────────
const ALLOWED_FILE_EXTS =
  /\.(md|ya?ml|json|env|txt|xml|toml|properties|cfg|ini|lock|sh|bash|zsh|css|html|svg|png|jpe?g|gif|ico|ttf|woff2?|otf|pdf|zip|gz|tar|xlsx?|csv|tsv)$/;

const ALLOWED_PATH_PATTERNS = [
  /(^|\/)docs\//,
  /(^|\/)repoDocs\//,
  /(^|\/)\.claude\//,
  /(^|\/)\.github\//,
  /(^|\/)translations/,
  /(^|\/)l10n/,
  /(^|\/)assets\//,
  /(^|\/)images\//,
  /(^|\/)fonts\//,
  /(^|\/)test\//,
  /(^|\/)tests\//,
  /(^|\/)android\//,
  /(^|\/)ios\//,
  /(^|\/)web\//,
  /(^|\/)\.pi\//,
  /(^|\/)\.vscode\//,
  /README|CHANGELOG|LICENSE|Dockerfile|Makefile|AGENTS\.md|CLAUDE\.md/i,
];

// ── Code-directory signals — if grep/find/ls targets these, block ─────────
const CODE_DIR_SIGNALS = [
  /\blib\b/,
  /\bsrc\b/,
  /\bfeatures\b/,
  /\bdomain\b/,
  /\bpresentation\b/,
  /\bdata\b/,
  /\bcore\b/,
  /\brouter\b/,
  /\bmodels\b/,
  /\bservices\b/,
  /\bwidgets\b/,
  /\bcontrollers\b/,
  /\bproviders\b/,
  /\bnotifiers\b/,
  /\bscreens\b/,
  /\.dart\b/,
  /\.ts\b/,
  /\.tsx\b/,
  /\.js\b/,
  /\.jsx\b/,
  /\.py\b/,
  /\.go\b/,
  /\.rs\b/,
  /\.rb\b/,
  /\.java\b/,
  /\.kt\b/,
  /\.swift\b/,
  /\.c\b/,
  /\.cpp\b/,
  /\.h\b/,
  /\.cs\b/,
];

const GRAPH_TOOLS_HELP =
  "grep/find/ls/glob are GATED for code exploration. Use codebase-memory-mcp instead:\n" +
  "  search_graph  — find functions, classes, types by name\n" +
  "  search_code   — graph-augmented text search\n" +
  "  trace_path    — follow call chains\n" +
  "  get_code_snippet — read source for a symbol\n" +
  "  get_architecture — see project structure\n" +
  "These tools are ONLY allowed for configs (.yaml,.json,.env), docs (.md), translations, images, and CI files.";

// ── Helpers ───────────────────────────────────────────────────────────────

function anyMatch(patterns: RegExp[], s: string): boolean {
  return patterns.some((p) => p.test(s));
}

function isNonCodeTarget(input: Record<string, unknown>): boolean {
  const path = (input.path as string) || "";
  const glob = (input.glob as string) || "";
  const pattern = (input.pattern as string) || "";
  const target = path || glob || pattern || "";

  if (ALLOWED_FILE_EXTS.test(target)) return true;
  if (anyMatch(ALLOWED_PATH_PATTERNS, target)) return true;

  return false;
}

function isCodeTarget(input: Record<string, unknown>): boolean {
  const path = (input.path as string) || "";
  const glob = (input.glob as string) || "";
  const pattern = (input.pattern as string) || "";
  const target = path || glob || pattern || "";

  return anyMatch(CODE_DIR_SIGNALS, target);
}

function extractBashSubtool(command: string): string | null {
  const m = command.match(/\b(find|grep|ls|glob)\b/);
  return m ? m[1] : null;
}

function isBashCodeExploration(command: string): boolean {
  return anyMatch(CODE_DIR_SIGNALS, command);
}

// ── Extension ─────────────────────────────────────────────────────────────

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", async (event, _ctx) => {
    const tool = event.toolName;
    const input = event.input as Record<string, unknown>;

    // ── grep ──────────────────────────────────────────────────────────
    if (tool === "grep") {
      if (isNonCodeTarget(input)) return undefined;

      if (input.literal === true) {
        const pattern = (input.pattern as string) || "";
        if (!anyMatch(CODE_DIR_SIGNALS, pattern)) return undefined;
      }

      if (isCodeTarget(input)) {
        return { block: true, reason: GRAPH_TOOLS_HELP };
      }

      const hasPathHint = input.path || input.glob;
      if (!hasPathHint) {
        return { block: true, reason: GRAPH_TOOLS_HELP };
      }

      return undefined;
    }

    // ── find ──────────────────────────────────────────────────────────
    if (tool === "find") {
      if (isNonCodeTarget(input)) return undefined;
      return { block: true, reason: GRAPH_TOOLS_HELP };
    }

    // ── glob ──────────────────────────────────────────────────────────
    if (tool === "glob") {
      if (isNonCodeTarget(input)) return undefined;
      return { block: true, reason: GRAPH_TOOLS_HELP };
    }

    // ── ls ────────────────────────────────────────────────────────────
    if (tool === "ls") {
      if (isNonCodeTarget(input)) return undefined;

      const path = (input.path as string) || ".";
      const isRoot = path === "." || path === "./" || path === "/" + path;
      if (isRoot && !isCodeTarget(input)) return undefined;

      if (isCodeTarget(input)) {
        return { block: true, reason: GRAPH_TOOLS_HELP };
      }

      return undefined;
    }

    // ── bash (catch wrapped grep/find/ls/glob) ────────────────────────
    if (tool === "bash") {
      const command = (input.command as string) || "";

      const subtool = extractBashSubtool(command);
      if (!subtool || !BLOCKED_TOOLS.has(subtool)) return undefined;

      if (isBashCodeExploration(command)) {
        return {
          block: true,
          reason:
            `bash ${subtool} on code is GATED. Use codebase-memory-mcp instead.\n` +
            `  search_graph / search_code / trace_path / get_code_snippet`,
        };
      }

      return undefined;
    }

    return undefined;
  });
}
