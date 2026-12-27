import { parseArgs } from "node:util";
import { check, type Labels, type Report } from "./check.ts";
import { fetchLabels } from "./labels.ts";
import { adb, parsePhone, type Phone } from "./phone.ts";

const USAGE = `Usage: node src/cli.ts [--json] [--no-list] [--adb PATH] PACKAGE...
       node src/cli.ts --suggest [--json] [--adb PATH]

Reads the phone connected over adb and says what speaks against removing each package.
It changes nothing on the phone.

  --suggest   look at every installed app the community list recommends removing
  --json      print the reports as JSON
  --no-list   do not download the community list (the only network request)
  --adb PATH  the adb to use, if it is not on PATH
`;

export type Deps = { read(adbPath: string): Promise<string>; labels(): Promise<Labels>; out(s: string): void; err(s: string): void };

export function print(r: Report): string {
  if (!r.installed) return `${r.id}: not installed on this phone\n`;
  const n = (level: string) => r.findings.filter((f) => f.level === level).length;
  const verdict = n("STOP") ? "do not remove it" : n("THINK") ? "think first" : "nothing found that speaks against it";
  return [`${r.id}: ${verdict}`, ...r.findings.map((f) => `  ${f.level.padEnd(5)}  ${f.text}`), ...(r.undo ? [`  UNDO   ${r.undo}`] : []), ""].join("\n");
}

const against = (r: Report) => r.findings.find((f) => f.level !== "NOTE");

/** Each app on its own: what nothing speaks against first, then the others with their main reason. */
export function printSuggestions(reports: Report[]): string {
  const quiet = reports.filter((r) => !against(r)), rest = reports.filter(against);
  return [
    `The community list recommends removing ${reports.length} of the apps on this phone.`, "",
    `Nothing found that speaks against ${quiet.length}, looked at one by one:`, ...quiet.map((r) => `  ${r.id}`), "",
    `Something speaks against ${rest.length}:`, ...rest.map((r) => `  ${r.id}: ${against(r)!.text}`), "",
    "Before you remove several, run the tool once with all of their names.", "",
  ].join("\n");
}

/** 0: nothing speaks against it, 1: something does, 2: could not check. */
export async function main(argv: string[], deps: Deps): Promise<number> {
  let args;
  try {
    args = parseArgs({ args: argv, allowPositionals: true, options: { suggest: { type: "boolean" }, json: { type: "boolean" }, "no-list": { type: "boolean" }, adb: { type: "string", default: "adb" }, help: { type: "boolean", short: "h" } } });
  } catch (e) {
    deps.err(`${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (args.values.help) return deps.out(USAGE), 0;
  const ids = [...new Set(args.positionals)];
  const { suggest } = args.values;
  if (suggest && (ids.length || args.values["no-list"])) return deps.err(`--suggest takes no package names and needs the community list\n\n${USAGE}`), 2;
  if (!ids.length && !suggest) return deps.err(USAGE), 2;

  let phone: Phone;
  try {
    phone = parsePhone(await deps.read(args.values.adb));
  } catch (e) {
    deps.err(`Could not read the phone: ${(e as Error).message}\n`);
    return 2;
  }
  let labels: Labels | undefined;
  let missing = "";
  if (!args.values["no-list"]) labels = await deps.labels().catch((e: Error) => (missing = `The community list could not be read: ${e.message}`, undefined));

  if (suggest) {
    if (!labels) return deps.err(`${missing}\n`), 2;
    const reports = [...phone.apps.keys()].filter((id) => labels[id]?.removal === "Recommended").sort().map((id) => check(id, phone, labels));
    deps.out(args.values.json ? `${JSON.stringify(reports, null, 2)}\n` : printSuggestions(reports));
    return 0;
  }

  const reports = ids.map((id) => check(id, phone, labels, ids));
  if (missing) for (const r of reports) if (r.installed) r.findings.push({ level: "THINK", text: missing });
  deps.out(args.values.json ? `${JSON.stringify(reports, null, 2)}\n` : reports.map(print).join("\n"));
  if (missing || reports.some((r) => !r.installed)) return 2;
  return reports.some(against) ? 1 : 0;
}

// Node 24.0 and 24.1 do not have it yet. There it must not mean "no".
if (import.meta.main !== false) {
  process.exitCode = await main(process.argv.slice(2), {
    read: adb, labels: () => fetchLabels(),
    out: (s) => void process.stdout.write(s), err: (s) => void process.stderr.write(s),
  });
}
