// Gera o "files" do deploy inline (Vercel) a partir dos arquivos versionados em apps/web.
// Uso: node scripts/deploy-payload.mjs > payload.json   (fonte única: o commit atual)
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
const files = execSync("git ls-files apps/web", { encoding: "utf8" }).trim().split("\n")
  .filter((f) => !/\.test\.ts$|pnpm-lock|next-env\.d\.ts|\.env\.example$/.test(f));
const out = files.map((f) => ({ file: f.replace(/^apps\/web\//, ""), data: readFileSync(f, "utf8") }));
process.stdout.write(JSON.stringify(out));
