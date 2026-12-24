# Lab 2: Statistical Process Control (SPC), Process Capability ($C_p/C_{pk}$), and Regression Diagnostics

**Target Course:** Chemical Process Quality Control / Statistical Methods in Chemical Engineering (Junior / Senior)  
**Estimated Duration:** 60–75 minutes  
**Software:** ProcSense (Process Intelligence Workbench)  
**Dataset:** Built-in `sample_data/cstr_fault_dataset_ready.csv` (1,500 timestamps, 9 process tags)

---

## 1. Learning Objectives

By the end of this laboratory module, students will be able to:
1. Contrast **Shewhart I-MR**, **EWMA**, and **Tabular CUSUM** control charts on sensitivity to abrupt vs. gradual process drifts in a continuous chemical reactor.
2. Distinguish **short-term within-subgroup capability ($C_p, C_{pk}$)** from **overall long-term performance ($P_p, P_{pk}$)** and verify the underlying Gaussian assumption via the **Anderson–Darling ($A^{2*}$)** normality test and Q-Q plot.
3. Build a **Multiple Linear Regression (OLS)** soft-sensor model for outlet concentration (`AT-101`) from plant transmitters, interpreting $R^2$, Adjusted $R^2$, RMSE, and Variance Inflation Factors (VIF).

---

## 2. Prerequisites & Background

- Shewhart control chart constants ($d_2(2) = 1.128$, $D_4(2) = 3.267$) and Western Electric Rules 1–4.
- Process capability definitions ($C_p, C_{pk}, P_p, P_{pk}, C_{pm}$) and Six Sigma defect PPM interpretation.
- Review `VALIDATION.md` Section 4 for the exact SPC and Anderson–Darling equations validated against Montgomery & `scipy.stats`.

---

## 3. Step-by-Step ProcSense Procedure

### Part A: Control Chart Sensitivity Comparison on Reactor Temperature (`TT-101`) (25 min)
1. Open ProcSense (`http://localhost:3000`) and navigate to **SPC & Stats → Control Charts (SPC)**.
2. Ensure **Process Tag / Variable** = `TT-101` (Reactor Temperature, K) and **Normal-only baseline limits** is checked.
3. Run **I-MR (Individuals & Moving Range)** and record:
   - Baseline Centerline (CL), Within-Subgroup $\hat{\sigma}_{\text{within}}$, UCL, LCL, and Out-of-Control (OOC) count.
4. Click an early OOC row in the **Out-of-Control Rule Violations** table and click **Inspect on P&ID** to confirm which equipment is affected at that timestamp.
5. Switch **Control Chart Type** to **EWMA (Drift Sensitive)** with $\lambda = 0.20, L = 3.0$ and click **Compute Control Chart**. Record the total OOC count.
6. Switch **Control Chart Type** to **CUSUM (Two-Sided Tabular)** with $k = 0.5, h = 5.0$ and click **Compute Control Chart**. Record the total OOC count.
7. *(Optional Unlabeled Historian Exercise)* Check **Baseline Row Window**, set `Start = 0` and `End = 199`, and recompute I-MR to verify how limits are estimated without fault labels.

### Part B: Process Capability ($C_p/C_{pk}$) & Anderson–Darling Normality (20 min)
1. Switch to **SPC & Stats → Process Capability (Cp/Cpk)**.
2. Select **Process Tag / Variable** = `LT-101` (Reactor Level, %), keep `Normal rows only` checked, and verify spec limits `LSL = 48`, `Target = 59`, `USL = 70`. Click **Compute Capability**.
   - Record $n$, Mean, $C_p$, $C_{pk}$, $P_{pk}$, Expected Defect Rate (PPM), Anderson–Darling $A^{2*}$, and $p$-value.
3. Repeat for **Process Tag / Variable** = `TT-101` with engineering safety spec limits `LSL = 342`, `Target = 350`, `USL = 358` (`Normal rows only` checked). Record the same metrics.
4. Now **uncheck** `Normal rows only` for `TT-101` and recompute. Observe what happens to $C_{pk}$, $P_{pk}$, Expected PPM, and the Q-Q normality plot when plant faults are left inside the capability study!

### Part C: Soft-Sensor OLS Regression for Analyzer `AT-101` (20 min)
1. Switch to **SPC & Stats → Regression & Correlation**.
2. Set **Response (Y)** = `AT-101` (Product Concentration A, mol/L), select all 8 remaining process transmitters as predictors, keep `Normal rows only` **unchecked** (full 1,500-row operating envelope), and click **Fit OLS Regression**.
3. Record $R^2$, Adjusted $R^2$, RMSE, and identify predictors with high multicollinearity ($\text{VIF} > 10$).

