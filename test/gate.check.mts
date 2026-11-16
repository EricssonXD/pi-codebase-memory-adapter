// Run: node --experimental-strip-types --no-warnings test/gate.check.mts
import assert from "node:assert/strict";
import register, { gatedBashTool } from "../extensions/index.ts";

const blocked: [string, string][] = [
  ["grep -rn northOffset ios/Runner/NavBridge.swift", "grep"],
  ["cd /repo && grep -rn foo lib/", "grep"],
  ["find . -name '*.swift'", "find"],
  ["ls lib/features", "ls"],
  ["grep -rn foo --include=*.dart .", "grep"],
  ["git grep -n route_line tools/barrier_map.py", "grep"],
  ["echo hi; grep -E 'a|b' tools/x.py | head", "grep"],
  ["xargs -0 grep foo lib/a.dart", "grep"],
];
const allowed = [
  "cd ~/.pi/agent/skills/analyze-sessions/scripts; python3 prompts.py > /tmp/p.md; grep -c '' /tmp/p.md",
  "ls device_logs | tail -3",
  "cat lib/main.dart | grep foo",
  "git log --oneline | grep -i fix",
  "python3 - <<'EOF'\ni = t.find('models.md')\nEOF",
  "python3 -c \"import re; print(re.findall('x', open('tools/a.py').read()))\"",
  "grep -n pull-logs deploy_ios.sh",
  "grep -c event device_logs/walks/nav-1.jsonl",
  "ls -la",
  "flutter analyze lib",
];
for (const [cmd, tool] of blocked) assert.equal(gatedBashTool(cmd), tool, cmd);
for (const cmd of allowed) assert.equal(gatedBashTool(cmd), null, cmd);

// The registered hook still blocks/allows through the pi event.
let handler: any;
register({ on: (_: string, h: any) => (handler = h) } as any);
assert.equal((await handler({ toolName: "bash", input: { command: "grep -rn x lib/" } }))?.block, true);
assert.equal(await handler({ toolName: "bash", input: { command: "ls device_logs" } }), undefined);
console.log("gate check OK");
