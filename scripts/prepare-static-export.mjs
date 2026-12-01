import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

// GitHub Pages can only serve static files. Before `next build`, this script
// makes the dynamic route configs static, excludes server-only route handlers,
// and backs everything up so --restore can put the full app back locally.
const root = process.cwd();
const backupDir = resolve(root, ".static-export-source");
const excluded = ["app/api", "app/uploads"];
const staticDbDir = "public/db";

const patches = [
  {
    file: "app/(root)/video/[id]/page.tsx",
    replacements: [
      ['export const dynamic = "force-dynamic";', 'export const dynamic = "force-static";'],
      ["export const dynamicParams = true;", "export const dynamicParams = false;"],
      ["return [];", 'return [{ id: "dQw4w9WgXcQ" }];'],
    ],
  },
  {
    file: "app/(root)/Comedy/[id]/layout.tsx",
    replacements: [
      ["export const dynamicParams = true;", "export const dynamicParams = false;"],
      ["return [];", 'return [{ id: "preview" }];'],
    ],
  },
  {
    file: "app/(root)/artist/[id]/layout.tsx",
    replacements: [
      ["export const dynamicParams = true;", "export const dynamicParams = false;"],
      ["return [];", 'return (() => { try { const { readFileSync, existsSync } = require("node:fs"); const { join } = require("node:path"); const p = join(process.cwd(), "db", "artists.json"); if (!existsSync(p)) return [{ id: "preview" }]; const data = JSON.parse(readFileSync(p, "utf8")); const rows = Array.isArray(data?.rows) ? data.rows : []; const ids = rows.map((r: any) => r && r.id).filter(Boolean); const params = ids.map((id: string) => ({ id })); if (!params.some((p: any) => p.id === "preview")) params.push({ id: "preview" }); return params.length ? params : [{ id: "preview" }]; } catch { return [{ id: "preview" }]; } })();'],
    ],
  },
  {
    file: "app/dashboard/artist/[id]/layout.tsx",
    replacements: [
      ["export const dynamicParams = true;", "export const dynamicParams = false;"],
      ["return [];", 'return (() => { try { const { readFileSync, existsSync } = require("node:fs"); const { join } = require("node:path"); const p = join(process.cwd(), "db", "artists.json"); if (!existsSync(p)) return [{ id: "preview" }]; const data = JSON.parse(readFileSync(p, "utf8")); const rows = Array.isArray(data?.rows) ? data.rows : []; const ids = rows.map((r: any) => r && r.id).filter(Boolean); const params = ids.map((id: string) => ({ id })); if (!params.some((p: any) => p.id === "preview")) params.push({ id: "preview" }); return params.length ? params : [{ id: "preview" }]; } catch { return [{ id: "preview" }]; } })();'],
    ],
  },
  {
    file: "app/sitemap.ts",
    replacements: [
      ["export const revalidate = 3600;", "export const revalidate = false;"],
    ],
  },
];

const encoded = (value) => value.split(/[\\/]/).join("__");
const backupDirPath = (relativePath) => join(backupDir, `dir__${encoded(relativePath)}`);
const backupFilePath = (relativePath) => join(backupDir, `file__${encoded(relativePath)}`);

function moveToBackup(from, to) {
  try {
    renameSync(from, to);
  } catch {
    cpSync(from, to, { recursive: true });
    rmSync(from, { recursive: true, force: true });
  }
}

if (process.argv.includes("--restore")) {
  for (const relativePath of excluded) {
    const from = backupDirPath(relativePath);
    if (existsSync(from)) moveToBackup(from, join(root, relativePath));
  }

  rmSync(join(root, staticDbDir), { recursive: true, force: true });
  rmSync(join(root, "public", "api", "uploads"), { recursive: true, force: true });

  for (const { file } of patches) {
    const from = backupFilePath(file);
    if (existsSync(from)) cpSync(from, join(root, file));
  }

  rmSync(backupDir, { recursive: true, force: true });
  console.log("Restored the full Next.js app.");
} else {
  rmSync(backupDir, { recursive: true, force: true });
  mkdirSync(backupDir, { recursive: true });

  for (const { file, replacements } of patches) {
    const filePath = join(root, file);
    if (!existsSync(filePath)) continue;

    const backupPath = backupFilePath(file);
    mkdirSync(dirname(backupPath), { recursive: true });
    cpSync(filePath, backupPath);

    let contents = readFileSync(filePath, "utf8");
    for (const [from, to] of replacements) {
      contents = contents.split(from).join(to);
    }
    writeFileSync(filePath, contents);
  }

  for (const relativePath of excluded) {
    const from = join(root, relativePath);
    if (existsSync(from)) moveToBackup(from, backupDirPath(relativePath));
  }

  const dbSource = join(root, "db");
  const dbTarget = join(root, staticDbDir);
  if (existsSync(dbSource)) {
    rmSync(dbTarget, { recursive: true, force: true });
    cpSync(dbSource, dbTarget, { recursive: true });
    console.log(`Copied database files to ${staticDbDir}`);
  }

  const storageSource = join(root, "Storage");
  const storageTarget = join(root, "public", "api", "uploads");
  if (existsSync(storageSource)) {
    rmSync(storageTarget, { recursive: true, force: true });
    cpSync(storageSource, storageTarget, { recursive: true });
    console.log(`Copied uploads to public/api/uploads`);
  }

  console.log(`Prepared static export by excluding: ${excluded.join(", ")}`);
}
