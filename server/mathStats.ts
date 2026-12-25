/**
 * Pure TypeScript math, linear algebra (Householder QR OLS, symmetric Jacobi eigen),
 * and statistical distributions for PCA monitoring, SPC, Regression, DOE/RSM, and FDD ML.
 */

import { ValidationError } from './errors.ts';

export class SeededRandom {
  private state: number;
  private spare: number | null = null;

  constructor(seed = 42) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  nextInt(maxExclusive: number): number {
    return Math.floor(this.next() * maxExclusive);
  }

  normal(mean = 0, std = 1): number {
    if (std <= 0) return mean;
    if (this.spare !== null) {
      const val = this.spare;
      this.spare = null;
      return mean + std * val;
    }
    let u = 0;
    let v = 0;
    while (u <= 1e-12) u = this.next();
    while (v <= 1e-12) v = this.next();
    const mag = Math.sqrt(-2.0 * Math.log(u));
    const z0 = mag * Math.cos(2.0 * Math.PI * v);
    const z1 = mag * Math.sin(2.0 * Math.PI * v);
    this.spare = z1;
    return mean + std * z0;
  }

  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.nextInt(i + 1);
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }
}

export function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function quantileSorted(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

/**
 * Acklam's inverse normal CDF approximation (accuracy < 1.15e-9).
 */
export function normInv(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return 0;

  const a1 = -3.969683028665376e1;
  const a2 = 2.209460984245205e2;
  const a3 = -2.759285104469687e2;
  const a4 = 1.383577518672690e2;
  const a5 = -3.066479806614716e1;
  const a6 = 2.506628277459239;

  const b1 = -5.447609879822406e1;
  const b2 = 1.615858368580409e2;
  const b3 = -1.556989798598866e2;
  const b4 = 6.680131188771972e1;
  const b5 = -1.328068155288572e1;

  const c1 = -7.784894002430293e-3;
  const c2 = -3.223964580411365e-1;
  const c3 = -2.400758277161838;
  const c4 = -2.549732539343734;
  const c5 = 4.374664141464968;
  const c6 = 2.938163982698783;

  const d1 = 7.784695709041462e-3;
  const d2 = 3.224671290700398e-1;
  const d3 = 2.445134137142996;
  const d4 = 3.754408661907416;

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
      ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a1 * r + a2) * r + a3) * r + a4) * r + a5) * r + a6) * q) /
      (((((b1 * r + b2) * r + b3) * r + b4) * r + b5) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return (
    -(((((c1 * q + c2) * q + c3) * q + c4) * q + c5) * q + c6) /
    ((((d1 * q + d2) * q + d3) * q + d4) * q + 1)
  );
}

function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  z -= 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) {
    x += p[i] / (z + i);
  }
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

function betacf(a: number, b: number, x: number): number {
  const MAXIT = 250;
  const EPS = 1e-14;
  const FPMIN = 1e-300;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function regIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x)
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/**
 * High-precision inverse regularized incomplete beta function using relative-tolerance
 * bisection so extreme tails (e.g., tCritical(1e-6, 1) where x ~ 2.47e-12) remain accurate.
 */
function regIncompleteBetaInv(p: number, a: number, b: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 180; i++) {
    const mid = 0.5 * (lo + hi);
    if (mid === lo || mid === hi) break;
    const val = regIncompleteBeta(mid, a, b);
    if (val < p) lo = mid;
    else hi = mid;
    if (hi - lo <= 1e-14 * Math.max(mid, 1e-300)) break;
  }
  return 0.5 * (lo + hi);
}

/**
 * Inverse CDF (quantile) of the F-distribution F(d1, d2).
 */
export function fInv(p: number, d1: number, d2: number): number {
  const x = regIncompleteBetaInv(p, d1 / 2, d2 / 2);
  if (x >= 1) return Infinity;
  return (d2 * x) / (d1 * (1 - x));
}

/**
 * Exact symmetric matrix eigendecomposition using cyclic threshold Jacobi rotations.
 * Uses Frobenius-scale-relative convergence tolerance so tiny (1e-16) and large (1e12)
 * matrices converge reliably in O(n^3) without silent non-convergence.
 * Returns exact eigenvalues sorted descending (without clamping genuine negative eigenvalues)
 * and corresponding row-major eigenvectors (k x p).
 */
