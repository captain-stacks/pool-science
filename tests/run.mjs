#!/usr/bin/env node
// Runs tests/selftest.js against index.html in headless Chromium.
//
//   node tests/run.mjs            exit code 0 = all passed, 1 = failures/crash
//   CHROME=/path/to/chrome node tests/run.mjs
//
// It writes a temporary copy of index.html (in the OS temp dir) with a <base>
// pointing back at the repo and the test script added, opens it with a fresh
// browser profile (so saved pools don't affect results), and reads the JSON
// result the tests write into <pre id="selftest-result">. No dependencies.

import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "pool-selftest-"));

function findChrome() {
  const candidates = [process.env.CHROME, "chromium", "chromium-browser", "google-chrome", "google-chrome-stable"].filter(Boolean);
  for (const c of candidates) {
    if (spawnSync(c, ["--version"], { stdio: "ignore" }).status === 0) return c;
  }
  return null;
}

try {
  const chrome = findChrome();
  if (!chrome) {
    console.error("No Chromium/Chrome found. Set CHROME=/path/to/browser.");
    process.exit(2);
  }

  const page = readFileSync(join(repo, "index.html"), "utf8")
    .replace("<head>", `<head>\n<base href="${pathToFileURL(repo + "/").href}">`)
    .replace("</body>", `<script src="tests/selftest.js"></script>\n</body>`);
  const pagePath = join(work, "index.selftest.html");
  writeFileSync(pagePath, page);

  const run = spawnSync(chrome, [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--no-first-run",
    `--user-data-dir=${join(work, "profile")}`,
    "--allow-file-access-from-files",
    "--virtual-time-budget=20000",
    "--enable-logging=stderr", "--v=0",
    "--dump-dom", pathToFileURL(pagePath).href,
  ], { encoding: "utf8", timeout: 120000, maxBuffer: 64 * 1024 * 1024 });

  const m = /<pre id="selftest-result"[^>]*>([^<]*)<\/pre>/.exec(run.stdout || "");
  if (!m) {
    console.error("Tests did not report a result (page error or timeout).");
    const consoleLines = (run.stderr || "").split("\n").filter((l) => l.includes("CONSOLE"));
    if (consoleLines.length) console.error(consoleLines.join("\n"));
    process.exit(1);
  }
  const decode = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const { count, failed, failures } = JSON.parse(decode(m[1]));
  for (const f of failures) console.log(`  FAIL  ${f}`);
  console.log(`${count - failed}/${count} passed`);
  process.exitCode = failed ? 1 : 0;
} finally {
  rmSync(work, { recursive: true, force: true });
}
