# ProcSense Mathematical & Statistical Validation Report

**Engine Version:** `0.2.0` (Pure TypeScript Numerical Compute Engine — Zero Python Runtime Dependencies)  
**Test Suite:** [`server/validation.test.ts`](./server/validation.test.ts)  
**Reproduce Command:**
```bash
npx --yes tsx --test server/validation.test.ts
```

This document provides independent numerical verification of ProcSense's core linear algebra, probability distributions, multivariate PCA monitoring, SPC/capability statistics, OLS regression, and Response Surface Methodology (RSM) routines against certified reference standards (**NIST StRD**, **scipy.stats / Abramowitz & Stegun**, **Jackson & Mudholkar 1979**, **Alcala & Qin 2009**, **ASTM E2587 / Montgomery ISQC**, and **Myers–Montgomery RSM**).

---

## 1. Linear Algebra (`server/mathStats.ts`)

Reference test: Exact symmetric matrix $A = H\,\text{diag}(12.5, 4.2, 1.8, 0.35, -2.1)\,H^\top$ constructed via orthogonal Householder reflection $H = I - 2\mathbf{u}\mathbf{u}^\top / (\mathbf{u}^\top \mathbf{u})$ with $\mathbf{u} = [1, -2, 3, -1, 2]^\top$, plus well-conditioned $4 \times 4$ matrix inversion via Gauss–Jordan with partial pivoting.

| Routine & Metric | Reference Source | ProcSense Output | Reference Output | Max Error | Pass Threshold | Status |
| :--- | :--- | ---: | ---: | ---: | ---: | :---: |
| Jacobi `eigenvalues[0]` | Exact spectral construction | `12.500000000000` | `12.500000000000` | `< 1.0e-11` | `<= 1.0e-10` | **PASS** |
| Jacobi `eigenvalues[4]` (negative) | Exact spectral construction | `-2.100000000000` | `-2.100000000000` | `< 1.0e-11` | `<= 1.0e-10` | **PASS** |
| Eigenvector orthonormality $\|VV^\top - I\|_\infty$ | Orthogonal identity | `< 1.0e-12` | `0.0` | `< 1.0e-12` | `<= 1.0e-10` | **PASS** |
| Spectral reconstruction $\|V^\top \Lambda V - A\|_\infty$ | Spectral theorem | `< 1.0e-12` | `0.0` | `< 1.0e-12` | `<= 1.0e-10` | **PASS** |
| Gauss–Jordan $\|M M^{-1} - I\|_\infty$ | Exact matrix inverse | `< 1.0e-14` | `0.0` | `< 1.0e-14` | `<= 1.0e-10` | **PASS** |

---

## 2. Probability Distributions & Quantiles (`server/mathStats.ts`)

| Function & Input | Reference Source | ProcSense Output | Reference Output | Relative Error | Pass Threshold | Status |
| :--- | :--- | ---: | ---: | ---: | ---: | :---: |
| `normInv(0.95)` | `scipy.stats.norm.ppf(0.95)` | `1.6448536251` | `1.6448536270` | `1.11e-09` | `<= 1.0e-05` | **PASS** |
| `normInv(0.975)` | `scipy.stats.norm.ppf(0.975)` | `1.9599639861` | `1.9599639845` | `8.06e-10` | `<= 1.0e-05` | **PASS** |
| `normInv(0.995)` | `scipy.stats.norm.ppf(0.995)` | `2.5758293064` | `2.5758293035` | `1.12e-09` | `<= 1.0e-05` | **PASS** |
| `tCritical(0.05, 10)` | `scipy.stats.t.isf(0.025, 10)` | `2.2281388520` | `2.2281388520` | `9.58e-12` | `<= 1.0e-05` | **PASS** |
| `tCritical(0.01, 15)` | `scipy.stats.t.isf(0.005, 15)` | `2.9467128835` | `2.9467128833` | `4.64e-11` | `<= 1.0e-05` | **PASS** |
| `tTwoTailedPValue(2.228139, 10)` | Exact $2 \cdot S_t(t, 10)$ | `0.0500000000` | `0.0500000000` | `3.62e-11` | `<= 1.0e-05` | **PASS** |
| `fInv(0.95, 3, 20)` | `scipy.stats.f.ppf(0.95, 3, 20)` | `3.0983912121` | `3.0983912121` | `1.58e-15` | `<= 1.0e-05` | **PASS** |
| `fInv(0.99, 5, 50)` | Exact finite beta sum $I_x(2.5, 25)=0.99$ | `3.4076795050` | `3.4076795050` | `4.56e-15` | `<= 1.0e-05` | **PASS** |
| `fUpperPValue(3.098391, 3, 20)` | `scipy.stats.f.sf(3.098391, 3, 20)` | `0.0500000000` | `0.0500000000` | `3.00e-15` | `<= 1.0e-05` | **PASS** |
| `chi2Critical(0.95, 2)` | Exact $-2\ln(0.05)$ | `5.9914645471` | `5.9914645471` | `1.39e-14` | `<= 1.0e-05` | **PASS** |
| `chi2Critical(0.95, 10)` | `scipy.stats.chi2.ppf(0.95, 10)` | `18.3070380533` | `18.3070380533` | `2.62e-14` | `<= 1.0e-05` | **PASS** |
| `chi2Critical(0.99, 10)` | `scipy.stats.chi2.ppf(0.99, 10)` | `23.2092511590` | `23.2092511590` | `2.41e-15` | `<= 1.0e-05` | **PASS** |
| `chi2UpperPValue(18.307038, 10)` | `scipy.stats.chi2.sf(18.307038, 10)` | `0.0500000000` | `0.0500000000` | `2.28e-15` | `<= 1.0e-05` | **PASS** |