export function jacobiEigenSymmetric(matrix: number[][]): {
  eigenvalues: number[];
  eigenvectors: number[][];
} {
  const n = matrix.length;
  if (n === 0) return { eigenvalues: [], eigenvectors: [] };
  if (n === 1) return { eigenvalues: [matrix[0][0]], eigenvectors: [[1]] };

  const A = matrix.map((row) => row.slice());
  const V: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))
  );

  let frobSq = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      frobSq += A[i][j] * A[i][j];
    }
  }
  const frobNorm = Math.sqrt(frobSq);
  if (!Number.isFinite(frobNorm)) {
    throw new ValidationError('Matrix contains non-finite values and cannot be eigendecomposed.');
  }
  if (frobNorm === 0) {
    return {
      eigenvalues: new Array<number>(n).fill(0),
      eigenvectors: V,
    };
  }

  const tol = 1e-14 * frobNorm;
  const maxSweeps = 100;
  let maxOff = Infinity;

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    maxOff = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const absVal = Math.abs(A[i][j]);
        if (absVal > maxOff) maxOff = absVal;
      }
    }
    if (maxOff <= tol) break;

    // Threshold skipping on first 3 sweeps accelerates convergence for large n
    const thresh = sweep < 3 ? (0.2 * maxOff) / (n * n) : 0;

    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = A[p][q];
        const absApq = Math.abs(apq);
        if (absApq <= thresh || absApq <= tol * 0.1) continue;

        const app = A[p][p];
        const aqq = A[q][q];
        const tau = (aqq - app) / (2 * apq);
        const t =
          tau >= 0
            ? 1 / (tau + Math.sqrt(1 + tau * tau))
            : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        A[p][p] = app - t * apq;
        A[q][q] = aqq + t * apq;
        A[p][q] = 0;
        A[q][p] = 0;

        for (let r = 0; r < n; r++) {
          if (r !== p && r !== q) {
            const arp = A[r][p];
            const arq = A[r][q];
            A[r][p] = c * arp - s * arq;
            A[p][r] = A[r][p];
            A[r][q] = s * arp + c * arq;
            A[q][r] = A[r][q];
          }
        }

        for (let r = 0; r < n; r++) {
          const vrp = V[r][p];
          const vrq = V[r][q];
          V[r][p] = c * vrp - s * vrq;
          V[r][q] = s * vrp + c * vrq;
        }
      }
    }
  }

  if (maxOff > 1e-6 * frobNorm) {
    throw new ValidationError(
      `Symmetric eigendecomposition failed to converge within ${maxSweeps} sweeps (residual ${(maxOff / frobNorm).toExponential(2)}).`
    );
  }

  const pairs = Array.from({ length: n }, (_, i) => ({
    val: A[i][i],
    vec: Array.from({ length: n }, (__, r) => V[r][i]),
  })).sort((a, b) => b.val - a.val);

  return {
    eigenvalues: pairs.map((item) => item.val),
    eigenvectors: pairs.map((item) => item.vec),
  };
}

/**
 * Complementary error function erfc(x) via W. J. Cody's (1969) rational Chebyshev
 * approximation (relative accuracy ~1e-15 across all real x, including extreme tails).
 */
export function erfc(x: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 0 : 2;
  const ax = Math.abs(x);

  if (ax <= 0.46875) {
    return 1 - erf(x);
  }

  let res: number;
  if (ax <= 4.0) {
    const c = [
      5.64188496988670089e-1,
      8.88314979438837594e0,
      6.61191906371416295e1,
      2.98635138197400131e2,
      8.81952221241769090e2,
      1.71204761263407058e3,
      2.05107837782607147e3,
      1.23033935479799725e3,
      2.15311535474403846e-8,
    ];
    const d = [
      1.57449261107098347e1,
      1.17693950891312499e2,
      5.37181101862009858e2,
      1.62138957456669019e3,
      3.29079923573345963e3,
      4.36261909014324716e3,
      3.43936767414372164e3,
      1.23033935480374942e3,
    ];
    let xnum = c[8] * ax;
    let xden = ax;
    for (let i = 0; i < 7; i++) {
      xnum = (xnum + c[i]) * ax;
      xden = (xden + d[i]) * ax;
    }
    res = (xnum + c[7]) / (xden + d[7]);
    const y = Math.floor(ax * 16) / 16;
    const del = (ax - y) * (ax + y);
    res *= Math.exp(-y * y) * Math.exp(-del);
  } else if (ax <= 26.543) {
    const p = [
      3.05326634961232344e-1,
      3.60344899949804439e-1,
      1.25781726111229246e-1,
      1.60837851487422766e-2,
      6.58749161529837803e-4,
      1.63153871373020978e-2,
    ];
    const q = [
      2.56852019228982242e0,
      1.87295284992346047e0,
      5.27905102951428412e-1,
      6.05183413124413191e-2,
      2.33520497626869185e-3,
    ];
    const ysq = 1 / (ax * ax);
    let xnum = p[5] * ysq;
    let xden = ysq;
    for (let i = 0; i < 4; i++) {
      xnum = (xnum + p[i]) * ysq;
      xden = (xden + q[i]) * ysq;
    }
    res = (ysq * (xnum + p[4])) / (xden + q[4]);
    res = (0.56418958354775628695 - res) / ax;
    const y = Math.floor(ax * 16) / 16;
    const del = (ax - y) * (ax + y);
    res *= Math.exp(-y * y) * Math.exp(-del);
  } else {
    res = 0;
  }

  return x < 0 ? 2 - res : res;
}

/**
 * Error function erf(x) via W. J. Cody's (1969) rational Chebyshev approximation (~1e-15 accuracy).
 */
export function erf(x: number): number {
  if (!Number.isFinite(x)) return x > 0 ? 1 : -1;
  const ax = Math.abs(x);
  if (ax <= 0.46875) {
    const a = [
      3.16112374387056560e0,
      1.13864154151050156e2,
      3.77485237685302021e2,
      3.20937758913846947e3,
      1.85777706184603153e-1,
    ];
    const b = [
      2.36012909523441209e1,
      2.44024637934444173e2,
      1.28261652607737228e3,
      2.84423683343917062e3,
    ];
    const ysq = ax * ax;
    let xnum = a[4] * ysq;
    let xden = ysq;
    for (let i = 0; i < 3; i++) {
      xnum = (xnum + a[i]) * ysq;
      xden = (xden + b[i]) * ysq;
    }
    return (x * (xnum + a[3])) / (xden + b[3]);
  }
  const res = 1 - erfc(ax);
  return x < 0 ? -res : res;
}

