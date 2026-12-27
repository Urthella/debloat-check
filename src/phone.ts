import { execFile } from "node:child_process";
import { promisify } from "node:util";

export type App = {
  id: string;
  /** Its APK is on a system partition, so `install-existing` can bring it back. */
  restorable: boolean;
  codePath: string;
  sharedUser?: string;
  libraryFiles: string[];
  /** Packages it names in <queries>, usually because it hands work to them. */
  asksFor: string[];
};
export type Job = { name: string; role?: string; handlers: string[]; current?: string };
export type Phone = {
  now: string;
  apps: Map<string, App>;
  usage: Map<string, { last: string; launches: number }>;
  jobs: Job[];
  /** Those that no job above already speaks for. */
  roles: { role: string; id: string }[];
  inUse: { what: string; id: string }[];
};

const VIEW = "-a android.intent.action.VIEW";
const file = (type: string) => `${VIEW} -t ${type} -d content://x/1`;
/** What people expect a phone to do, and the intent that asks for it. */
const JOBS: { name: string; intent: string; role?: string }[] = [
  { name: "phone calls", intent: "-a android.intent.action.DIAL -d tel:123", role: "android.app.role.DIALER" },
  { name: "text messages", intent: "-a android.intent.action.SENDTO -d smsto:123", role: "android.app.role.SMS" },
  { name: "the home screen", intent: "-a android.intent.action.MAIN -c android.intent.category.HOME", role: "android.app.role.HOME" },
  { name: "web links", intent: `${VIEW} -c android.intent.category.BROWSABLE -d https://example.com`, role: "android.app.role.BROWSER" },
  { name: "the assistant", intent: "-a android.intent.action.ASSIST", role: "android.app.role.ASSISTANT" },
  { name: "videos", intent: file("video/mp4") },
  { name: "music files", intent: file("audio/mpeg") },
  { name: "photos", intent: file("image/jpeg") },
  { name: "PDF files", intent: file("application/pdf") },
  { name: "Word files", intent: file("application/vnd.openxmlformats-officedocument.wordprocessingml.document") },
  { name: "Excel files", intent: file("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") },
  { name: "text files", intent: file("text/plain") },
  { name: "ZIP files", intent: file("application/zip") },
  { name: "contact cards", intent: file("text/x-vcard") },
  { name: "installing APKs", intent: file("application/vnd.android.package-archive") },
  { name: "map links", intent: `${VIEW} -d geo:0,0` },
  { name: "e-mail links", intent: "-a android.intent.action.SENDTO -d mailto:a@example.com" },
  { name: "taking a photo from another app", intent: "-a android.media.action.IMAGE_CAPTURE" },
  { name: "recording a video from another app", intent: "-a android.media.action.VIDEO_CAPTURE" },
  { name: "picking a photo", intent: "-a android.intent.action.GET_CONTENT -t image/*" },
  { name: "picking a file", intent: "-a android.intent.action.OPEN_DOCUMENT -c android.intent.category.OPENABLE -t text/plain" },
  { name: "setting an alarm", intent: "-a android.intent.action.SET_ALARM" },
];
const SETTINGS: Record<string, string> = {
  default_input_method: "keyboard",
  enabled_accessibility_services: "accessibility service",
  enabled_notification_listeners: "notification access",
  autofill_service: "autofill",
  credential_service: "password and passkey service",
  always_on_vpn_app: "always-on VPN",
};

/** Read-only, and the same for every phone: nothing the user types ends up in a shell. */
export const SCRIPT = [
  "echo @@now; date '+%F %T'",
  "echo @@packages; dumpsys -t 60 package packages",
  "echo @@usage; dumpsys -t 60 usagestats",
  "echo @@roles; dumpsys -t 60 role",
  ...JOBS.map((j, i) => `echo @@query${i}; cmd package query-activities --user 0 --brief ${j.intent.replaceAll("*", "\\*")}; echo @@resolve${i}; cmd package resolve-activity --user 0 --brief ${j.intent.replaceAll("*", "\\*")}`),
  ...Object.keys(SETTINGS).map((k) => `echo @@${k}; settings get --user 0 secure ${k}`),
  "echo @@admins; dumpsys -t 60 device_policy",
  "echo @@wallpaper; dumpsys -t 60 wallpaper",
  "echo @@end",
].join("; ");

export async function adb(path: string): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)(path, ["shell", SCRIPT], { maxBuffer: 256 * 1024 * 1024, timeout: 120_000 });
    return stdout;
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === "ENOENT") throw new Error(`${path} was not found. Install Android's platform-tools, or pass --adb PATH`);
    throw new Error(err.stderr?.trim() || err.message);
  }
}

const TIME = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/m;
const COMPONENT = /^\s*([A-Za-z]\w*(?:\.\w+)+)\/\S+\s*$/;
const components = (text: string) =>
  [...new Set(text.split("\n").flatMap((l) => COMPONENT.exec(l)?.[1] ?? []))];
