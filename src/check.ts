import type { Phone } from "./phone.ts";

export type Label = { removal: string; neededBy?: string[] };
export type Labels = Record<string, Label>;
export type Finding = { level: "STOP" | "THINK" | "NOTE"; text: string };
export type Report = { id: string; installed: boolean; findings: Finding[]; undo?: string };

/** Opened within this many days counts as "you use it". */
const RECENT_DAYS = 30;
const days = (from: string, to: string) => Math.floor((Date.parse(`${to}Z`) - Date.parse(`${from}Z`)) / 86_400_000);
const times = (n: number) => (n === 1 ? "once" : `${n} times`);
const some = (ids: string[]) => ids.slice(0, 4).join(", ") + (ids.length > 4 ? ` and ${ids.length - 4} more` : "");

/** `removing` is everything the user wants to remove together: those cannot stand in for each other. */
export function check(id: string, phone: Phone, labels: Labels | undefined, removing: string[] = [id]): Report {
  const app = phone.apps.get(id);
  if (!app) return { id, installed: false, findings: [] };
  const findings: Finding[] = [];
  const add = (level: Finding["level"], text: string) => findings.push({ level, text });

  for (const job of phone.jobs) {
    if (!job.handlers.includes(id)) continue;
    const left = job.handlers.filter((h) => !removing.includes(h));
    if (!left.length) add("STOP", `Nothing else on this phone can do this: ${job.name}`);
    else if (job.current === id) add("THINK", `This is your default for ${job.name}. Left after it: ${some(left)}`);
  }

  const dependents = [...phone.apps.values()].filter((a) => !removing.includes(a.id) && a.libraryFiles.some((f) => f.startsWith(`${app.codePath}/`)));
  if (dependents.length) add("STOP", `Other apps load code from it: ${some(dependents.map((a) => a.id))}`);

  for (const use of phone.inUse.filter((u) => u.id === id)) {
    if (use.what === "keyboard") add("STOP", "It is your keyboard. Switch to another one first");
    else add("THINK", `It is in use as: ${use.what}`);
  }
  for (const r of phone.roles) if (r.id === id) add("THINK", `It holds the role ${r.role}`);
  if (app.sharedUser) add("THINK", `It runs under a shared identity, ${app.sharedUser}, together with other system parts`);

  const used = phone.usage.get(id);
  if (used) {
    const ago = days(used.last, phone.now);
    const text = `${ago <= 0 ? "Opened in the last 24 hours" : `Last opened ${ago} day${ago === 1 ? "" : "s"} ago`}${used.launches ? `, ${times(used.launches)} in all that the phone remembers` : ""}`;
    add(ago <= RECENT_DAYS ? "THINK" : "NOTE", text);
  } else add("NOTE", "Never opened, as far as the phone remembers");

  const does = phone.jobs.filter((j) => j.handlers.includes(id) && j.current !== id && j.handlers.some((h) => !removing.includes(h)));
  if (does.length) add("NOTE", `Also offers: ${does.map((j) => j.name).join(", ")}. Other apps can do these too`);
  const asking = [...phone.apps.values()].filter((a) => a.id !== id && a.asksFor.includes(id));
  if (asking.length) add("NOTE", `Apps that look for it by name, and may hand work to it: ${some(asking.map((a) => a.id))}`);

  if (labels) {
    const label = labels[id];
    if (!label) add("NOTE", "The community list does not know it");
    else add(label.removal === "Unsafe" ? "STOP" : ["Recommended", "Advanced"].includes(label.removal) ? "NOTE" : "THINK", `The community list says: ${label.removal}`);
    const needed = (label?.neededBy ?? []).filter((n) => phone.apps.has(n) && !removing.includes(n));
    if (needed.length) add("THINK", `The community list says these need it: ${some(needed)}`);
  }
  if (!app.restorable) add("THINK", "It is not on the system partition: removing it deletes its data, and only a store or an APK brings it back");

  const order = { STOP: 0, THINK: 1, NOTE: 2 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return { id, installed: true, findings, undo: app.restorable ? `adb shell cmd package install-existing --user 0 ${id}` : undefined };
}