/**
 * Standard normal CDF Φ(z) via high-precision erfc (~1e-15 accuracy).
 */
export function normCdf(z: number): number {
  if (!Number.isFinite(z)) return z > 0 ? 1 : 0;
  return 0.5 * erfc(-z / Math.SQRT2);
}

/**
 * Standard normal survival function 1 - Φ(z) = P(Z > z) without cancellation in extreme upper tails.
 */
export function normSf(z: number): number {
  if (!Number.isFinite(z)) return z > 0 ? 0 : 1;
  return 0.5 * erfc(z / Math.SQRT2);
}

/**
 * Two-tailed p-value for Student's t-distribution with df degrees of freedom.
 */
export function tTwoTailedPValue(tStat: number, df: number): number {
  if (df <= 0 || !Number.isFinite(tStat)) return 1;
  const x = df / (df + tStat * tStat);
  return Math.max(0, Math.min(1, regIncompleteBeta(x, df / 2, 0.5)));
}

/**
 * Two-tailed critical t value t_{1 - alpha/2, df} (e.g. alpha=0.05 -> 97.5% quantile).
 */
export function tCritical(alpha: number, df: number): number {
  if (df <= 0) return 1.96;
  const x = regIncompleteBetaInv(alpha, df / 2, 0.5);
  if (x <= 0) return Infinity;
  return Math.sqrt((df * (1 - x)) / x);
}

/**
 * Upper-tail p-value P(F >= fStat) for F(d1, d2).
 */
export function fUpperPValue(fStat: number, d1: number, d2: number): number {
  if (d1 <= 0 || d2 <= 0 || !Number.isFinite(fStat) || fStat <= 0) return 1;
  const x = d2 / (d2 + d1 * fStat);
  return Math.max(0, Math.min(1, regIncompleteBeta(x, d2 / 2, d1 / 2)));
}

function gammaSeriesP(a: number, x: number): number {
  const MAXIT = 300;
  const EPS = 1e-14;
  if (x <= 0) return 0;
  let ap = a;
  let sum = 1 / a;
  let del = sum;
  for (let n = 1; n <= MAXIT; n++) {
    ap += 1;
    del *= x / ap;
    sum += del;
    if (Math.abs(del) < Math.abs(sum) * EPS) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
}

function gammaContinuedFractionQ(a: number, x: number): number {
  const MAXIT = 300;
  const EPS = 1e-14;
  const FPMIN = 1e-300;
  let b = x + 1 - a;
  let c = 1 / FPMIN;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= MAXIT; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
}

/**
 * Regularized lower incomplete gamma function P(a, x).
 */
export function regGammaP(a: number, x: number): number {
  if (a <= 0) return Number.NaN;
  if (x <= 0) return 0;
  if (x < a + 1) return Math.max(0, Math.min(1, gammaSeriesP(a, x)));
  return Math.max(0, Math.min(1, 1 - gammaContinuedFractionQ(a, x)));
}

/**
 * Regularized upper incomplete gamma function Q(a, x) = 1 - P(a, x).
 */
export function regGammaQ(a: number, x: number): number {
  if (a <= 0) return Number.NaN;
  if (x <= 0) return 1;
  if (x < a + 1) return Math.max(0, Math.min(1, 1 - gammaSeriesP(a, x)));
  return Math.max(0, Math.min(1, gammaContinuedFractionQ(a, x)));
}

/**
 * Upper-tail p-value P(Chi2 >= x) for chi-squared distribution with df degrees of freedom.
 */
export function chi2UpperPValue(x: number, df: number): number {
  if (df <= 0 || !Number.isFinite(x)) return 1;
  if (x <= 0) return 1;
  return regGammaQ(df / 2, x / 2);
}

/**
 * Inverse CDF (quantile) of the chi-squared distribution Chi2(df) at cumulative probability p.
 */
export function chi2Critical(p: number, df: number): number {
  if (df <= 0 || !Number.isFinite(p)) return Number.NaN;
  if (p <= 0) return 0;
  if (p >= 1) return Infinity;

  // Wilson-Hilferty initial estimate to bracket efficiently
  const z = normInv(p);
  const wh = df * Math.pow(Math.max(1e-4, 1 - 2 / (9 * df) + z * Math.sqrt(2 / (9 * df))), 3);
  let lo = 0;
  let hi = Math.max(wh * 2, df + 10 * Math.sqrt(2 * df), 1);
  while (regGammaP(df / 2, hi / 2) < p && hi < 1e12) {
    lo = hi;
    hi *= 2;
  }

  for (let i = 0; i < 160; i++) {
    const mid = 0.5 * (lo + hi);
    if (mid === lo || mid === hi) break;
    const cdf = regGammaP(df / 2, mid / 2);
    if (cdf < p) lo = mid;
    else hi = mid;
    if (hi - lo <= 1e-13 * Math.max(mid, 1)) break;
  }
  return 0.5 * (lo + hi);
}

/**
 * Invert an n x n matrix via Gauss-Jordan elimination with partial pivoting.
 * Throws ValidationError if the matrix is singular (relative pivot tolerance).
 */
export function invertMatrix(matrix: number[][], relativeTol = 1e-12): number[][] {
  const n = matrix.length;
  const aug: number[][] = Array.from({ length: n }, (_, i) => [
    ...matrix[i],
    ...Array.from({ length: n }, (__, j) => (i === j ? 1 : 0)),
  ]);

  let matrixScale = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      matrixScale = Math.max(matrixScale, Math.abs(matrix[i][j]));
    }
  }
  const minPivot = Math.max(matrixScale * relativeTol, 1e-30);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(aug[r][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivot = aug[col][col];
    if (!Number.isFinite(pivot) || Math.abs(pivot) < minPivot) {
      throw new ValidationError('Matrix is singular or rank-deficient.');
    }

    for (let j = 0; j < 2 * n; j++) {
      aug[col][j] /= pivot;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (factor === 0) continue;
      for (let j = 0; j < 2 * n; j++) {
        aug[r][j] -= factor * aug[col][j];
      }
    }
  }

  return aug.map((row) => row.slice(n));
}

