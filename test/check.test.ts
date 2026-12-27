import assert from "node:assert/strict";
import { test } from "node:test";
import { check, type Labels } from "../src/check.ts";
import { parsePhone } from "../src/phone.ts";
import { answer, type Fake } from "./phone.ts";

const VIDEO = "com.miui.videoplayer";
const report = (f: Fake, id: string, labels?: Labels, removing?: string[]) => check(id, parsePhone(answer(f)), labels, removing);
const lines = (f: Fake, id: string, labels?: Labels, removing?: string[]) => report(f, id, labels, removing).findings.map((x) => `${x.level} ${x.text}`);

test("an app the list recommends removing, but that was opened yesterday", () => {
  const f: Fake = { apps: { [VIDEO]: { last: "2026-12-26 11:00:00", launches: 83 }, "com.miui.gallery": {} }, jobs: { "video/mp4": { can: ["com.miui.gallery", VIDEO] } } };
  assert.deepEqual(lines(f, VIDEO, { [VIDEO]: { removal: "Recommended" } }), [
    "THINK Last opened 1 day ago, 83 times in all that the phone remembers",
    "NOTE Also offers: videos. Other apps can do these too",
    "NOTE The community list says: Recommended",
  ]);
});

test("the only app for a job is a stop, unless another one can do it", () => {
  const only: Fake = { apps: { "a.pdf": {}, "b.pdf": {} }, jobs: { "application/pdf": { can: ["a.pdf"] } } };
  assert.ok(lines(only, "a.pdf").includes("STOP Nothing else on this phone can do this: PDF files"));
  const two: Fake = { ...only, jobs: { "application/pdf": { can: ["a.pdf", "b.pdf"] } } };
  assert.ok(!lines(two, "a.pdf").some((l) => l.startsWith("STOP")));
  // Removed together, they cannot stand in for each other.
  assert.ok(lines(two, "a.pdf", undefined, ["a.pdf", "b.pdf"]).includes("STOP Nothing else on this phone can do this: PDF files"));
});

test("an app that is not offered, or only stands in, is not a replacement", () => {
  const f: Fake = { apps: { "a.pdf": {}, "b.pdf": {}, "com.home": {}, "com.android.settings": {} }, jobs: { "application/pdf": { can: ["a.pdf"], hidden: ["b.pdf"] }, "category.HOME": { can: ["com.home"], standIn: ["com.android.settings"] } } };
  assert.ok(lines(f, "a.pdf").includes("STOP Nothing else on this phone can do this: PDF files"));
  assert.ok(lines(f, "com.home").includes("STOP Nothing else on this phone can do this: the home screen"));
  assert.ok(!lines(f, "com.android.settings").some((l) => l.includes("home screen")));
});

test("a role counts even when no job shows it", () => {
  const f: Fake = { apps: { "com.bank": {}, "com.assist": {}, "com.dial": {} }, roles: { "android.app.role.CALL_SCREENING": "com.bank", "android.app.role.ASSISTANT": "com.assist", "android.app.role.DIALER": "com.dial" }, jobs: { "tel:": { can: ["com.dial", "com.assist"] } } };
  assert.equal(lines(f, "com.bank")[0], "THINK It holds the role CALL_SCREENING");
  assert.equal(lines(f, "com.assist")[0], "THINK It holds the role ASSISTANT");
  assert.ok(!lines(f, "com.dial").some((l) => l.includes("holds the role")), "said once, as the job");
});

test("the default app says what is left, by role and by saved choice", () => {
  const f: Fake = {
    apps: { "com.sms": {}, "com.other": {}, "com.pdf": {} },
    roles: { "android.app.role.SMS": "com.sms" },
    jobs: { "smsto:": { can: ["com.sms", "com.other"], now: "com.android.intentresolver" }, "application/pdf": { can: ["com.other", "com.pdf"], now: "com.pdf" } },
  };
  assert.ok(lines(f, "com.sms").includes("THINK This is your default for text messages. Left after it: com.other"));
  assert.ok(!lines(f, "com.sms").some((l) => l.includes("Also offers")));
  assert.ok(lines(f, "com.pdf").includes("THINK This is your default for PDF files. Left after it: com.other"));
  assert.ok(lines(f, "com.other").includes("NOTE Also offers: text messages, PDF files. Other apps can do these too"));
});

