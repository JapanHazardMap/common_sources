// Workspace/publicRepos/JapanHazardMap/common_sources/products/download-msab-pd.mjs
/* global console, fetch */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

// # 1. SSD破損時など、全6リポジトリ分のローカルディレクトリ構造を完全自動復元
// node E:\MyWorkspaces\pnpmManagedWS\TopoProject\Workspace\publicRepos\JapanHazardMap\common_sources\products\download-msab-pd.mjs --restore --out "E:\MyWorkspaces\pnpmManagedWS\TopoProject\Workspace\publicRepos\JapanHazardMap"
// # 2. 特定の都道府県・フォーマット（例: 大阪府27・京都府26 の TopoJSON と GeoParquet）だけ一括ダウンロード
// node download-msab-pd.mjs --prefs 26,27 --formats topojson,parquet

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MANIFEST_URL = 'https://githubusercontent.com';

function parseArgs(argv) {
  const getVal = (flag) => {
    const idx = argv.indexOf(flag);
    return idx >= 0 ? argv[idx + 1] : null;
  };
  return {
    restore: argv.includes('--restore'),
    outDir: getVal('--out') || path.resolve(process.cwd(), 'MSAB_PD_downloads'),
    formats: (getVal('--formats') || 'pmtiles,topojson,parquet,gpkg,metadata')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    prefs: getVal('--prefs')
      ? getVal('--prefs')
          .split(',')
          .map((s) => s.trim().padStart(2, '0'))
          .filter((s) => /^\d{2}$/.test(s))
      : null,
    munis: getVal('--munis')
      ? new Set(
          getVal('--munis')
            .split(',')
            .map((s) => s.trim().padStart(5, '0'))
            .filter((s) => /^\d{5}$/.test(s)),
        )
      : null,
    concurrency: Math.max(1, Number(getVal('--concurrency') || 4)),
    manifestPath: getVal('--manifest') || path.join(__dirname, 'MSAB_PD_all_releases.json'),
  };
}

async function loadManifest(manifestPath) {
  if (fsSync.existsSync(manifestPath)) {
    return JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  }
  console.log(`Fetching manifest from ${DEFAULT_MANIFEST_URL} ...`);
  const res = await fetch(DEFAULT_MANIFEST_URL);
  if (!res.ok) throw new Error(`Failed to fetch manifest: HTTP ${res.status}`);
  return res.json();
}

function resolveTargetFilePath(repoName, fileName, { restore, outDir }) {
  const m = fileName.match(/^MSAB_PD_(\d{2})\d{3}\./);
  const prefCode = m ? m[1] : '00';
  if (restore) {
    return repoName === 'MSAB_PD_raw_metadata'
      ? path.join(outDir, repoName, prefCode, fileName)
      : path.join(outDir, repoName, 'full', prefCode, fileName);
  }
  const fmt = repoName.replace(/^MSAB_PD_raw_/, '').replace(/_(east|west)_japan$/, '');
  return path.join(outDir, fmt, prefCode, fileName);
}

async function downloadFileWithRetry(url, destPath, retries = 3) {
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const tmp = `${destPath}.part`;
      await fs.writeFile(tmp, buf);
      await fs.rename(tmp, destPath);
      return;
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifest = await loadManifest(opts.manifestPath);
  const tasks = [];

  for (const [repoName, releases] of Object.entries(manifest)) {
    const fmt = repoName.replace(/^MSAB_PD_raw_/, '').replace(/_(east|west)_japan$/, '');
    if (!opts.formats.includes(fmt)) continue;

    for (const [fileName, info] of Object.entries(releases || {})) {
      const m = fileName.match(/^MSAB_PD_((\d{2})\d{3})\./);
      const muniCode = m ? m[1] : null;
      const prefCode = m ? m[2] : null;
      if (opts.munis && muniCode && !opts.munis.has(muniCode)) continue;
      if (opts.prefs && prefCode && !opts.prefs.includes(prefCode)) continue;

      const destPath = resolveTargetFilePath(repoName, fileName, opts);
      tasks.push({ repoName, fileName, url: info.url, bytes: info.bytes || 0, destPath });
    }
  }

  console.log(`Target files: ${tasks.length} (restore=${opts.restore}, outDir=${opts.outDir})`);
  let cursor = 0;
  let downloaded = 0;
  let skipped = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= tasks.length) break;
      const t = tasks[idx];
      const existing = await fs.stat(t.destPath).catch(() => null);
      if (existing && (!t.bytes || existing.size === t.bytes)) {
        skipped++;
        continue;
      }
      await downloadFileWithRetry(t.url, t.destPath);
      downloaded++;
      if ((downloaded + skipped) % 100 === 0 || downloaded + skipped === tasks.length) {
        console.log(
          `Progress: ${downloaded + skipped}/${tasks.length} (downloaded=${downloaded}, skipped=${skipped})`,
        );
      }
    }
  }

  await Promise.all(Array.from({ length: opts.concurrency }, () => worker()));
  console.log(`COMPLETE: downloaded=${downloaded}, skipped=${skipped}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