export interface OlsQrResult {
  /** [intercept, beta_1, ..., beta_k] */
  beta: number[];
  /** Exact (Z^T Z)^{-1} where Z = [1, X], computed cancellation-free via R^{-1} and affine unscaling */
  XtXInv: number[][];
  /** Fitted values computed in centered-scaled coordinates (immune to large-offset cancellation) */
  fitted: number[];
  /** Residuals y_i - fitted_i */
  residuals: number[];
  /** Leverage hat diagonals h_ii = 1/n + ||R^{-T} x_s,i||^2 */
  hatDiag: number[];
  /** Condition ratio max|R_jj| / min|R_jj| of standardized predictors */
  conditionNumber: number;
  /** Exact prediction variance factor z^T (Z^T Z)^{-1} z for any new predictor vector x (length k) */
  predictVarianceFactor: (x: number[]) => number;
  /** Cancellation-free prediction for any new predictor vector x (length k) */
  predict: (x: number[]) => number;
}

/**
 * Numerically stable Ordinary Least Squares with Intercept via:
 *   1. Column centering & unit-norm standardization of predictors X (n x k)
 *   2. Thin Householder QR factorization of standardized centered X_s = Q R
 *   3. Relative rank-deficiency detection on R diagonal
 *   4. Exact affine unscaling for beta, (Z^T Z)^{-1}, fitted values, and leverages
 *
 * Immune to catastrophic cancellation on large-offset predictors (e.g. Unix timestamps 1.7e9 + i)
 * and false singularity on trace-scale predictors (e.g. 1e-7 mol/L).
 */
