import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";
import { main, type Deps } from "../src/cli.ts";
import { fetchLabels } from "../src/labels.ts";
import { adb, SCRIPT } from "../src/phone.ts";
import { answer } from "./phone.ts";

const phone = answer({ apps: { "com.quiet": {}, "com.used": { last: "2026-12-26 11:00:00", launches: 2 } } });
async function run(argv: string[], deps: Partial<Deps> = {}) {
  let out = "", err = "", asked = 0;
  const code = await main(argv, { read: async () => phone, labels: async () => (asked++, { "com.quiet": { removal: "Recommended" } }), out: (s) => void (out += s), err: (s) => void (err += s), ...deps });
  return { code, out, err, asked };
}

test("exit codes", async () => {
  assert.equal((await run(["com.quiet"])).code, 0);
  assert.equal((await run(["com.quiet", "com.used"])).code, 1);
  assert.equal((await run(["com.quiet", "com.typo"])).code, 2);
  assert.equal((await run([])).code, 2);
  assert.equal((await run(["--what"])).code, 2);
  assert.equal((await run(["--help"])).code, 0);
});

test("packages named together are judged together, and once", async () => {
  const two = answer({ apps: { "a.pdf": {}, "b.pdf": {} }, jobs: { "application/pdf": { can: ["a.pdf", "b.pdf"] } } });
  const r = await run(["--no-list", "a.pdf", "b.pdf", "a.pdf"], { read: async () => two });
  assert.equal(r.out.match(/STOP {3}Nothing else on this phone can do this: PDF files/g)?.length, 2);
});

test("the report", async () => {
  assert.equal((await run(["com.quiet"])).out, `com.quiet: nothing found that speaks against it
  NOTE   Never opened, as far as the phone remembers
  NOTE   The community list says: Recommended
  UNDO   adb shell cmd package install-existing --user 0 com.quiet
`);
  assert.match((await run(["com.used"])).out, /^com\.used: think first\n/);
  assert.equal((await run(["com.typo"])).out, "com.typo: not installed on this phone\n");
  assert.equal(JSON.parse((await run(["--json", "com.used"])).out)[0].id, "com.used");
});

test("--suggest: every installed app the list recommends removing", async () => {
  const many = answer({ apps: { "com.used": { last: "2026-12-26 11:00:00" }, "com.quiet": {}, "com.advanced": {}, "com.unknown": {}, "com.gone": { installed: false } } });
  const labels = async () => ({ "com.used": { removal: "Recommended" }, "com.quiet": { removal: "Recommended" }, "com.gone": { removal: "Recommended" }, "com.advanced": { removal: "Advanced" } });
  const r = await run(["--suggest"], { read: async () => many, labels });
  assert.equal(r.code, 0);
  assert.equal(r.out, `The community list recommends removing 2 of the apps on this phone.

Nothing found that speaks against 1, looked at one by one:
  com.quiet

Something speaks against 1:
  com.used: Last opened 1 day ago, once in all that the phone remembers

Before you remove several, run the tool once with all of their names.
`);
  assert.deepEqual(JSON.parse((await run(["--suggest", "--json"], { read: async () => many, labels })).out).map((x: { id: string }) => x.id), ["com.quiet", "com.used"]);
  const down = await run(["--suggest"], { labels: async () => { throw new Error("down"); } });
  assert.deepEqual([down.code, down.out, down.err], [2, "", "The community list could not be read: down\n"]);
  for (const bad of [["--suggest", "com.quiet"], ["--suggest", "--no-list"]]) {
    const r = await run(bad);
    assert.equal(r.code, 2);
    assert.match(r.err, /^--suggest takes no package names and needs the community list/);
  }
});

test("without the list it still answers, but not that all is well", async () => {
  const labels = async () => { throw new Error("HTTP 503"); };
  const down = await run(["com.quiet"], { labels });
  assert.equal(down.code, 2);
  assert.match(down.out, /^com\.quiet: think first\n[^]*THINK {2}The community list could not be read: HTTP 503/);
  assert.match((await run(["--json", "com.quiet"], { labels })).out, /could not be read/);
  assert.equal((await run(["--no-list", "com.quiet"])).asked, 0);
});

test("a question without an answer is not a clean report", async () => {
  const parts = phone.split(/^(?=@@)/m);
  assert.ok(parts.length > 50);
  for (const part of parts.slice(0, -1)) {
    const name = part.slice(0, part.indexOf("\r\n"));
    // A setting can be anything, so there only silence is no answer.
    for (const instead of /_|usage/.test(name) ? [""] : ["", "Error: can't find service\r\n"]) {
      const r = await run(["com.quiet"], { read: async () => phone.replace(part, () => `${name}\r\n${instead}`) });
      assert.equal(r.code, 2, name);
      assert.match(r.err, /did not answer the question/, name);
    }
  }
});

test("a phone that cannot be read is not a clean report", async () => {
  const slow = phone.replace("@@roles", "*** SERVICE 'usagestats' DUMP TIMEOUT (60000ms) EXPIRED ***\r\n@@roles");
  const digits = phone.replaceAll('lastTimeUsed="2026', 'lastTimeUsed="٢٠٢٦');
  for (const text of [slow, digits, phone.replace(/codePath=\S+/, ""), "", "@@now\nx\n@@end\n", phone.slice(0, phone.length / 2), phone.slice(0, phone.indexOf("@@admins")), phone.replaceAll("lastTimeUsed", "x"), phone.replaceAll("/.Main", "")]) {
    const r = await run(["com.quiet"], { read: async () => text });
    assert.equal(r.code, 2);
    assert.equal(r.out, "");
    assert.match(r.err, /^Could not read the phone: /);
  }
  await assert.rejects(adb("no-such-adb-here"), /was not found/);
});

test("the list: an error page or a new format is not an empty list", async () => {
  const reply = (body: string, status = 200) => fetchLabels(async () => new Response(body, { status }));
  await assert.rejects(reply("gone", 404), /HTTP 404/);
  await assert.rejects(reply("[]"), /new format/);
  await assert.rejects(reply("{}"), /new format/);
  await assert.rejects(reply('{"a":{"removal":"Unsafe"},"b":{"level":1}}'), /new format/);
  await assert.rejects(reply('{"a":{"removal":"Unsafe","neededBy":"b"}}'), /new format/);
  assert.deepEqual(await reply('{"a":{"removal":"Unsafe"}}'), { a: { removal: "Unsafe" } });
});

test("started from the command line", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ["src/cli.ts", "--help"]);
  assert.match(stdout, /^Usage: /);
});

test("the script only reads", () => {
  const commands = SCRIPT.split("; ").map((c) => c.split(" ").slice(0, 3).join(" "));
  const reads = /^(echo |date |dumpsys -t 60$|cmd package (query|resolve)-activit(ies|y)$|settings get --user$)/;
  assert.deepEqual(commands.filter((c) => !reads.test(c)), []);
  const dumps = SCRIPT.split("; ").filter((c) => c.startsWith("dumpsys")).map((c) => c.slice("dumpsys -t 60 ".length));
  assert.deepEqual(dumps, ["package packages", "usagestats", "role", "device_policy", "wallpaper"]);
});