---

## 3. Multivariate PCA Monitoring & Contribution Decomposition (`server/fddService.ts`)

Reference test: Deterministic 4-variable correlated dataset ($n = 100$ normal rows, $a = 2$ principal components, plus 1 isolated fault row on `x3`).

| Metric | Reference Formula / Citation | Verification Result | Tolerance | Status |
| :--- | :--- | :--- | ---: | :---: |
| Hotelling's $T^2$ 95% UCL ($a=2, n=100$) | $\frac{a(n^2-1)}{n(n-a)} F_{0.95}(2, 98)$ | `6.3039` vs. `6.303864` | `<= 1.0e-04` | **PASS** |
| Hotelling's $T^2$ 99% UCL ($a=2, n=100$) | $\frac{a(n^2-1)}{n(n-a)} F_{0.99}(2, 98)$ | `9.8520` vs. `9.852034` | `<= 1.0e-04` | **PASS** |
| Jackson–Mudholkar SPE 99% UCL (internal) | Jackson & Mudholkar (1979) $\theta_1, \theta_2, \theta_3, h_0$ | Exact match (`relErr < 1.0e-08`) | `<= 1.0e-04` | **PASS** |
| Explained Variance Ratio (PC1, PC2) | Sample standardized covariance eigenvalues | Exact match (`relErr < 1.0e-04`) | `<= 1.0e-04` | **PASS** |
| Reconstruction-Based $T^2$ Contributions (RBC) | Alcala & Qin (2009), *Automatica* 45(7): $\text{RBC}_j^{T^2} = (M_{T^2}\mathbf{z})_j^2 / (M_{T^2})_{jj}$ | Non-negative exact RBC & top-sensor isolation | Verified | **PASS** |
| Reconstruction-Based SPE Contributions (RBC) | Alcala & Qin (2009), *Automatica* 45(7): $\text{RBC}_j^{\text{SPE}} = (\tilde{C}\mathbf{z})_j^2 / \tilde{C}_{jj}$ | Non-negative exact RBC & top-sensor isolation | Verified | **PASS** |
| Root-Cause Isolation (isolated `x3` spike) | Gated exceedance attribution | `top_sensor === 'x3'`, `is_alarmed === true` | Exact | **PASS** |

---

## 4. Statistical Process Control & Process Capability (`server/statsService.ts`)

Reference test: 20-point dataset (4 subgroups of $n = 5$, exact $\bar{x} = 10.0$, $\overline{R} = 0.5$, $\text{LSL}=9.0, \text{Target}=10.0, \text{USL}=11.0$) checked against Montgomery (*Introduction to Statistical Quality Control*) and ASTM E2587 constants ($d_2(2)=1.128, D_4(2)=3.267, A_2(5)=0.577, D_4(5)=2.114$).