export function solveOlsQR(
  X: number[][],
  y: number[],
  rankTol = 1e-9
): OlsQrResult {
  const n = y.length;
  const k = X[0]?.length ?? 0;
  const p = k + 1;

  if (k < 1) {
    throw new ValidationError('At least 1 predictor column is required for OLS.');
  }
  if (n <= p) {
    throw new ValidationError(`Not enough observations (${n}) to fit ${p} parameters.`);
  }

  // 1. Center & compute column L2 norms
  let yMean = 0;
  for (let i = 0; i < n; i++) yMean += y[i];
  yMean /= n;
  const yc = new Float64Array(n);
  for (let i = 0; i < n; i++) yc[i] = y[i] - yMean;

  const means = new Float64Array(k);
  const scales = new Float64Array(k);
  for (let j = 0; j < k; j++) {
    let m = 0;
    for (let i = 0; i < n; i++) m += X[i][j];
    m /= n;
    means[j] = m;

    let ss = 0;
    for (let i = 0; i < n; i++) {
      const d = X[i][j] - m;
      ss += d * d;
    }
    const norm = Math.sqrt(ss);
    if (!Number.isFinite(norm) || norm <= 1e-14 * Math.max(Math.abs(m) * Math.sqrt(n), 1e-15)) {
      throw new ValidationError(
        `Predictor column #${j + 1} has near-zero variance and cannot be fitted in OLS.`
      );
    }
    scales[j] = norm;
  }

  // Standardized centered matrix Xs (n x k) stored column-major for fast Householder reflections
  const XsCols: Float64Array[] = Array.from({ length: k }, (_, j) => {
    const col = new Float64Array(n);
    const mj = means[j];
    const sj = scales[j];
    for (let i = 0; i < n; i++) {
      col[i] = (X[i][j] - mj) / sj;
    }
    return col;
  });

  // Working copies for in-place Householder QR
  const workCols = XsCols.map((c) => new Float64Array(c));
  const qty = new Float64Array(yc);

  // 2. Thin Householder QR
  for (let j = 0; j < k; j++) {
    const col = workCols[j];
    let normSq = 0;
    for (let i = j; i < n; i++) normSq += col[i] * col[i];
    const norm = Math.sqrt(normSq);
    if (!Number.isFinite(norm) || norm === 0) {
      throw new ValidationError('Predictors are linearly dependent (rank-deficient design matrix).');
    }

    const sign = col[j] >= 0 ? 1 : -1;
    const u0 = col[j] + sign * norm;
    const v = new Float64Array(n - j);
    v[0] = u0;
    let vNormSq = u0 * u0;
    for (let i = j + 1; i < n; i++) {
      v[i - j] = col[i];
      vNormSq += col[i] * col[i];
    }

    const betaH = 2 / vNormSq;
    // Set column j diagonal directly to -sign * norm and zeros below
    col[j] = -sign * norm;
    for (let i = j + 1; i < n; i++) col[i] = 0;

    // Reflect remaining columns j+1..k-1
    for (let c = j + 1; c < k; c++) {
      const target = workCols[c];
      let dot = 0;
      for (let i = j; i < n; i++) dot += v[i - j] * target[i];
      const factor = betaH * dot;
      for (let i = j; i < n; i++) target[i] -= factor * v[i - j];
    }

    // Reflect rhs qty
    let dotY = 0;
    for (let i = j; i < n; i++) dotY += v[i - j] * qty[i];
    const factorY = betaH * dotY;
    for (let i = j; i < n; i++) qty[i] -= factorY * v[i - j];
  }

  // Extract upper-triangular R (k x k)
  const R: number[][] = Array.from({ length: k }, (_, r) =>
    Array.from({ length: k }, (__, c) => (c >= r ? workCols[c][r] : 0))
  );

  // 3. Check relative conditioning of R
  let maxDiag = 0;
  let minDiag = Infinity;
  for (let j = 0; j < k; j++) {
    const d = Math.abs(R[j][j]);
    if (d > maxDiag) maxDiag = d;
    if (d < minDiag) minDiag = d;
  }
  if (!Number.isFinite(minDiag) || maxDiag <= 0 || minDiag <= rankTol * maxDiag) {
    throw new ValidationError(
      'Predictors are collinear or rank-deficient; remove redundant variables and retry.'
    );
  }
  const conditionNumber = maxDiag / minDiag;

  // Back-substitute R * gamma = qty[0..k-1]
  const gamma = new Float64Array(k);
  for (let i = k - 1; i >= 0; i--) {
    let sum = qty[i];
    for (let c = i + 1; c < k; c++) sum -= R[i][c] * gamma[c];
    gamma[i] = sum / R[i][i];
  }

  // Compute R^{-1} (upper triangular) via back-substitution R * RInv = I
  const RInv: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let col = 0; col < k; col++) {
    for (let row = col; row >= 0; row--) {
      let sum = row === col ? 1 : 0;
      for (let m = row + 1; m <= col; m++) {
        sum -= R[row][m] * RInv[m][col];
      }
      RInv[row][col] = sum / R[row][row];
    }
  }

  // 4. Unscale beta & compute cancellation-free (Z^T Z)^{-1}
  const beta = new Array<number>(p).fill(0);
  let meanDotBeta = 0;
  for (let j = 0; j < k; j++) {
    beta[j + 1] = gamma[j] / scales[j];
    meanDotBeta += beta[j + 1] * means[j];
  }
  beta[0] = yMean - meanDotBeta;

  // S_xx^{-1} = D^{-1} R^{-1} (R^{-1})^T D^{-1}
  const SxxInv: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let a = 0; a < k; a++) {
    for (let b = a; b < k; b++) {
      let dot = 0;
      const start = Math.max(a, b);
      for (let m = start; m < k; m++) {
        dot += RInv[a][m] * RInv[b][m];
      }
      const val = dot / (scales[a] * scales[b]);
      SxxInv[a][b] = val;
      SxxInv[b][a] = val;
    }
  }

  // Exact top-left (0,0) via ||R^{-T} (D^{-1} mu)||_2^2 + 1/n (strictly non-negative, zero cancellation)
  const dm = new Float64Array(k);
  for (let j = 0; j < k; j++) dm[j] = means[j] / scales[j];
  let quadMean = 0;
  for (let m = 0; m < k; m++) {
    let s = 0;
    for (let j = 0; j <= m; j++) s += RInv[j][m] * dm[j];
    quadMean += s * s;
  }

  const XtXInv: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  XtXInv[0][0] = 1 / n + quadMean;
  for (let j = 0; j < k; j++) {
    let sm = 0;
    for (let m = 0; m < k; m++) sm += SxxInv[j][m] * means[m];
    XtXInv[0][j + 1] = -sm;
    XtXInv[j + 1][0] = -sm;
    for (let l = 0; l < k; l++) {
      XtXInv[j + 1][l + 1] = SxxInv[j][l];
    }
  }

  // Fitted values, residuals, and hat diagonals in centered-scaled coordinates
  const fitted = new Array<number>(n);
  const residuals = new Array<number>(n);
  const hatDiag = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let yhat = yMean;
    for (let j = 0; j < k; j++) yhat += XsCols[j][i] * gamma[j];
    fitted[i] = yhat;
    residuals[i] = y[i] - yhat;

    // h_ii = 1/n + ||R^{-T} x_{s,i}||_2^2
    let hQuad = 0;
    for (let m = 0; m < k; m++) {
      let s = 0;
      for (let j = 0; j <= m; j++) s += RInv[j][m] * XsCols[j][i];
      hQuad += s * s;
    }
    hatDiag[i] = 1 / n + hQuad;
  }

  const predict = (x: number[]): number => {
    let yhat = yMean;
    for (let j = 0; j < k; j++) {
      yhat += ((x[j] - means[j]) / scales[j]) * gamma[j];
    }
    return yhat;
  };

  const predictVarianceFactor = (x: number[]): number => {
    const xs = new Float64Array(k);
    for (let j = 0; j < k; j++) xs[j] = (x[j] - means[j]) / scales[j];
    let q = 0;
    for (let m = 0; m < k; m++) {
      let s = 0;
      for (let j = 0; j <= m; j++) s += RInv[j][m] * xs[j];
      q += s * s;
    }
    return 1 / n + q;
  };

  return {
    beta,
    XtXInv,
    fitted,
    residuals,
    hatDiag,
    conditionNumber,
    predict,
    predictVarianceFactor,
  };
}

