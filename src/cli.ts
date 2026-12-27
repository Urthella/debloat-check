import { parseArgs } from "node:util";
import { check, type Labels, type Report } from "./check.ts";
import { fetchLabels } from "./labels.ts";
import { adb, parsePhone, type Phone } from "./phone.ts";

const USAGE = `Usage: node src/cli.ts [--json] [--no-list] [--adb PATH] PACKAGE...

Reads the phone connected over adb and says what speaks against removing each package.
It changes nothing on the phone.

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

/** 0: nothing speaks against it, 1: something does, 2: could not check. */
export async function main(argv: string[], deps: Deps): Promise<number> {
  let args;
  try {
    args = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: "boolean" }, "no-list": { type: "boolean" }, adb: { type: "string", default: "adb" }, help: { type: "boolean", short: "h" } } });
  } catch (e) {
    deps.err(`${(e as Error).message}\n\n${USAGE}`);
    return 2;
  }
  if (args.values.help) return deps.out(USAGE), 0;
  const ids = [...new Set(args.positionals)];
  if (!ids.length) return deps.err(USAGE), 2;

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

  const reports = ids.map((id) => check(id, phone, labels, ids));
  if (missing) for (const r of reports) if (r.installed) r.findings.push({ level: "THINK", text: missing });
  deps.out(args.values.json ? `${JSON.stringify(reports, null, 2)}\n` : reports.map(print).join("\n"));
  if (missing || reports.some((r) => !r.installed)) return 2;
  return reports.some((r) => r.findings.some((f) => f.level !== "NOTE")) ? 1 : 0;
}

// Node 24.0 and 24.1 do not have it yet. There it must not mean "no".
if (import.meta.main !== false) {
  process.exitCode = await main(process.argv.slice(2), {
    read: adb, labels: () => fetchLabels(),
    out: (s) => void process.stdout.write(s), err: (s) => void process.stderr.write(s),
  });
}
