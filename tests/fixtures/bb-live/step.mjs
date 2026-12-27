import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const release = process.argv[2];
if (!release) throw Error("Review barrier path is required");
const deadline = Date.now() + 150_000;
while (!existsSync(release)) {
  if (Date.now() >= deadline) throw Error("Review barrier timed out");
  await delay(100);
}
console.log("Review barrier released");
