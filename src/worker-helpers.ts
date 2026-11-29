import type { BigIntStats } from "node:fs";
export { createEvidenceReader } from "./evidence-reader.ts";

export function archiveName(change: string, time: Date, zone?: string) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: zone, calendar: "gregory", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(time);
  const part = (name: string) => parts.find(({ type }) => type === name)!.value;
  const date = [part("year").padStart(4, "0"), part("month"), part("day")].join("-");
  return /^\d{4}-\d{2}-\d{2}-/.test(change) ? change : `${date}-${change}`;
}

export function archiveIdentity(stat: BigIntStats) {
  return [stat.dev, stat.ino, stat.birthtimeNs].map(String).join(":");
}
