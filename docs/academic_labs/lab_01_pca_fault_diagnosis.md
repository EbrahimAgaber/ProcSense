# Lab 1: Multivariate PCA Fault Detection & Sensor Root-Cause Diagnosis on an Exothermic CSTR

**Target Course:** Process Dynamics & Control / Chemical Engineering Process Analytics (Junior / Senior / Graduate)  
**Estimated Duration:** 75–90 minutes  
**Software:** ProcSense (Process Intelligence Workbench) — zero local Python setup required  
**Dataset:** Built-in `sample_data/cstr_fault_dataset_ready.csv` (1,500 timestamps, 1-minute sampling, 9 process tags, 4 industrial fault modes)

---

## 1. Learning Objectives

By the end of this laboratory module, students will be able to:
1. Distinguish between **in-subspace process magnitude shifts** (Hotelling's $T^2$) and **correlation-structure breaks** (Squared Prediction Error, SPE / $Q$-statistic).
2. Construct a multivariate Principal Component Analysis (PCA) monitoring model trained strictly on normal operating data (or an unlabeled golden-batch row window) and interpret its 99% Upper Control Limits (UCLs).
3. Use **Alcala & Qin (2009) complete variable contribution plots** synchronized with an ISA-5.1 P&ID flowsheet to isolate the primary offending transmitter or actuator during a plant upset.
4. Compare unsupervised PCA monitoring against a supervised **Random Forest** fault classifier on accuracy, Macro F1, False Alarm Rate (FAR), Missed Detection Rate (MDR), and feature importance.

---

## 2. Prerequisites & Background

- Familiarity with reading an ISA-5.1 P&ID (`TT` temperature transmitter, `LT` level transmitter, `FT` flow transmitter, `PT` pressure transmitter, `AT` analyzer, `TC.OP`/`LC.OP` controller outputs).
- Basic exposure to standardization ($z$-scores), covariance matrices, eigenvalues/eigenvectors, and $F$-distributions.
- Review `VALIDATION.md` Section 3 for the exact Hotelling's $T^2$ and Jackson–Mudholkar SPE control limit equations used by ProcSense.

---

## 3. Step-by-Step ProcSense Procedure

### Part A: Flowsheet Inspection & Tag Verification (10 min)
1. Launch ProcSense (`http://localhost:3000`). The default 14-node **Exothermic CSTR** ISA-5.1 flowsheet and the 1,500-minute historian dataset load automatically.
2. Open the **Data Worksheet** tab and verify that 1,500 rows × 12 columns are loaded, with 9 numeric process variables mapped to P&ID tags (`TT-101`, `TT-102`, `LT-101`, `FT-101`, `FT-102`, `PT-101`, `AT-101`, `TC-101.OP`, `LC-101.OP`).
3. Click **Split P&ID** in the top navigation bar so the live ISA-5.1 flowsheet stays visible alongside the analytics workspace.

### Part B: Multivariate PCA Monitoring & Contribution Diagnosis (30 min)
1. Navigate to **FDD Lab → PCA Monitoring (T² / SPE)**.
2. Verify all 9 process tags are selected, `Label Column` is `fault_label`, `Normal Class` is `Normal`, `Variance Retained` is `0.90`, and `Control Limit Confidence` is `99%`.
3. Click **Fit PCA & Compute T² / SPE**. Record:
   - Number of Principal Components retained ($a$) and cumulative variance explained (%).
   - $T^2$ UCL and SPE UCL.
   - Normal False Alarm Rate (FAR) and Fault Detection Rate (DR).
4. Click directly on the $T^2$ / SPE curves (or scrub the bottom **Live Replay** bar) to inspect the following four timestamps during each plant upset episode:
   - **Row `#259`** (`Cooling_Valve_Stuck`)
   - **Row `#439`** (`Feed_Temp_Disturbance`)
   - **Row `#624`** (`Jacket_Fouling`)
   - **Row `#809`** (`Level_Sensor_Drift`)
5. For each timestamp, record $T^2$, SPE, whether each statistic exceeds its UCL, the top root-cause contributor in the **Sensor Contribution Plot**, and which equipment lights up on the **Split P&ID**.

### Part C: Unlabeled Golden-Batch Mode (10 min)
1. In real refineries, historian exports rarely include a `fault_label` column. Check **Golden-Batch Row Window**, set `Start Row = 0` and `End Row = 199` (the first 200 minutes of steady-state operation), and re-run **Fit PCA & Compute T² / SPE**.
2. Compare the resulting $T^2$/SPE UCLs and detection behavior against Part B.

### Part D: Supervised Fault Classification & Audit Export (20 min)
1. Switch to **FDD Lab → Supervised FDD**.
2. Select Classifier = `Random Forest`, Train / Test Split = `Stratified Random`, Test Fraction = `0.30`.
3. Click **Train & Benchmark FDD**. Record Test Accuracy, Macro F1, FAR, MDR, and the top 3 transmitters by feature importance.
4. Click **Audit Report** in the top toolbar to export a branded HTML/PDF diagnostic report summarizing your PCA and FDD findings for lab submission.

---

## 4. Student Deliverable Questions

1. **Subspace vs. Residual Detection:** At Row `#259` (`Cooling_Valve_Stuck`), both $T^2$ and SPE spike dramatically, whereas at Row `#809` (`Level_Sensor_Drift`), $T^2$ is heavily alarmed while SPE remains below its UCL. Explain physically and mathematically why one fault breaks the normal sensor correlation structure (high SPE) while the other primarily moves within the retained principal subspace (high $T^2$).
2. **False Alarm Trade-Off:** Why is the observed Normal FAR (`~1.3%`) slightly higher than the theoretical `1%` false-alarm rate at 99% confidence when monitoring $T^2$ and SPE simultaneously?
3. **Industrial Reality Check:** Compare the Golden-Batch Row Window approach (Part C) with the labeled Normal baseline (Part B). What happens if a process engineer accidentally includes an unflagged upset inside rows `0–199`?
4. **Engineering Report:** Attach your exported ProcSense **Diagnostic Audit Report** (PDF or HTML) showing the P&ID, PCA summary, and Supervised FDD metrics.

---

## 5. Instructor Key (Verified Against Live ProcSense v0.2.0 Output)

> All values below were computed directly from `sample_data/cstr_fault_dataset_ready.csv` using ProcSense's deterministic TypeScript compute engine (`server/fddService.ts`).

### Part B: PCA Monitoring (`variance_threshold = 0.90`, `confidence = 0.99`, `Normal` baseline)

| Metric | Exact ProcSense Value |
| :--- | :---: |
| Retained Principal Components ($a$) | **7 PCs** |
| Cumulative Variance Explained | **95.62%** |
| Hotelling's $T^2$ UCL (99%) | **18.855** |
| Jackson–Mudholkar SPE UCL (99%) | **2.135** |
| Normal False Alarm Rate (FAR) | **1.32%** |
| Overall Fault Detection Rate (DR) | **96.46%** |

### Fault Episode Contribution Checkpoints

| Row Index | True Fault Episode (Interval) | $T^2$ (UCL 18.86) | SPE (UCL 2.14) | Top Root-Cause Contributor |
| :---: | :--- | :---: | :---: | :--- |
| `#259` | `Cooling_Valve_Stuck` (200–319) | **863.48** (Alarm) | **1207.93** (Alarm) | **`TC-101.OP`** |
| `#439` | `Feed_Temp_Disturbance` (380–499) | **2114.73** (Alarm) | **34.88** (Alarm) | **`PT-101`** |
| `#624` | `Jacket_Fouling` (560–689) | **1373.20** (Alarm) | **18.56** (Alarm) | **`FT-102`** |
| `#809` | `Level_Sensor_Drift` (750–869) | **611.55** (Alarm) | **1.05** (Normal) | **`TT-102`** |

### Part D: Supervised Random Forest Benchmark (`stratified`, `test_size = 0.30`)

| Metric | Exact ProcSense Value |
| :--- | :---: |
| Test Accuracy | **95.33%** |
| Macro F1-Score | **95.20%** |
| False Alarm Rate (FAR) | **0.00%** |
| Missed Detection Rate (MDR) | **8.70%** |
| Top 3 Feature Importances | **`TT-102` (23.3%)**, **`FT-102` (20.0%)**, **`TC-101.OP` (15.6%)** |

### Grading Rubric Notes for Deliverable Questions
- **Q1:** `Cooling_Valve_Stuck` physically severs the normal feedback correlation between `TC-101.OP` and `FT-102` (the controller demands more cooling while actual coolant flow stays frozen), creating a massive orthogonal residual ($\text{SPE} = 1207.93 \gg 2.135$). By contrast, retaining 7 of 9 PCs captures `95.62%` of normal variance, so the smoother `Level_Sensor_Drift` projects almost entirely into the 7-PC subspace ($T^2 = 611.55$, $\text{SPE} = 1.05$).
- **Q2:** Monitoring two statistics simultaneously ($T^2$ OR SPE) increases the union false-alarm probability up to $\approx 1 - (1-\alpha)^2 \approx 1.99\%$ by Bonferroni/independence bounds; mild autocorrelation in 1-minute CSTR samples also nudges empirical FAR slightly above $1\%$.
- **Q3:** Contaminating the baseline window inflates normal variance and covariance estimates, pushing both $T^2$ and SPE UCLs upward and causing severe masking (higher MDR).
