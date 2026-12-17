import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, getGitCommitHash } from '../../step1/common.mjs';

const OUT_DIR = path.join(REPO_ROOT, 'benchmarks/results/paper_upgrades/network_crossover');
const BOOTSTRAP_B = 5000;
const SEED = 20261217;
const EXP_A_SPEEDS = [0.5, 1.6, 5, 10, 15, 25, 50, 100];

function parseCsv(filePath) {
  const lines = fs.readFileSync(filePath, 'utf8').trim().split(/\r?\n/);
  const headers = lines[0].split(',');
  return lines.slice(1).map((line) => {
    const vals = line.split(',');
    const o = {};
    headers.forEach((h, i) => { o[h] = vals[i] ?? ''; });
    return o;
  });
}

function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function quantileSorted(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function interpolateCrossover(tClientMs, expAPoints) {
  const sorted = [...expAPoints].sort((a, b) => a.upMbps - b.upMbps);
  if (sorted[sorted.length - 1].ms >= tClientMs) return null;
  if (sorted[0].ms < tClientMs) return null;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (a.ms >= tClientMs && b.ms <= tClientMs) {
      const invA = 1 / a.upMbps;
      const invB = 1 / b.upMbps;
      const frac = a.ms === b.ms ? 0.5 : (tClientMs - a.ms) / (b.ms - a.ms);
      return 1 / (invA + frac * (invB - invA));
    }
  }
  return null;
}

function main() {
  const raw = parseCsv(path.join(OUT_DIR, 'crossover_raw_runs.csv'));
  const cross = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'crossover_results.json'), 'utf8'));
  const tNet40 = cross.analyticalCalibration.tNetworkAt40ms;

  const out = {
    generatedAt: new Date().toISOString(),
    gitCommit: getGitCommitHash(),
    bootstrapIterations: BOOTSTRAP_B,
    bootstrapSeed: SEED,
    note: 'Her belge için N=5 bağımsız ölçüm turu iadeli örneklenerek ölçülen geçiş eşiği (1/B interpolasyonu) ve analitik M1 B_critical için %95 bootstrap güven aralıkları hesaplanmıştır.',
    workloads: {},
  };

  for (const w of cross.workloads) {
    const wRows = raw.filter((r) => r.workloadId === w.id);
    const clientVals = wRows.filter((r) => r.mode === 'wasmdoc_client').map((r) => Number(r.totalMs));
    const bySpeed = new Map();
    for (const sp of EXP_A_SPEEDS) {
      const pid = `P${EXP_A_SPEEDS.indexOf(sp) + 1}_${sp}Mbps`;
      const pRows = wRows.filter((r) => r.profileId === pid);
      bySpeed.set(sp, {
        totals: pRows.map((r) => Number(r.totalMs)),
        natives: pRows.map((r) => Number(r.serverComputeMs)),
      });
    }
    const allNatives = wRows.filter((r) => r.mode === 'http_native_hybrid').map((r) => Number(r.serverComputeMs));

    const rng = createRng(SEED);
    const measSamples = [];
    const m1Samples = [];
    const nClient = clientVals.length;
    const nNat = allNatives.length;

    for (let b = 0; b < BOOTSTRAP_B; b += 1) {
      const cPick = Array.from({ length: nClient }, () => clientVals[Math.floor(rng() * nClient)]);
      const cMed = median(cPick);

      const expAPts = EXP_A_SPEEDS.map((sp) => {
        const arr = bySpeed.get(sp).totals;
        const pick = Array.from({ length: arr.length }, () => arr[Math.floor(rng() * arr.length)]);
        return { upMbps: sp, ms: median(pick) };
      });
      const mCross = interpolateCrossover(cMed, expAPts);
      if (mCross !== null) measSamples.push(mCross);

      const nPick = Array.from({ length: nNat }, () => allNatives[Math.floor(rng() * nNat)]);
      const nMed = median(nPick);
      const tDownMs = ((8 * w.serverOutputBytes) / (100 * 1e6)) * 1000;
      const denomSec = (cMed - nMed - tDownMs - tNet40) / 1000;
      if (denomSec > 0) {
        m1Samples.push(((8 * w.inputBytes) / denomSec) / 1e6);
      }
    }

    measSamples.sort((a, b) => a - b);
    m1Samples.sort((a, b) => a - b);

    out.workloads[w.id] = {
      role: w.role,
      measuredCrossoverMbps: w.measuredCrossoverExpA.mbps,
      measuredCi95:
        measSamples.length >= BOOTSTRAP_B * 0.9
          ? [Number(quantileSorted(measSamples, 0.025).toFixed(2)), Number(quantileSorted(measSamples, 0.975).toFixed(2))]
          : null,
      m1TheoryMbps: w.analyticalModel.m1_calibrated.bCritical.mbps,
      m1Ci95:
        m1Samples.length >= BOOTSTRAP_B * 0.9
          ? [Number(quantileSorted(m1Samples, 0.025).toFixed(2)), Number(quantileSorted(m1Samples, 0.975).toFixed(2))]
          : null,
      clientAlwaysFasterUpTo100Mbps: w.measuredCrossoverExpA.mbps === null,
    };
  }

  const outPath = path.join(OUT_DIR, 'crossover_bootstrap_ci.json');
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8');
  console.log('Crossover bootstrap CIs ->', outPath);
  for (const [id, v] of Object.entries(out.workloads)) {
    if (v.measuredCrossoverMbps !== null) {
      console.log(`  ${id}: Meas=${v.measuredCrossoverMbps} [${v.measuredCi95}] | M1=${v.m1TheoryMbps} [${v.m1Ci95}]`);
    }
  }
}

main();