/**
 * Numerically stable Householder QR OLS WITHOUT an intercept column
 * (used for Scheffé canonical mixture models where sum_i x_i = 1 spans the constant).
 */
export function solveOlsNoInterceptQR(
  X: number[][],
  y: number[],
  rankTol = 1e-9
): OlsQrResult {
  const n = y.length;
  const p = X[0]?.length ?? 0;
  if (p < 1) {
    throw new ValidationError('No-intercept OLS requires at least 1 model term.');
  }
  if (n <= p) {
    throw new ValidationError(`Not enough observations (${n}) for ${p} model terms.`);
  }

  // Column-norm scaling for conditioning
  const scales = new Float64Array(p);
  const XsCols: Float64Array[] = Array.from({ length: p }, () => new Float64Array(n));
  for (let j = 0; j < p; j++) {
    let ss = 0;
    for (let i = 0; i < n; i++) {
      const v = X[i][j];
      ss += v * v;
    }
    const norm = Math.sqrt(ss);
    if (!Number.isFinite(norm) || norm <= 1e-15) {
      throw new ValidationError('Design matrix contains a zero-norm column.');
    }
    scales[j] = norm;
    const col = XsCols[j];
    for (let i = 0; i < n; i++) col[i] = X[i][j] / norm;
  }

  const workCols: Float64Array[] = XsCols.map((c) => c.slice());
  const qty = new Float64Array(n);
  for (let i = 0; i < n; i++) qty[i] = y[i];

  for (let j = 0; j < p; j++) {
    const col = workCols[j];
    let normSq = 0;
    for (let i = j; i < n; i++) normSq += col[i] * col[i];
    const norm = Math.sqrt(normSq);
    if (!Number.isFinite(norm) || norm === 0) {
      throw new ValidationError('Design matrix is linearly dependent (rank-deficient).');
    }
    const sign = col[j] >= 0 ? 1 : -1;
    const u0 = col[j] + sign * norm;
    const v = new Float64Array(n - j);
    v[0] = u0;
    let vNormSq = u0 * u0;
    for (let i = j + 1; i < n; i++) {
      v[i - j] = col[i];
      vNormSq += col[i] * col[i];
    }
    const betaH = 2 / vNormSq;
    col[j] = -sign * norm;
    for (let i = j + 1; i < n; i++) col[i] = 0;

    for (let c = j + 1; c < p; c++) {
      const target = workCols[c];
      let dot = 0;
      for (let i = j; i < n; i++) dot += v[i - j] * target[i];
      const factor = betaH * dot;
      for (let i = j; i < n; i++) target[i] -= factor * v[i - j];
    }

    let dotY = 0;
    for (let i = j; i < n; i++) dotY += v[i - j] * qty[i];
    const factorY = betaH * dotY;
    for (let i = j; i < n; i++) qty[i] -= factorY * v[i - j];
  }

  const R: number[][] = Array.from({ length: p }, (_, r) =>
    Array.from({ length: p }, (__, c) => (c >= r ? workCols[c][r] : 0))
  );

  let maxDiag = 0;
  let minDiag = Infinity;
  for (let j = 0; j < p; j++) {
    const d = Math.abs(R[j][j]);
    if (d > maxDiag) maxDiag = d;
    if (d < minDiag) minDiag = d;
  }
  if (!Number.isFinite(minDiag) || maxDiag <= 0 || minDiag <= rankTol * maxDiag) {
    throw new ValidationError('No-intercept design matrix is collinear or rank-deficient.');
  }
  const conditionNumber = maxDiag / minDiag;

  const gamma = new Float64Array(p);
  for (let i = p - 1; i >= 0; i--) {
    let sum = qty[i];
    for (let c = i + 1; c < p; c++) sum -= R[i][c] * gamma[c];
    gamma[i] = sum / R[i][i];
  }

  const RInv: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let col = 0; col < p; col++) {
    for (let row = col; row >= 0; row--) {
      let sum = row === col ? 1 : 0;
      for (let m = row + 1; m <= col; m++) sum -= R[row][m] * RInv[m][col];
      RInv[row][col] = sum / R[row][row];
    }
  }

  const beta = new Array<number>(p);
  for (let j = 0; j < p; j++) beta[j] = gamma[j] / scales[j];

  const XtXInv: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let a = 0; a < p; a++) {
    for (let b = a; b < p; b++) {
      let dot = 0;
      const start = Math.max(a, b);
      for (let m = start; m < p; m++) dot += RInv[a][m] * RInv[b][m];
      const val = dot / (scales[a] * scales[b]);
      XtXInv[a][b] = val;
      XtXInv[b][a] = val;
    }
  }

  const fitted = new Array<number>(n);
  const residuals = new Array<number>(n);
  const hatDiag = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let yhat = 0;
    for (let j = 0; j < p; j++) yhat += XsCols[j][i] * gamma[j];
    fitted[i] = yhat;
    residuals[i] = y[i] - yhat;

    let hQuad = 0;
    for (let m = 0; m < p; m++) {
      let s = 0;
      for (let j = 0; j <= m; j++) s += RInv[j][m] * XsCols[j][i];
      hQuad += s * s;
    }
    hatDiag[i] = hQuad;
  }

  const predict = (x: number[]): number => {
    let yhat = 0;
    for (let j = 0; j < p; j++) yhat += x[j] * beta[j];
    return yhat;
  };

  const predictVarianceFactor = (x: number[]): number => {
    const xs = new Float64Array(p);
    for (let j = 0; j < p; j++) xs[j] = x[j] / scales[j];
    let q = 0;
    for (let m = 0; m < p; m++) {
      let s = 0;
      for (let j = 0; j <= m; j++) s += RInv[j][m] * xs[j];
      q += s * s;
    }
    return q;
  };

  return {
    beta,
    XtXInv,
    fitted,
    residuals,
    hatDiag,
    conditionNumber,
    predict,
    predictVarianceFactor,
  };
}

