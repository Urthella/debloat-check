import type { Labels } from "./check.ts";

const LIST = "https://raw.githubusercontent.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation/main/resources/assets/uad_lists.json";

/** The list Canta and UAD-NG show. Fetched whole, so the server never learns which apps are on the phone. */
export async function fetchLabels(fetcher: typeof fetch = fetch): Promise<Labels> {
  const res = await fetcher(LIST, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const list: unknown = await res.json();
  const entries = Object.values(list ?? {});
  if (!entries.length || !entries.every((l) => typeof l?.removal === "string" && Array.isArray(l.neededBy ?? []))) throw new Error("the list has a new format");
  return list as Labels;
}
