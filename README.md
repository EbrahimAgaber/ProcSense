# ProcSense — Process Intelligence Workbench

An integrated chemical engineering and process analytics platform unifying **Interactive ISA-5.1 P&ID Design**, **Historian Data Worksheet & Tag Mapping**, **ML Fault Detection & Diagnosis (FDD)**, **Statistical Process Control (SPC & Capability)**, **Multi-Response DOE & RSM Optimization**, **Persistent Project Snapshots (`.procsense.json`)**, and **Branded Offline Diagnostic Audit Reports (PDF / HTML)**—all synchronized with **Live P&ID Replay** and **Split P&ID View**.

> **Key Reference Documents**
> - **Full Technical Documentation & API Reference:** [`DOCUMENTATION.md`](./DOCUMENTATION.md)
> - **Independent Mathematical Validation Suite:** [`VALIDATION.md`](./VALIDATION.md) *(verified against `scipy.stats`, `statsmodels`, NIST StRD Norris, and Montgomery SPC/RSM)*
> - **Ready-to-Teach Academic Lab Pack (Chemical Engineering):**
>   - [Lab 1: Multivariate PCA Fault Detection & Root-Cause Diagnosis](./docs/academic_labs/lab_01_pca_fault_diagnosis.md)
>   - [Lab 2: Statistical Process Control (SPC), Process Capability ($C_p/C_{pk}$), & Regression](./docs/academic_labs/lab_02_spc_and_capability.md)
>   - [Lab 3: DOE (CCD), Quadratic RSM, & Multi-Response CSTR Optimization](./docs/academic_labs/lab_03_rsm_cstr_optimization.md)
> - **Commercial Licensing Options (Owner Sign-Off):** [`LICENSE_DECISION.md`](./LICENSE_DECISION.md)

---

## Core Modules & Capabilities

1. **P&ID Studio (ISA-5.1):** Drag-and-drop equipment/instrument palette, process piping & instrumentation signal routing, 4-tier alarm thresholds (`LOLO`/`LO`/`HI`/`HIHI`), live telemetry badges, topology fault propagation, and JSON/PNG/PDF export.
2. **Historian Data Worksheet & Tag Mapping:** CSV/XLSX historian upload (configurable up to `50 MB` via `MAX_UPLOAD_MB` and up to 100,000 rows), automatic SCADA bad-quality token sanitization (`BAD`, `I/O Timeout`, `Calc Failed`, `#VALUE!`, etc.), frozen/flatline sensor flagging, missing-value cleaning (`ffill`, `mean`, `median`, `drop`), automatic tag-to-column mapping, and Live Replay synchronization.
3. **FDD Lab (Non-Blocking `worker_threads`):**
   - **PCA Monitoring ($T^2$ & SPE):** Supports labeled normal baselines or unlabeled **Golden-Batch Row Windows** (with one-click **Exclude Frozen Tags** and LTTB visual decimation for >3,000-row series), plus Alcala & Qin (2009) click-to-diagnose contribution plots synced to P&ID Replay.
   - **Supervised FDD:** Pure TypeScript **Random Forest**, **Gradient Boosted Trees (GBDT/XGBoost-style)**, and **True One-vs-Rest RBF Kernel SVM (Dual L2-Hinge Coordinate Descent)** executed off the main event loop in Node.js `worker_threads` with configurable `TRAINING_TIMEOUT_MS` (HTTP `408` guard) and out-of-sample Detection Delay vs. Plant Alarms benchmarking.
   - **ISA Sim-to-Real Noise Stress-Testing:** Paired Common Random Numbers (CRN) noise degradation and test-blind augmentation benchmark.
4. **SPC & Stats:** I-MR, $\bar{X}$-$R$, EWMA, and CUSUM control charts (supporting labeled normal baselines or unlabeled baseline row windows) with Nelson/Western Electric Rules 1–4; Process Capability ($C_p, C_{pk}, P_p, P_{pk}, C_{pm}$, PPM) + Q-Q Normality (Anderson–Darling $A^{2*}$); Multiple Linear Regression (Householder QR OLS) with ANOVA, VIF, Pareto, and Correlation Heatmap.
5. **DOE & RSM (Single- & Multi-Response):** 2–4 factor design generator (Rotatable/Face-Centered CCD, Box–Behnken, $2^k$ Full & $2^{k-1}$ Fractional Factorial), Mechanistic Exothermic CSTR pilot-plant simulator (Yield, Byproduct Impurity, Cooling Duty), quadratic RSM OLS with PRESS Predicted $R^2$ & Lack-of-Fit ANOVA, interactive 2D Contour & 3D Response Surface plots, **Multi-Response Derringer–Suich Composite Desirability ($D$) & Overlaid Sweet-Spot Contour Plots**, and one-click setpoint push to P&ID tags.
6. **Persistent Projects & Branded Audit Reports:** Save/export/re-open portable versioned `.procsense.json` (`schemaVersion: "1.0"`) project snapshots (with pluggable local filesystem `DATA_DIR` persistence) and export self-contained, zero-CDN **Offline HTML** or multi-page **Branded PDF** diagnostic audit reports with optional firm logo.

---

## Data Privacy & Air-Gapped Self-Hosted Deployment

ProcSense is engineered for chemical engineering consultancies and operating plants working under strict NDAs:

- **Zero Telemetry:** ProcSense collects no usage analytics, crash telemetry, or tracking beacons.
- **Zero Outbound Network Calls Required:** All numerical linear algebra, ML training, SPC/RSM statistics, project persistence, and HTML/PDF report generation run 100% locally inside the Node.js process and browser with zero Python dependencies and zero cloud API calls.
- **Local-Only Default Binding:** The included `docker-compose.yml` binds to `127.0.0.1:3000:3000` by default and mounts a local `./data` volume for durable `.procsense.json` project storage.

### Air-Gapped Docker Quickstart

```bash
# 1. Build the production multi-stage Alpine image (non-root user, built-in /api/health check)
docker build -t procsense:local .

# 2. Run locally with zero external network access required at runtime
docker compose up -d

# 3. Verify liveness
curl http://127.0.0.1:3000/api/health
```

For completely air-gapped networks, build the image on a connected staging host, export it via `docker save procsense:local -o procsense-v0.2.0.tar`, transfer to the offline workstation, and load via `docker load -i procsense-v0.2.0.tar`.

See [`.env.example`](./.env.example) for configurable runtime variables (`PORT`, `DATA_DIR`, `MAX_UPLOAD_MB`, `TRAINING_TIMEOUT_MS`).

---

## Local Development Quick Start

### Prerequisites
- Node.js `>= 20.x` (no Python runtime required)

### Run Locally
```bash
npm install
npm run dev
```

Open **`http://localhost:3000`**. The built-in 1,500-minute Exothermic CSTR benchmark dataset (`sample_data/cstr_fault_dataset_ready.csv`) and matching 14-node ISA-5.1 CSTR flowsheet load automatically.

### Verify Tests, Typecheck & Production Build
```bash
# Run all 35 automated unit, API, validation, persistence, worker & report tests (9 suites)
npx --yes tsx --test server/fdd.test.ts server/stats.test.ts server/doe.test.ts server/routes.test.ts server/validation.test.ts server/projectStore.test.ts server/multiDoe.test.ts server/historianWorker.test.ts server/reportGenerator.test.ts

# Strict TypeScript check (frontend + server)
npm run lint

# Production bundle
npm run build
```