/**
 * Exact unbiased standard deviation correction constant c4(n) = sqrt(2/(n-1)) * Gamma(n/2) / Gamma((n-1)/2)
 * for Xbar-S control charts (n >= 2).
 */
export function c4Constant(n: number): number {
  const nn = Math.max(2, Math.floor(n));
  return Math.sqrt(2 / (nn - 1)) * Math.exp(logGamma(nn / 2) - logGamma((nn - 1) / 2));
}

/**
 * Compute average ranks (1-based) with tie handling and tie-correction sum sum(t_i^3 - t_i)
 * for Mann-Whitney U, Kruskal-Wallis H, and Wilcoxon Signed-Rank tests.
 */
export function rankWithTies(values: number[]): { ranks: number[]; tieSum: number } {
  const n = values.length;
  const indexed = values.map((v, idx) => ({ v, idx })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(n);
  let tieSum = 0;
  let i = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && indexed[j].v === indexed[i].v) j++;
    const count = j - i;
    const avgRank = 0.5 * (i + 1 + j);
    for (let m = i; m < j; m++) {
      ranks[indexed[m].idx] = avgRank;
    }
    if (count > 1) {
      tieSum += count * count * count - count;
    }
    i = j;
  }
  return { ranks, tieSum };
}

// 16-point Gauss-Legendre nodes & weights on [-1, 1] for accurate numerical integration
const GL16_X = [
  -0.9894009349916499, -0.9445750230732326, -0.8656312023878318, -0.755404408355003,
  -0.6178762444026438, -0.4580167776572274, -0.2816035507792589, -0.0950125098376374,
   0.0950125098376374,  0.2816035507792589,  0.4580167776572274,  0.6178762444026438,
   0.755404408355003,   0.8656312023878318,  0.9445750230732326,  0.9894009349916499,
];
const GL16_W = [
  0.0271524594117541, 0.0622535239386479, 0.0951585116824928, 0.1246289712555339,
  0.1495959888165767, 0.1691565193950025, 0.1826034150449236, 0.1894506104550685,
  0.1894506104550685, 0.1826034150449236, 0.1691565193950025, 0.1495959888165767,
  0.1246289712555339, 0.0951585116824928, 0.0622535239386479, 0.0271524594117541,
];

function rangeCdfNormal(w: number, k: number): number {
  if (w <= 0) return 0;
  // P(Range of k i.i.d. N(0,1) <= w) = k * integral_{-inf}^{inf} phi(z) * (Phi(z+w) - Phi(z))^{k-1} dz
  // Split [-8, 8] into 4 sub-intervals with 16-pt Gauss-Legendre each (64 nodes total)
  const edges = [-8, -3, 0, 3, 8];
  const invSqrt2Pi = 0.3989422804014327;
  let total = 0;
  for (let seg = 0; seg < 4; seg++) {
    const a = edges[seg];
    const b = edges[seg + 1];
    const half = 0.5 * (b - a);
    const mid = 0.5 * (a + b);
    let segSum = 0;
    for (let i = 0; i < 16; i++) {
      const z = mid + half * GL16_X[i];
      const phi = invSqrt2Pi * Math.exp(-0.5 * z * z);
      const diff = Math.max(0, normCdf(z + w) - normCdf(z));
      segSum += GL16_W[i] * phi * Math.pow(diff, k - 1);
    }
    total += half * segSum;
  }
  return Math.max(0, Math.min(1, k * total));
}

/**
 * Upper-tail p-value P(Q_{k, df} >= q) for the Studentized Range distribution (Tukey HSD).
 * Integrates rangeCdfNormal(q * s, k) against the chi(df)/sqrt(df) density.
 */
