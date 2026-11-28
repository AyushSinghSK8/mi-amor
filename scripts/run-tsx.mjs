import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

function findCachedTsxCli() {
  const directCandidates = [
    path.join(projectRoot, "node_modules", "tsx", "dist", "cli.mjs"),
    path.resolve(projectRoot, "..", "node_modules", "tsx", "dist", "cli.mjs"),
  ];

  for (const candidate of directCandidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  const npxCacheRoots = [
    process.env.npm_config_cache ? path.join(process.env.npm_config_cache, "_npx") : null,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "npm-cache", "_npx") : null,
    process.env.APPDATA ? path.join(process.env.APPDATA, "npm-cache", "_npx") : null,
    path.join(os.homedir(), ".npm", "_npx"),
  ].filter(Boolean);

  for (const cacheRoot of npxCacheRoots) {
    if (!fs.existsSync(cacheRoot)) continue;
    let entries;
    try {
      entries = fs.readdirSync(cacheRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const cachedCli = path.join(cacheRoot, entry.name, "node_modules", "tsx", "dist", "cli.mjs");
      if (fs.existsSync(cachedCli)) {
        return cachedCli;
      }
    }
  }

  return null;
}

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage: node scripts/run-tsx.mjs <test-file.ts> [more-test-files.ts...]");
  process.exit(1);
}

const tsxCli = findCachedTsxCli();

for (const file of files) {
  const start = performance.now();
  console.log(`\n>>> RUNNING ${file}`);
  const result = tsxCli
    ? spawnSync(process.execPath, [tsxCli, file], {
        cwd: projectRoot,
        stdio: "inherit",
      })
    : spawnSync(
        process.platform === "win32" ? "npx.cmd" : "npx",
        ["--yes", "--prefer-offline", "tsx", file],
        {
          cwd: projectRoot,
          stdio: "inherit",
          shell: process.platform === "win32",
        },
      );

  const elapsedSec = ((performance.now() - start) / 1000).toFixed(2);
  if (result.error) {
    console.error(`Failed to launch ${file} after ${elapsedSec}s:`, result.error.message);
    process.exit(1);
  }
  if ((result.status ?? 1) !== 0) {
    console.error(`FAILED: ${file} (exit=${result.status ?? 1}, duration=${elapsedSec}s)`);
    process.exit(result.status ?? 1);
  }
  console.log(`PASSED: ${file} (${elapsedSec}s)`);
}