test("code other apps load from it", () => {
  const f: Fake = { apps: { "com.lib": { path: "/system_ext/app/lib" }, "com.user": { libs: ["/system/framework/x.jar", "/system_ext/app/lib/lib.apk"] }, "com.near": { path: "/system_ext/app/li" } } };
  assert.ok(lines(f, "com.lib").includes("STOP Other apps load code from it: com.user"));
  assert.ok(!lines(f, "com.near").some((l) => l.startsWith("STOP")));
  assert.ok(!lines(f, "com.lib", undefined, ["com.lib", "com.user"]).some((l) => l.startsWith("STOP")));
});

test("what it is switched on as", () => {
  const f: Fake = {
    apps: { "com.kb": {}, "com.acc": {}, "com.second": {}, "com.adm": {}, "com.wall": {}, "com.sys": { sharedUser: "android.uid.system" } },
    settings: { default_input_method: "com.kb/.Ime", enabled_accessibility_services: "com.acc/.S:com.second/com.second.S" },
    roles: { "android.app.role.SYSTEM_SUPERVISION": "com.sys" }, admin: "com.adm",
  };
  assert.equal(lines(f, "com.kb")[0], "STOP It is your keyboard. Switch to another one first");
  assert.equal(lines(f, "com.second")[0], "THINK It is in use as: accessibility service");
  assert.equal(lines(f, "com.adm")[0], "THINK It is in use as: device admin");
  assert.equal(lines(f, "com.wall")[0], "THINK It is in use as: wallpaper");
  assert.deepEqual(lines(f, "com.sys").slice(0, 2), ["THINK It holds the role SYSTEM_SUPERVISION", "THINK It runs under a shared identity, android.uid.system, together with other system parts"]);
});

test("use counts for 30 days, and the other user of the phone does not count", () => {
  const at = (last: string) => lines({ apps: { "com.a": { last, launches: 1 } } }, "com.a")[0];
  assert.equal(at("2026-12-27 11:59:00"), "THINK Opened in the last 24 hours, once in all that the phone remembers");
  assert.equal(at("2026-11-27 12:00:00"), "THINK Last opened 30 days ago, once in all that the phone remembers");
  assert.equal(at("2026-11-26 12:00:00"), "NOTE Last opened 31 days ago, once in all that the phone remembers");
  for (const zero of ["1970-01-01 02:00:00", "1969-12-31 19:00:00"]) assert.equal(lines({ apps: { "com.a": { last: zero } } }, "com.a")[0], "NOTE Never opened, as far as the phone remembers");
  assert.equal(lines({ apps: { "com.a": {} } }, "com.a")[0], "NOTE Never opened, as far as the phone remembers");
});

test("what the community list says", () => {
  const f: Fake = { apps: { "com.a": {}, "com.b": {}, "com.gone": { installed: false } } };
  const say = (removal: string, neededBy?: string[]) => lines(f, "com.a", { "com.a": { removal, neededBy } });
  assert.equal(say("Unsafe")[0], "STOP The community list says: Unsafe");
  assert.equal(say("Expert")[0], "THINK The community list says: Expert");
  assert.equal(say("Something new")[0], "THINK The community list says: Something new");
  assert.ok(say("Advanced").includes("NOTE The community list says: Advanced"));
  assert.ok(say("Recommended", ["com.b", "com.gone"]).includes("THINK The community list says these need it: com.b"));
  assert.ok(lines(f, "com.a", {}).includes("NOTE The community list does not know it"));
});

test("what can be brought back", () => {
  const f: Fake = { apps: { "com.mine": { path: "/data/app/x", flags: "HAS_CODE" }, "com.updated": { path: "/data/app/y", flags: "SYSTEM HAS_CODE UPDATED_SYSTEM_APP" }, "com.bundled": { path: "/product/data-app/z", flags: "HAS_CODE" } } };
  assert.equal(report(f, "com.mine").undo, undefined);
  assert.match(lines(f, "com.mine")[0]!, /^THINK It is not on the system partition/);
  assert.equal(report(f, "com.updated").undo, "adb shell cmd package install-existing --user 0 com.updated");
  assert.ok(report(f, "com.bundled").undo);
});

test("apps that look for it by name", () => {
  const f: Fake = { apps: { "com.a": { asks: ["com.a"] }, ...Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`com.n${n}`, { asks: ["com.x", "com.a"] }])) } };
  assert.ok(lines(f, "com.a").includes("NOTE Apps that look for it by name, and may hand work to it: com.n1, com.n2, com.n3, com.n4 and 1 more"));
});

test("a package that is not installed for this user", () => {
  const f: Fake = { apps: { "com.a": {}, "com.gone": { installed: false } } };
  assert.equal(report(f, "com.gone").installed, false);
  assert.equal(report(f, "com.never").installed, false);
});
