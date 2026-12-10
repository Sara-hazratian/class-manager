import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const jsRoot = path.join(root, "js");
const failures = [];

function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(fullPath);
    else if (entry.isFile() && entry.name.endsWith(".js")) {
      const result = spawnSync(process.execPath, ["--check", fullPath], {
        encoding: "utf8",
      });
      if (result.status !== 0) {
        failures.push(`${fullPath}\n${result.stderr || result.stdout}`);
      }

      const source = fs.readFileSync(fullPath, "utf8");
      const specifierPattern = /(?:from\s+|import\s*\()?[\"']([^\"']+\.js)[\"']/g;
      for (const match of source.matchAll(specifierPattern)) {
        const specifier = match[1];
        if (!specifier.startsWith(".") && !specifier.startsWith("/")) continue;
        if (!specifier.startsWith(".")) continue;
        const resolved = path.resolve(path.dirname(fullPath), specifier);
        if (!fs.existsSync(resolved)) {
          failures.push(`${fullPath}: missing import ${specifier}`);
        }
      }
    }
  }
}

if (fs.existsSync(jsRoot)) walk(jsRoot);

if (failures.length) {
  console.error(failures.join("\n\n"));
  process.exit(1);
}

console.log("JavaScript syntax and relative module imports are valid.");
