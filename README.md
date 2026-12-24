# Process Intelligence Workbench

An integrated chemical engineering and process analytics platform unifying **Interactive ISA-5.1 P&ID Design**, **Data Worksheet & Tag Mapping**, **ML Fault Detection & Diagnosis (FDD)**, **Statistical Process Control (SPC & Capability)**, and **Design of Experiments & Response Surface Methodology (DOE & RSM)**—all synchronized with **Live P&ID Replay** and **Split P&ID View**.

> **Full Technical Documentation & Review Dossier:** See [`DOCUMENTATION.md`](./DOCUMENTATION.md) for the complete system architecture, mathematical/statistical formulations, REST API contract, test verification summary, reviewer evaluation script, and prioritized improvement roadmap.

---

## Core Modules (Phases 1–4 Complete)

1. **P&ID Studio (ISA-5.1):** Drag-and-drop equipment/instrument palette, process piping & instrumentation signal routing, 4-tier alarm thresholds (`LOLO`/`LO`/`HI`/`HIHI`), live telemetry badges, topology fault propagation, and JSON/PNG/PDF export.
2. **Data Worksheet & Tag Mapping:** CSV/XLSX historian upload (up to 25 MB), column profiling, missing-value cleaning (`ffill`, `mean`, `median`, `drop`), automatic tag-to-column mapping, and Live Replay row synchronization.
3. **FDD Lab:** Multivariate PCA ($T^2$ & SPE + click-to-diagnose sensor contribution plots synced to P&ID Replay), Supervised FDD (Random Forest, Gradient Boosted Trees, Linear SVM) with Detection Delay vs. Plant Alarms benchmarking, and ISA Sim-to-Real Noise Stress-Testing.
4. **SPC & Stats:** I-MR, $\bar{X}$-$R$, EWMA, and CUSUM control charts with Western Electric Rules 1–4; Process Capability ($C_p, C_{pk}, P_p, P_{pk}, C_{pm}$, PPM) + Q-Q Normality (Anderson–Darling); Multiple Linear Regression with ANOVA, VIF, Pareto, and Correlation Heatmap.
5. **DOE & RSM:** 2–4 factor design generator (Rotatable/Face-Centered CCD, Box–Behnken, $2^k$ Full & $2^{k-1}$ Fractional Factorial), Exothermic CSTR pilot-plant simulator, quadratic RSM OLS with PRESS Predicted $R^2$ & Lack-of-Fit ANOVA, interactive 2D Contour & 3D Response Surface plots, Prediction Profiler slices, and Derringer–Suich Desirability Optimization.

---

## Quick Start

### Prerequisites
- Node.js `>= 20.x`

### Run Locally
```bash
npm install
npm run dev
```

Open **`http://localhost:3000`**. The built-in 1,500-minute Exothermic CSTR benchmark dataset (`sample_data/cstr_fault_dataset_ready.csv`) and matching 14-node ISA-5.1 CSTR flowsheet load automatically.

### Verify Tests, Typecheck & Production Build
```bash
# Run all backend statistical, ML, SPC, and DOE/RSM unit tests (13 tests)
npx --yes tsx --test server/fdd.test.ts server/stats.test.ts server/doe.test.ts

# Strict TypeScript check (frontend + server)
npm run lint

# Production bundle
npm run build
```