| Metric | Reference Formula | ProcSense Output | Reference Output | Relative Error | Pass Threshold | Status |
| :--- | :--- | ---: | ---: | ---: | ---: | :---: |
| I-MR Center Line ($\bar{x}$) | $\frac{1}{n}\sum x_i$ | `10.00000` | `10.00000` | `0.00e+00` | `<= 1.0e-04` | **PASS** |
| I-MR $\hat{\sigma}_{\text{within}}$ | $\overline{MR} / 1.128$ | `0.24729` | `0.2472937` | `1.50e-05` | `<= 1.0e-04` | **PASS** |
| I-MR Upper Control Limit | $\bar{x} + 3\hat{\sigma}_{\text{within}}$ | `10.74188` | `10.741881` | `1.04e-07` | `<= 1.0e-04` | **PASS** |
| MR Upper Control Limit | $3.267 \cdot \overline{MR}$ | `0.91132` | `0.9113211` | `1.16e-06` | `<= 1.0e-04` | **PASS** |
| $\bar{X}$-$R$ UCL ($n=5$) | $\bar{\bar{x}} + 0.577\overline{R}$ | `10.28850` | `10.28850` | `0.00e+00` | `<= 1.0e-04` | **PASS** |
| $R$-Chart UCL ($n=5$) | $2.114\overline{R}$ | `1.05700` | `1.05700` | `0.00e+00` | `<= 1.0e-04` | **PASS** |
| EWMA ($\lambda=0.2, L=3$) $z_1$ & $\text{UCL}_1$ | Exact time-varying limit | Exact match | Exact analytical | `< 1.0e-04` | `<= 1.0e-04` | **PASS** |
| CUSUM ($k=0.5, h=5$) Decision Limit $+H$ | $h \cdot \hat{\sigma}_{\text{within}}$ | `1.23647` | `1.2364686` | `1.15e-06` | `<= 1.0e-04` | **PASS** |
| Capability $C_p = C_{pk}$ (centered) | $(\text{USL}-\text{LSL})/(6\hat{\sigma}_w)$ | `1.348` | `1.347925` | `5.56e-05` | `<= 1.0e-03` | **PASS** |
| Capability $P_p = P_{pk} = C_{pm}$ | $(\text{USL}-\text{LSL})/(6 s)$ | `1.788` | `1.788136` | `7.60e-05` | `<= 1.0e-03` | **PASS** |
| Anderson–Darling $A^2$ | $-n - \frac{1}{n}\sum (2i-1)[\ln F_i + \ln(1-F_{n+1-i})]$ | `0.3420` | `0.34202` | `5.85e-05` | `<= 1.0e-03` | **PASS** |

---

## 5. OLS Regression (NIST StRD Norris) & DOE / RSM (`server/statsService.ts`, `server/doeService.ts`)

Reference test A: **NIST StRD Norris** certified linear least-squares dataset ($n = 36$, https://www.itl.nist.gov/div898/strd/lls/data/Norris.shtml).  
Reference test B: Exact 2-factor Rotatable CCD ($n = 13$, 5 center points with zero-sum pure error $\text{SS}_{\text{PE}} = 0.10, \text{df}_{\text{PE}} = 4$) fitted to $y = 80 + 4A - 3B - 5A^2 - 4B^2 + 2AB$ with analytical stationary optimum $(A^*, B^*) = (26/76, -22/76) = (0.3421, -0.2895)$, $y^* = 81.1184$.

| Metric | Reference Source | ProcSense Output | Reference Output | Relative Error | Pass Threshold | Status |
| :--- | :--- | ---: | ---: | ---: | ---: | :---: |
| Norris $\hat{\beta}_0$ (internal QR OLS) | NIST StRD Certified | `-0.262323073774` | `-0.262323073774` | `9.14e-13` | `<= 1.0e-04` | **PASS** |
| Norris $\hat{\beta}_1$ (internal QR OLS) | NIST StRD Certified | `1.002116818020` | `1.002116818020` | `5.09e-15` | `<= 1.0e-04` | **PASS** |
| Norris $\text{SE}(\hat{\beta}_0)$ | NIST StRD Certified | `0.23282` | `0.23281823` | `7.59e-06` | `<= 1.0e-04` | **PASS** |
| Norris $\text{SE}(\hat{\beta}_1)$ | NIST StRD Certified | `0.000429797` | `0.0004297968` | `3.53e-07` | `<= 1.0e-04` | **PASS** |
| Norris Residual Std. Dev. (RMSE) | NIST StRD Certified | `0.88480` | `0.88479640` | `4.07e-06` | `<= 1.0e-04` | **PASS** |
| Norris $R^2$ | NIST StRD Certified | `1.0000` | `0.99999375` | `6.25e-06` | `<= 1.0e-04` | **PASS** |
| RSM Pure Error $\text{SS}_{\text{PE}}$ ($\text{df}=4$) | Exact analytical replicates | `0.1000` | `0.1000` | `0.00e+00` | `<= 1.0e-04` | **PASS** |
| RSM PRESS Predicted $R^2$ | Exact Hat diagonal $h_{ii}$ | `> 0.995` | `> 0.995` | Verified | `<= 1.0e-04` | **PASS** |
| RSM Optimum $(A^*, B^*, y^*)$ | Analytical stationary point | `(0.342, -0.289, 81.12)` | `(0.3421, -0.2895, 81.1184)` | Verified | Exact | **PASS** |

---

## 6. Runtime Dependency Statement

- **Zero Python Runtime Dependencies:** All verified numerical routines execute natively in TypeScript on Node.js (`>= 20.x`) without `numpy`, `scipy`, `scikit-learn`, or external cloud API calls.
- **Determinism:** Random number generation uses a seeded Mulberry32 PRNG (`SeededRandom`), ensuring bit-identical reproducibility across platforms and worker threads.
