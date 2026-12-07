import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(new URL("./prepare-static-export.mjs", import.meta.url));

test("static export fails clearly when storage contains a Git LFS pointer", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "nsu-static-lfs-"));
  try {
    mkdirSync(join(fixtureRoot, "db"), { recursive: true });
    mkdirSync(join(fixtureRoot, "Storage", "Audios"), { recursive: true });
    writeFileSync(join(fixtureRoot, "db", "artist_media.json"), JSON.stringify({ rows: [] }));
    writeFileSync(join(fixtureRoot, "db", "storage_items.json"), JSON.stringify({ rows: [] }));
    writeFileSync(
      join(fixtureRoot, "Storage", "Audios", "broken.mp3"),
      "version https://git-lfs.github.com/spec/v1\noid sha256:deadbeef\nsize 1024\n",
    );

    const result = spawnSync(process.execPath, [scriptPath], {
      cwd: fixtureRoot,
      encoding: "utf8",
    });

    assert.ifError(result.error);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Git LFS file "Audios\/broken\.mp3" was not downloaded/);
    assert.match(result.stderr, /Enable Git LFS checkout/);
    assert.equal(existsSync(join(fixtureRoot, ".static-export-source")), false);
    assert.equal(existsSync(join(fixtureRoot, "public", "db")), false);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("static export records the size of packaged uploads", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "nsu-static-usage-"));
  try {
    mkdirSync(join(fixtureRoot, "db"), { recursive: true });
    mkdirSync(join(fixtureRoot, "Storage", "Pic"), { recursive: true });
    mkdirSync(join(fixtureRoot, "Storage", "Audios"), { recursive: true });
    mkdirSync(join(fixtureRoot, "Storage", "videos"), { recursive: true });
    writeFileSync(join(fixtureRoot, "db", "artist_media.json"), JSON.stringify({ rows: [] }));
    writeFileSync(join(fixtureRoot, "db", "storage_items.json"), JSON.stringify({ rows: [] }));
    writeFileSync(join(fixtureRoot, "Storage", "Pic", "sample.jpg"), "test-image");
    writeFileSync(join(fixtureRoot, "Storage", "Audios", "sample.mp3"), "audio");
    writeFileSync(join(fixtureRoot, "Storage", "videos", "sample.mp4"), "video-data");

    const result = spawnSync(process.execPath, [scriptPath], {
      cwd: fixtureRoot,
      encoding: "utf8",
    });

    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    const usage = JSON.parse(readFileSync(join(fixtureRoot, "public", "db", "storage_usage.json"), "utf8"));
    assert.deepEqual(usage.rows, [{
      used: 25,
      mediaUsage: { audios: 5, videos: 10, pictures: 10 },
    }]);
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});