---

## 4. Student Deliverable Questions

1. **Chart Selection:** Why did CUSUM (`1,374` OOC points) and EWMA (`811` OOC points) flag substantially more samples than Shewhart I-MR (`675` OOC points) on the exact same `TT-101` dataset? In a continuous chemical plant, when is a Shewhart chart preferred over CUSUM and vice versa?
2. **Centering vs. Spread:** For `LT-101` under normal operation, $C_p = 9.864$ while $C_{pk} = 8.989$. Explain mathematically why $C_{pk} < C_p$ here (hint: compare the sample mean to the target midpoint `59.0%`).
3. **Normality & Stability Prerequisite:** Why does unchecking `Normal rows only` on `TT-101` invalidate classical Gaussian $C_{pk}$ and PPM estimates? Cite both the Q-Q plot shape and the Anderson–Darling $p$-value.
4. **Multicollinearity in Plant Data:** Why do closed-loop chemical plant transmitters (`TT-101`, `TT-102`, `FT-102`, `TC-101.OP`) exhibit elevated VIF values in OLS regression, and what does this imply for interpreting individual regression coefficients vs. overall soft-sensor prediction accuracy ($R^2 = 94.38\%$)?

---

## 5. Instructor Key (Verified Against Live ProcSense v0.2.0 Output)

> All values below were computed directly from `sample_data/cstr_fault_dataset_ready.csv` using `server/statsService.ts`.

### Part A: SPC Control Charts on `TT-101` (Normal-only Baseline)

| Chart Type | Centerline / Limits | OOC Points (of 1,500) | First Violation Row |
| :--- | :--- | :---: | :---: |
| **I-MR** | $\text{CL} = 349.998\text{ K}$, $\hat{\sigma}_w = 0.3617\text{ K}$, $\text{LCL} = 348.913\text{ K}$, $\text{UCL} = 351.083\text{ K}$ | **675** | `#10` |
| **EWMA** ($\lambda = 0.2, L = 3.0$) | Time-varying limits around $349.998\text{ K}$ | **811** | `#11` |
| **CUSUM** ($k = 0.5, h = 5.0$) | Two-sided tabular accumulators ($H = 5\hat{\sigma}_w$) | **1,374** | `#11` |

### Part B: Process Capability & Anderson–Darling Normality (`Normal rows only`, $n = 680$)

| Tag | Specs `[LSL, T, USL]` | Mean | $C_p$ | $C_{pk}$ | $P_{pk}$ | Expected PPM | AD $A^{2*}$ | AD $p$-value | Normal? |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`LT-101`** | `[48, 59, 70]` % | **59.976** | **9.864** | **8.989** | **8.631** | **0** | **0.2900** | **0.6115** | **Yes ($p \ge 0.05$)** |
| **`TT-101`** | `[342, 350, 358]` K | **349.998** | **7.372** | **7.370** | **6.307** | **0** | **0.2999** | **0.5818** | **Yes ($p \ge 0.05$)** |

### Part C: OLS Soft-Sensor Regression (`AT-101` vs. 8 Predictors, All 1,500 Rows)

| Metric | Exact ProcSense Value |
| :--- | :---: |
| $R^2$ | **0.9438** (94.38%) |
| Adjusted $R^2$ | **0.9435** (94.35%) |
| Residual RMSE | **0.0104 mol/L** |

### Grading Rubric Notes
- **Q1:** EWMA and CUSUM retain memory of past deviations, accumulating small $0.5\sigma\text{–}1.5\sigma$ drifts (e.g., slow jacket fouling) and staying outside limits until reset. Shewhart I-MR reacts instantaneously to large spikes ($>3\sigma$) and recovers immediately once a fault clears.
- **Q2:** `LT-101` averages `59.976%`, roughly `0.98%` above the specification midpoint `59.0%`; because $C_{pk}$ penalizes off-center means via $\min(\text{USL}-\bar{x}, \bar{x}-\text{LSL})/(3\hat{\sigma}_w)$, $C_{pk} < C_p$.
- **Q3:** Including fault episodes produces a multi-modal, heavy-tailed distribution that fails Anderson–Darling normality ($p < 0.0001$); classical $C_{pk}$ requires both statistical control and approximate normality.
- **Q4:** Closed-loop PID controllers create strong collinearity between measured PV (`TT-101`), manipulated OP (`TC-101.OP`), and manipulated flow (`FT-102`). Collinearity inflates standard errors of individual $\hat{\beta}_j$ (high VIF), making causal attribution unreliable, while leaving in-sample soft-sensor prediction ($R^2 = 94.38\%$) accurate so long as the correlation structure holds.