export function studentizedRangePValue(q: number, k: number, df: number): number {
  if (!Number.isFinite(q) || q <= 0 || k < 2) return 1;
  if (df <= 0) return 1;
  if (df > 200) {
    return Math.max(0, Math.min(1, 1 - rangeCdfNormal(q, k)));
  }

  // Change of variable: s = sqrt(chi2 / df), density f(s) = 2 * (df/2)^(df/2) / Gamma(df/2) * s^(df-1) * exp(-df * s^2 / 2)
  const halfDf = 0.5 * df;
  const logConst = Math.log(2) + halfDf * Math.log(halfDf) - logGamma(halfDf);
  // Integrate s over [max(1e-4, 1 - 6/sqrt(2*df)), 1 + 6/sqrt(2*df)] across 3 segments
  const spread = 6.5 / Math.sqrt(Math.max(1, 2 * df));
  const lo = Math.max(1e-4, 1 - spread);
  const hi = 1 + spread + (df < 5 ? 2.5 : 0.4);
  const segs = 4;
  const step = (hi - lo) / segs;

  let cdf = 0;
  for (let seg = 0; seg < segs; seg++) {
    const a = lo + seg * step;
    const b = a + step;
    const half = 0.5 * (b - a);
    const mid = 0.5 * (a + b);
    let segSum = 0;
    for (let i = 0; i < 16; i++) {
      const s = mid + half * GL16_X[i];
      if (s <= 0) continue;
      const logDens = logConst + (df - 1) * Math.log(s) - halfDf * s * s;
      if (logDens < -60) continue;
      const dens = Math.exp(logDens);
      segSum += GL16_W[i] * dens * rangeCdfNormal(q * s, k);
    }
    cdf += half * segSum;
  }

  return Math.max(0, Math.min(1, 1 - cdf));
}

export function boxCoxTransformValue(x: number, lambda: number, shift = 0): number {
  const xs = x + shift;
  if (xs <= 0) return Number.NaN;
  if (Math.abs(lambda) < 1e-6) return Math.log(xs);
  return (Math.pow(xs, lambda) - 1) / lambda;
}

/**
 * Maximum Profile Log-Likelihood Box-Cox transformation estimator over lambda in [-3, 3].
 * Automatically applies a minimal positive shift if any observation <= 0.
 */
export function fitOptimalBoxCox(
  values: number[],
  minBound?: number | null
): {
  lambda: number;
  roundedLambda: number;
  shift: number;
  transformed: number[];
  logLikelihood: number;
} {
  const n = values.length;
  if (n < 5) {
    return { lambda: 1, roundedLambda: 1, shift: 0, transformed: [...values], logLikelihood: 0 };
  }
  let minVal = Infinity;
  for (const v of values) if (v < minVal) minVal = v;
  const effectiveMin =
    minBound !== undefined && minBound !== null && Number.isFinite(minBound)
      ? Math.min(minVal, minBound)
      : minVal;
  const shift = effectiveMin <= 0 ? Math.abs(effectiveMin) + 1.0 : 0;
  const shifted = values.map((v) => v + shift);
  const sumLog = shifted.reduce((s, v) => s + Math.log(v), 0);

  const profileLL = (lam: number): number => {
    const t = shifted.map((v) => (Math.abs(lam) < 1e-6 ? Math.log(v) : (Math.pow(v, lam) - 1) / lam));
    const mean = t.reduce((s, v) => s + v, 0) / n;
    let sse = 0;
    for (let i = 0; i < n; i++) {
      const d = t[i] - mean;
      sse += d * d;
    }
    const variance = Math.max(sse / n, 1e-18);
    return -0.5 * n * Math.log(variance) + (lam - 1) * sumLog;
  };

  // Coarse grid over [-3, 3] step 0.1
  let bestLam = 1;
  let bestLL = -Infinity;
  for (let lam = -3.0; lam <= 3.0001; lam += 0.1) {
    const ll = profileLL(lam);
    if (ll > bestLL) {
      bestLL = ll;
      bestLam = lam;
    }
  }

  // Golden-section refinement on [bestLam - 0.15, bestLam + 0.15]
  let a = Math.max(-3, bestLam - 0.15);
  let b = Math.min(3, bestLam + 0.15);
  const phi = 0.6180339887498949;
  for (let iter = 0; iter < 30; iter++) {
    const c = b - phi * (b - a);
    const d = a + phi * (b - a);
    if (profileLL(c) > profileLL(d)) {
      b = d;
    } else {
      a = c;
    }
  }
  const optLam = roundTo(0.5 * (a + b), 4);
  const optLL = roundTo(profileLL(optLam), 4);

  // Standard Minitab/JMP clean rounded lambda suggestion
  const standardLambdas = [-2, -1, -0.5, 0, 0.5, 1, 2];
  let roundedLambda = 1;
  let minDist = Infinity;
  for (const cand of standardLambdas) {
    const dist = Math.abs(optLam - cand);
    if (dist < minDist) {
      minDist = dist;
      roundedLambda = cand;
    }
  }

  const transformed = values.map((v) => boxCoxTransformValue(v, optLam, shift));
  return {
    lambda: optLam,
    roundedLambda,
    shift: roundTo(shift, 5),
    transformed,
    logLikelihood: optLL,
  };
}