/** Without isDefault an app is not offered when another one asks. Below 0 are stand-ins like the empty home screen of Settings. */
const handlers = (text: string) =>
  components(text.split(/^ {2}Activity #/m).filter((a) => /\bisDefault=true\b/.test(a) && !/\bpriority=-/.test(a)).join("\n"));

export function parsePhone(output: string): Phone {
  const parts = new Map<string, string>();
  for (const chunk of output.replaceAll("\r", "").split(/^@@/m).slice(1)) {
    const nl = chunk.indexOf("\n");
    parts.set(chunk.slice(0, nl), chunk.slice(nl + 1));
  }
  if (!parts.has("end")) throw new Error("the phone stopped answering before the end");
  if (/^\*\*\* SERVICE .* DUMP TIMEOUT/m.test(output)) throw new Error("the phone took too long to answer. Try again");
  /** A question that got no answer must not look like the answer "none". */
  const part = (name: string, form = /\S/) => {
    const text = parts.get(name) ?? "";
    if (!form.test(text)) throw new Error(`the phone did not answer the question "${name}" in a form this tool knows`);
    return text;
  };

  const now = part("now", TIME).trim();
  const apps = parseApps(part("packages", /^ {2}Package \[/m));
  const roles = parseRoles(part("roles", /\buser_id=0\s[^]*?\bholders=/));
  const jobs = JOBS.map((j, i) => ({
    name: j.name,
    role: j.role,
    handlers: handlers(part(`query${i}`, /^(\d+ activities found|No activities found)/m)),
    current: (j.role && roles.get(j.role)?.[0]) || components(part(`resolve${i}`, /^(\S+\/\S+|No activity found)/m))[0],
  }));
  const usage = parseUsage(part("usage"));
  // Every phone has some of both. Without them "never opened" and "nothing opens with it" would be guesses.
  if (!usage.size) throw new Error("the phone did not say which apps were used");
  if (!jobs.some((j) => j.handlers.length)) throw new Error("the phone did not say which apps open what");
  const inUse = Object.entries(SETTINGS).flatMap(([key, what]) =>
    part(key).trim().split(":").map((c) => c.split("/")[0]!).filter((id) => apps.has(id)).map((id) => ({ what, id })));
  const admins = part("admins", /Enabled Device Admins \(User 0/).split(/Enabled Device Admins \(User 0/)[1]?.split(/Enabled Device Admins \(User/)[0] ?? "";
  for (const [, id] of admins.matchAll(/^\s+([\w.]+)\/[\w.$]+:$/gm)) inUse.push({ what: "device admin", id: id! });
  const wallpaper = /mWallpaperComponent=ComponentInfo\{([\w.]+)\//.exec(part("wallpaper", /mWallpaperComponent=/))?.[1];
  if (wallpaper) inUse.push({ what: "wallpaper", id: wallpaper });

  return {
    now, apps, usage, jobs, inUse,
    roles: [...roles].flatMap(([r, ids]) => ids.filter((id) => !jobs.some((j) => j.role === r && j.handlers.includes(id))).map((id) => ({ role: r.replace("android.app.role.", ""), id }))),
  };
}

function parseApps(text: string): Map<string, App> {
  const apps = new Map<string, App>();
  // After this heading come the factory versions of updated system apps, under the same names.
  for (const block of text.split(/^Hidden system packages:/m)[0]!.split(/^ {2}Package \[/m).slice(1)) {
    const id = block.slice(0, block.indexOf("]"));
    if (!/^ {4}User 0:.* installed=true/m.test(block)) continue;
    const field = (name: string) => new RegExp(`^ {4}${name}=(.*)$`, "m").exec(block)?.[1];
    const codePath = field("codePath");
    if (!codePath) throw new Error(`the phone did not say where ${id} is`);
    apps.set(id, {
      id, codePath,
      restorable: !codePath.startsWith("/data/") || /^ {4}flags=\[.* SYSTEM /m.test(block),
      sharedUser: /^ {4}sharedUser=SharedUserSetting\{\S+ ([^/]+)\//m.exec(block)?.[1],
      libraryFiles: /^ {4}usesLibraryFiles:\n((?: {6}.*\n)*)/m.exec(block)?.[1]!.split("\n").map((l) => l.trim()).filter(Boolean) ?? [],
      asksFor: field("queriesPackages")?.slice(1, -1).split(", ") ?? [],
    });
  }
  return apps;
}

function parseUsage(text: string): Phone["usage"] {
  const usage: Phone["usage"] = new Map();
  const mine = text.split(/^user=/m).find((s) => /^0\s/.test(s)) ?? "";
  for (const [, id, last, launches] of mine.matchAll(/^\s+package=(\S+) .*?\blastTimeUsed="([^"]*)".*?\bappLaunchCount=(\d+)/gm)) {
    if (!TIME.test(last!)) throw new Error("the phone writes dates in a form this tool does not know");
    const seen = usage.get(id!);
    if (last!.startsWith("1970-") || last!.startsWith("1969-")) continue;
    usage.set(id!, { last: seen && seen.last > last! ? seen.last : last!, launches: Math.max(seen?.launches ?? 0, Number(launches)) });
  }
  return usage;
}

function parseRoles(text: string): Map<string, string[]> {
  const roles = new Map<string, string[]>();
  const mine = text.split(/user_id=/).find((s) => /^0\s/.test(s)) ?? "";
  for (const block of mine.split(/\bname=/).slice(1)) {
    const holders = [...block.matchAll(/\bholders=(\S+)/g)].flatMap((m) => m[1]!.split(","));
    if (holders.length) roles.set(block.split(/\s/)[0]!, holders);
  }
  return roles;
}
