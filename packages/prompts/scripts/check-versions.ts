/**
 * Fails when a prompt's content changed without a version bump.
 * `--update` rewrites prompt-lock.json after a deliberate bump.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promptHash, prompts } from "../src/index.ts";

type Lock = Record<string, { version: number; hash: string }>;

const lockPath = fileURLToPath(new URL("../prompt-lock.json", import.meta.url));
const lock: Lock = JSON.parse(readFileSync(lockPath, "utf8"));
const update = process.argv.includes("--update");

const errors: string[] = [];
const next: Lock = {};

for (const def of Object.values(prompts)) {
  const hash = promptHash(def);
  next[def.name] = { version: def.version, hash };
  const locked = lock[def.name];
  if (!locked) continue;
  if (locked.hash !== hash && locked.version === def.version) {
    errors.push(`${def.name}: content changed but version is still v${def.version}`);
  }
  if (def.version < locked.version) {
    errors.push(`${def.name}: version went backwards (v${locked.version} -> v${def.version})`);
  }
}

if (update) {
  writeFileSync(lockPath, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`Updated ${lockPath}`);
} else if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
} else {
  const missing = Object.keys(next).filter((n) => !lock[n]);
  if (missing.length > 0) {
    console.error(`Prompts not in prompt-lock.json: ${missing.join(", ")}. Run with --update.`);
    process.exit(1);
  }
  console.log(`Prompt versions OK (${Object.keys(next).length} prompts).`);
}
