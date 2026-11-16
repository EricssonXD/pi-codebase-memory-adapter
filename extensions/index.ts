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
  /\.(md|ya?ml|json|jsonl|log|env|txt|xml|toml|properties|cfg|ini|lock|sh|bash|zsh|css|html|svg|png|jpe?g|gif|ico|ttf|woff2?|otf|pdf|zip|gz|tar|xlsx?|csv|tsv)$/;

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

/** Words of each simple command in `command`: split on | ; & ( ) ` and newlines outside quotes. */
export function bashSegments(command: string): string[][] {
  const segments: string[][] = [];
  let words: string[] = [];
  let word = "";
  let inWord = false;
  let quote: string | null = null;
  const endWord = () => {
    if (inWord) words.push(word);
    word = "";
    inWord = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length) segments.push(words);
    words = [];
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && i + 1 < command.length) word += command[++i];
      else word += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      inWord = true;
    } else if (ch === "\\" && i + 1 < command.length) {
      word += command[++i];
      inWord = true;
    } else if (";|&\n()`".includes(ch)) {
      endSegment();
    } else if (/\s/.test(ch)) {
      endWord();
    } else {
      word += ch;
      inWord = true;
    }
  }
  endSegment();
  return segments;
}

const PREFIX_WORDS = new Set(["sudo", "xargs", "env", "time", "nice", "command", "exec"]);

/**
 * The grep/find/ls/glob a bash command runs on code, or null. Only a simple command whose
 * own program is one of those, with its own path arguments pointing at code, counts: a grep
 * filtering piped output, `ls device_logs`, or `.find(` inside a Python heredoc does not.
 */
export function gatedBashTool(command: string): string | null {
  for (const words of bashSegments(command)) {
    let i = 0;
    let prefixed = false;
    while (i < words.length) {
      const w = words[i];
      if (/^[A-Za-z_]\w*=/.test(w) || PREFIX_WORDS.has(w)) {
        prefixed ||= PREFIX_WORDS.has(w);
        i++;
      } else if (prefixed && w.startsWith("-")) i++;
      else break;
    }
    let tool = (words[i] ?? "").replace(/^.*\//, "");
    if (tool === "git" && words[i + 1] === "grep") {
      tool = "grep";
      i++;
    }
    if (!BLOCKED_TOOLS.has(tool)) continue;
    const args = words.slice(i + 1);
    let targets = args.filter((w) => !w.startsWith("-"));
    // grep's first operand is the pattern, unless -e/-f gave it.
    if (tool === "grep" && !args.some((w) => /^-[a-zA-Z]*[ef]$|^--(regexp|file)=/.test(w))) {
      targets = targets.slice(1);
    }
    targets.push(...args.filter((w) => w.startsWith("--include=")).map((w) => w.slice(10)));
    if (targets.some((t) => !ALLOWED_FILE_EXTS.test(t) && anyMatch(CODE_DIR_SIGNALS, t))) {
      return tool;
    }
  }
  return null;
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

      const subtool = gatedBashTool(command);
      if (subtool) {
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
