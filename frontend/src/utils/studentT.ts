/**
 * Exact two-tailed 95% Student's t critical value t_{0.975, df} for small-sample
 * confidence intervals (Mean ± t_{0.975, n-1} * s / sqrt(n)).
 *
 * Uses exact scipy.stats.t.ppf(0.975, df) values for df = 1..30 and the
 * 4-term Cornish–Fisher asymptotic expansion (relative error < 1e-6) for df > 30.
 */

const T_975_TABLE: readonly number[] = [
  0, // unused index 0
  12.7062047364, // df = 1
  4.3026527299,  // df = 2
  3.1824463053,  // df = 3
  2.7764451052,  // df = 4
  2.5705818366,  // df = 5
  2.4469118488,  // df = 6
  2.3646242510,  // df = 7
  2.3060041350,  // df = 8
  2.2621571627,  // df = 9
  2.2281388520,  // df = 10
  2.2009851601,  // df = 11
  2.1788128297,  // df = 12
  2.1603686565,  // df = 13
  2.1447866879,  // df = 14
  2.1314495456,  // df = 15
  2.1199052992,  // df = 16
  2.1098155778,  // df = 17
  2.1009220402,  // df = 18
  2.0930240544,  // df = 19
  2.0859634473,  // df = 20
  2.0796138447,  // df = 21
  2.0738730679,  // df = 22
  2.0686576104,  // df = 23
  2.0638985616,  // df = 24
  2.0595385528,  // df = 25
  2.0555294386,  // df = 26
  2.0518305165,  // df = 27
  2.0484071418,  // df = 28
  2.0452296421,  // df = 29
  2.0422724563,  // df = 30
];

const Z_975 = 1.959963984540054;

export function tCritical95(df: number): number {
  if (!Number.isFinite(df) || df < 1) return 0;
  const k = Math.floor(df);
  if (k <= 30) {
    return T_975_TABLE[k];
  }
  const z = Z_975;
  const z3 = z ** 3;
  const z5 = z ** 5;
  const z7 = z ** 7;
  const z9 = z ** 9;
  const g1 = (z3 + z) / 4;
  const g2 = (5 * z5 + 16 * z3 + 3 * z) / 96;
  const g3 = (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / 384;
  const g4 = (79 * z9 + 776 * z7 + 1482 * z5 - 1920 * z3 - 945 * z) / 92160;
  return z + g1 / df + g2 / (df * df) + g3 / (df ** 3) + g4 / (df ** 4);
}
