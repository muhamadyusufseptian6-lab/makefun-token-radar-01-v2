// Launch Radar v3 — entrypoint (Node 22, standard library only).
//
// Reads the sealed snapshot, builds the ranked board with lib/model.ts,
// writes board.json + data.js, copies dashboard/ and screenshots/ into the
// output directory, and writes dossier.json with the kit's vendored library.
//
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|dir>
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const root = fileURLToPath(new URL('.', import.meta.url));

function flag(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) return process.argv[i + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function fail(message: string): never {
  process.stderr.write(`launch-radar-v3: ${message}\n`);
  process.exit(1);
}

const inputArg = flag('input', '/input');
const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  fail(`no snapshot at ${snapshotPath} — pass --input <snapshot.json|directory>`);
}
const outDir = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const problem = boardIssue(board, snapshot);
if (problem !== null) fail(`board refused by the gate shape: ${problem}`);

mkdirSync(outDir, { recursive: true });
mkdirSync(join(outDir, 'dashboard'), { recursive: true });
mkdirSync(join(outDir, 'screenshots'), { recursive: true });

writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const src = join(from, name);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, join(to, name));
    names.push(name);
  }
  return names;
}

const dashboardFiles = copyDir(join(root, 'dashboard'), join(outDir, 'dashboard'));
const shots = copyDir(join(root, 'screenshots'), join(outDir, 'screenshots'));
if (shots.length < 3 || shots.length > 4) {
  fail(`screenshots/ holds ${shots.length} images — hand in 3 or 4`);
}
const badName = shots.find((n) => !/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(n));
if (badName !== undefined) fail(`screenshots/${badName} is not a plain dossier image name`);

writeFileSync(
  join(outDir, 'dossier.json'),
  buildDossier(outDir, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const m = radar.model;
process.stdout.write(
  `launch-radar-v3: ${radar.totals.protocols} protocols in, ${radar.totals.watchlist} on the watchlist, ` +
    `${board.length} rows ranked (${radar.verdictCounts.farm} farm / ${radar.verdictCounts.thin} thin / ${radar.verdictCounts.skip} skip), ` +
    `${radar.totals.live} live set aside, ${radar.totals.excluded} excluded\n` +
    `launch-radar-v3: fit log(mcap) = ${m.curveA.toFixed(3)} + ${m.curveB.toFixed(3)} log(TVL), R2 ${m.r2.toFixed(3)}, ` +
    `LOO median log error ${m.loo.medianLogErr.toFixed(3)} (${(m.loo.within2x * 100).toFixed(1)}% within 2x), ` +
    `walk-forward ${m.walkForward.medianLogErr.toFixed(3)}, flat baseline ${m.flatBaseline.medianLogErr.toFixed(3)}\n` +
    `launch-radar-v3: wrote board.json, data.js, dashboard/ (${dashboardFiles.length} files), ` +
    `screenshots/ (${shots.length} images), dossier.json\n`,
);
