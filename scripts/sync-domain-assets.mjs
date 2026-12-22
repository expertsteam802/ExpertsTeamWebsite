import { readFile, writeFile } from "node:fs/promises";

const configured = process.env.APP_URL?.trim() || "https://expertsteam.us.ci";
const parsed = new URL(configured);
if (parsed.protocol !== "https:" && parsed.hostname !== "localhost") {
  throw new Error("APP_URL must use HTTPS outside localhost.");
}
if (parsed.pathname !== "/" || parsed.search || parsed.hash || parsed.username || parsed.password) {
  throw new Error("APP_URL must be an origin only.");
}

for (const path of ["public/robots.txt", "public/sitemap.xml"]) {
  const source = await readFile(path, "utf8");
  const updated = source.replaceAll("https://expertsteam.us.ci", parsed.origin);
  if (updated !== source) await writeFile(path, updated, "utf8");
}
