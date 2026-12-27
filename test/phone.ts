/** A made-up phone, in the form a Xiaomi with Android 16 answers. */
type FakeApp = { path?: string; flags?: string; installed?: boolean; sharedUser?: string; libs?: string[]; asks?: string[]; last?: string; launches?: number };
export type Fake = {
  apps: Record<string, FakeApp>;
  /** intent words that must all appear in the query -> who can, who is resolved, who can but is not offered, who only stands in */
  jobs?: Record<string, { can: string[]; now?: string; hidden?: string[]; standIn?: string[] }>;
  roles?: Record<string, string>;
  settings?: Record<string, string>;
  admin?: string;
  wallpaper?: string;
};
import { SCRIPT } from "../src/phone.ts";

export const NOW = "2026-12-27 12:00:00";
const NEVER = "1970-01-01 02:00:00";

export function answer(f: Fake): string {
  const packages = Object.entries(f.apps).map(([id, a]) => `  Package [${id}] (80c8b9e):
    appId=10177
${a.sharedUser ? `    sharedUser=SharedUserSetting{790d229 ${a.sharedUser}/1000}\n` : ""}    pkg=Package{a15c67f ${id}}
    codePath=${a.path ?? `/system/app/${id}`}
    flags=[ ${a.flags ?? "SYSTEM HAS_CODE"} ]
    queriesPackages=[${(a.asks ?? []).join(", ")}]
${a.libs ? `    usesLibraryFiles:\n${a.libs.map((l) => `      ${l}\n`).join("")}` : ""}    timeStamp=2026-12-19 16:52:11
    User 0: ceDataInode=6787 deDataInode=3667 installed=${a.installed ?? true} hidden=false suspended=false
    User 10: ceDataInode=0 deDataInode=0 installed=true hidden=false suspended=false
`).join("");
  // An updated system app is listed again below, with its factory path.
  const hidden = Object.keys(f.apps).map((id) => `  Package [${id}] (1):\n    codePath=/factory/${id}\n    User 0: ceDataInode=0 installed=true\n`).join("");
  const line = (id: string, last: string, n: number) => `      package=${id} totalTimeUsed="24:27" lastTimeUsed="${last}" totalTimeVisible="24:53" lastTimeVisible="${last}" appLaunchCount=${n} \n`;
  const used = Object.entries({ "com.launcher": { last: NOW }, ...f.apps } as Fake["apps"]).filter(([, a]) => a.last);
  const usage = `App Standby States\nuser=0 \n  Last 24 hour events (timeRange="x")\n    time="${NOW}" type=ACTIVITY_RESUMED package=com.event.only class=a.B flags=0x0 \n`
    + `  In-memory daily stats\n${used.map(([id]) => line(id, NEVER, 0)).join("")}`
    + `  In-memory yearly stats\n${used.map(([id, a]) => line(id, a.last!, a.launches ?? 1) + `      package=${id} \n`).join("")}`
    + `  In-memory monthly stats\n${used.map(([id, a]) => line(id, a.last! < "1971" ? a.last! : "2026-01-01 00:00:00", 1)).join("")}`
    + `user=10 \n  In-memory yearly stats\n${Object.keys(f.apps).map((id) => line(id, NOW, 999)).join("")}`;
  const roles = `ROLE STATE (dumpsys role):\n{\n  user_states=[\n    {\n      user_id=0\n      roles=[\n`
    + Object.entries({ "android.app.role.NOBODY": "", ...f.roles }).map(([r, id]) => `        {\n          name=${r}\n          fallback_enabled=true\n${id ? `          holders=${id}\n` : ""}        }\n`).join("")
    + `      ]\n    }\n    {\n      user_id=10\n      roles=[\n        {\n          name=android.app.role.SYSTEM_OTHER_USER\n          holders=${Object.keys(f.apps)[0]}\n        }\n`;

  const jobFor = (command: string) => Object.entries(f.jobs ?? {}).find(([words]) => words.split(" ").every((w) => command.includes(w)))?.[1] ?? (command.includes("category.HOME") ? { can: ["com.launcher"] } : undefined);
  let out = "";
  for (const step of SCRIPT.split("; ")) {
    if (step.startsWith("echo ")) out += `${step.slice(5)}\n`;
    else if (step.startsWith("date")) out += `${NOW}\n`;
    else if (step === "dumpsys -t 60 package packages") out += `Packages:\n${packages}Hidden system packages:\n${hidden}`;
    else if (step === "dumpsys -t 60 usagestats") out += usage;
    else if (step === "dumpsys -t 60 role") out += roles;
    else if (step.includes("query-activities")) {
      const { can = [], hidden = [], standIn = [] } = jobFor(step) ?? {};
      const all = [...can, ...hidden, ...standIn];
      out += all.length ? `${all.length} activities found:\n${all.map((id, i) => `  Activity #${i}:\n    priority=${standIn.includes(id) ? -1000 : 0} preferredOrder=0 match=0x608000 specificIndex=-1 isDefault=${!hidden.includes(id)}\n    ${id}/.Main$View\n`).join("")}` : "No activities found\n";
    } else if (step.includes("resolve-activity")) {
      const job = jobFor(step);
      const now = job?.now ?? (job?.can.length === 1 ? job.can[0] : job?.can.length ? "com.android.intentresolver" : undefined);
      out += now ? `priority=0 preferredOrder=0 match=0x0 specificIndex=-1 isDefault=false\n${now}/.Main\n` : "No activity found\n";
    } else if (step.startsWith("settings get")) out += `${f.settings?.[step.split(" ").at(-1)!] ?? "null"}\n`;
    else if (step === "dumpsys -t 60 device_policy") out += `  Enabled Device Admins (User 0, provisioningState: 0):\n${f.admin ? `    ${f.admin}/.Admin:\n      uid=1\n` : ""}  Enabled Device Admins (User 10, provisioningState: 0):\n    com.other.user/.Admin:\n`;
    else if (step === "dumpsys -t 60 wallpaper") out += `  mWallpaperComponent=ComponentInfo{${f.wallpaper ?? "com.wall"}/com.wall.Image}\n`;
    else throw new Error(`the fake phone does not know: ${step}`);
  }
  return out.replaceAll("\n", "\r\n");
}
