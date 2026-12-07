import {
  cpSync,
  readdirSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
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

function getStaticVideoParams() {
  const storageFile = join(root, "db", "storage_items.json");
  if (!existsSync(storageFile)) return [{ id: "dQw4w9WgXcQ" }];

  const data = JSON.parse(readFileSync(storageFile, "utf8"));
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  const ids = rows
    .filter((row) => String(row?.type || "").toLowerCase() !== "image")
    .map((row) => String(row?.id || ""))
    .filter((id) => /^[a-zA-Z0-9_-]{1,128}$/.test(id));

  return [...new Set(["dQw4w9WgXcQ", ...ids])].map((id) => ({ id }));
}

function getDirectoryUsage(directory) {
  if (!existsSync(directory)) return { used: 0, mediaUsage: { audios: 0, videos: 0, pictures: 0 } };

  const pendingDirectories = [directory];
  let used = 0;
  const mediaUsage = { audios: 0, videos: 0, pictures: 0 };

  while (pendingDirectories.length > 0) {
    const currentDirectory = pendingDirectories.pop();
    for (const entry of readdirSync(currentDirectory, { withFileTypes: true })) {
      const filePath = join(currentDirectory, entry.name);
      if (entry.isDirectory()) {
        pendingDirectories.push(filePath);
      } else if (entry.isFile()) {
        const size = statSync(filePath).size;
        const relativePath = filePath.slice(directory.length + 1).split(/[\\/]/);
        const folder = relativePath[0]?.toLowerCase();
        const extension = entry.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] || "";
        const category = ["audio", "audios", "music"].includes(folder) ||
          [".aac", ".flac", ".m4a", ".mp3", ".ogg", ".wav"].includes(extension)
          ? "audios"
          : ["video", "videos"].includes(folder) ||
            [".avi", ".mkv", ".mov", ".mp4", ".webm"].includes(extension)
            ? "videos"
            : "pictures";
        used += size;
        mediaUsage[category] += size;
      }
    }
  }

  return { used, mediaUsage };
}

const patches = [
  {
    file: "app/(root)/video/[id]/page.tsx",
    replacements: [
      ['export const dynamic = "force-dynamic";', 'export const dynamic = "force-static";'],
      ["export const dynamicParams = true;", "export const dynamicParams = false;"],
      ["return [];", `return ${JSON.stringify(getStaticVideoParams())};`],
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
const uploadExtensionsByMimeType = {
  "audio/aac": ".aac",
  "audio/flac": ".flac",
  "audio/mp4": ".m4a",
  "audio/mpeg": ".mp3",
  "audio/ogg": ".ogg",
  "audio/wav": ".wav",
  "image/avif": ".avif",
  "image/gif": ".gif",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
};

function assertStorageFilesAreCheckedOut(storageSource) {
  const pendingDirectories = [storageSource];
  while (pendingDirectories.length > 0) {
    const directory = pendingDirectories.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const filePath = join(directory, entry.name);
      if (entry.isDirectory()) {
        pendingDirectories.push(filePath);
        continue;
      }
      if (!entry.isFile() || statSync(filePath).size > 1024) continue;

      const contents = readFileSync(filePath, "utf8");
      if (contents.startsWith("version https://git-lfs.github.com/spec/v1")) {
        const relativePath = filePath.slice(storageSource.length + 1).split(/[\\/]/).join("/");
        throw new Error(
          `Git LFS file "${relativePath}" was not downloaded. Enable Git LFS checkout before preparing the Pages export.`,
        );
      }
    }
  }
}

function prepareStaticUploadUrls(storageSource, storageTarget, dbTarget) {
  const extensions = new Map();
  const register = (row) => {
    if (typeof row?.file_url !== "string" || !row.file_url.startsWith("/api/uploads/")) return;
    const relativePath = decodeURIComponent(row.file_url.slice("/api/uploads/".length));
    if (/[.][^\\/]+$/.test(relativePath)) return;

    const localPath = join(storageSource, relativePath);
    if (!existsSync(localPath)) return;
    const extension =
      (typeof row.file_name === "string" && /\.([a-z0-9]+)$/i.exec(row.file_name)?.[0]) ||
      uploadExtensionsByMimeType[String(row.mime_type || "").toLowerCase()] ||
      (relativePath.toLowerCase().startsWith("videos/") ? ".mp4" : relativePath.toLowerCase().startsWith("audios/") ? ".mp3" : "");

    if (extension) extensions.set(relativePath, extension);
  };

  for (const jsonFile of ["artist_media.json", "storage_items.json"]) {
    const filePath = join(dbTarget, jsonFile);
    if (!existsSync(filePath)) continue;
    const data = JSON.parse(readFileSync(filePath, "utf8"));
    for (const row of Array.isArray(data?.rows) ? data.rows : []) register(row);
  }

  for (const [relativePath, extension] of extensions) {
    const sourcePath = join(storageTarget, relativePath);
    const extendedPath = `${sourcePath}${extension}`;
    if (existsSync(sourcePath) && !existsSync(extendedPath)) renameSync(sourcePath, extendedPath);
  }

  for (const jsonFile of ["artist_media.json", "storage_items.json"]) {
    const filePath = join(dbTarget, jsonFile);
    if (!existsSync(filePath)) continue;
    const data = JSON.parse(readFileSync(filePath, "utf8"));
    for (const row of Array.isArray(data?.rows) ? data.rows : []) {
      if (typeof row?.file_url !== "string" || !row.file_url.startsWith("/api/uploads/")) continue;
      const relativePath = decodeURIComponent(row.file_url.slice("/api/uploads/".length));
      const extension = extensions.get(relativePath);
      if (extension) row.file_url += extension;
    }
    writeFileSync(filePath, JSON.stringify(data, null, 2));
  }
}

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
  const storageSource = join(root, "Storage");
  if (existsSync(storageSource)) assertStorageFilesAreCheckedOut(storageSource);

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
    rmSync(join(dbTarget, "activity_logs.json"), { force: true });
    writeFileSync(
      join(dbTarget, "storage_usage.json"),
      JSON.stringify({ rows: [getDirectoryUsage(storageSource)] }, null, 2),
    );
    console.log(`Copied database files to ${staticDbDir}`);
  }

  const storageTarget = join(root, "public", "api", "uploads");
  if (existsSync(storageSource)) {
    rmSync(storageTarget, { recursive: true, force: true });
    cpSync(storageSource, storageTarget, { recursive: true });
    prepareStaticUploadUrls(storageSource, storageTarget, dbTarget);
    console.log(`Copied uploads to public/api/uploads`);
  }

  console.log(`Prepared static export by excluding: ${excluded.join(", ")}`);
}
