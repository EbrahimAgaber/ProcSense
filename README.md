# ProcSense — Process Intelligence Workbench

An **offline-first, 100% local** chemical engineering and process analytics platform with **zero external database dependencies**, **zero cloud API calls**, and **zero Python runtime requirements**. ProcSense unifies **Interactive Multi-Sheet ISA-5.1 P&ID / ISO 10628 PFD Drafting**, **Aspen Plus / HYSYS Flowsheet & PDF Bridge**, **Historian Data Worksheet**, **ML Fault Detection & Process Control Lab**, **JMP/Minitab-Grade Statistical Analytics & Multi-Response DOE/RSM**, **Live Equipment Monitoring & Local Modbus TCP**, and **Branded Offline Diagnostic Audit Reports (HTML / PDF)**.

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

1. **P&ID / PFD Studio & Aspen Bridge (100% Offline):**
   - Multi-sheet PFD, ISA-5.1 P&ID, and Lab/Pilot Experimental Setup drafting with orthogonal piping, semicircular line-jumps, Off-Page Connectors, and 4-tier alarm thresholds (`LOLO`/`LO`/`HI`/`HIHI`).
   - **Aspen Plus `.inp` / `.bkp` Importer:** Parses `IN-UNITS` (`SI`, `ENG`, `MET`, `METCBAR`), multi-line `FLOWSHEET` blocks, heat/work streams, `MOLE-FLOW` & `MASS-FLOW` normalization, `VFRAC` phase inference, and **DFS cycle-aware recycle-loop layout**.
   - **Aspen PDF / Image P&ID Tracing Underlay & Stream Table Bridge:** Renders Aspen PFD PDFs locally (via bundled `pdfjs-dist` worker) onto a pan/zoom-synced tracing layer with Opacity/Scale controls, extracts Aspen/HYSYS stream summary tables (`.xlsx`, `.csv`, PDF text), and pushes H&MB stream tables directly to the Data Worksheet in 1 click.
   - **ISA-5.1 Design Rule Checker (DRC), Mass-Balance Closure Check & CAD Export:** Automated per-block mass-balance checks (`PID-MB-01`/`02`), Equipment List, Instrument Index, Line List, AutoCAD R12 `.dxf`, pure geometric Vector `.svg`, and multi-sheet A4–A1/ANSI printable `.pdf`.
2. **Historian Data Worksheet & Tag Mapping:** CSV/XLSX historian upload (configurable up to `50 MB` via `MAX_UPLOAD_MB`), zip-bomb protection, SCADA bad-quality token sanitization, frozen-sensor detection, safe formula engine, missing-value cleaning, automatic tag mapping, and Linked Row Brushing.
3. **FDD Lab & Process Control Lab (Non-Blocking `worker_threads`):**
   - **PCA / DPCA ($T^2$ & SPE), PLS Soft-Sensors, and Batch Multi-Way PCA (MPCA)** with Alcala & Qin (2009) contribution plots synced to Split P&ID Replay.
   - **Supervised FDD (Random Forest, GBDT, RBF Kernel SVM)** + ISA Sim-to-Real Noise Stress-Testing.
   - **Process Control Lab:** Step-Test FOPDT identification, SIMC/Lambda/Cohen–Coon/Ziegler–Nichols PID auto-tuning, RK4 closed-loop PID + stiction simulator, Bode margins, CLPM, and ISA-18.2 Alarm Rationalization.
4. **SPC, Research Statistics & Graph Builder:** I-MR, $\bar{X}$-$R$, $\bar{X}$-$S$, EWMA, CUSUM, Attribute SPC, Capability + Distribution Identification + Box-Cox, Hypothesis Testing (Student/Welch $t$, One/Two-Way & Welch ANOVA, Tukey HSD, Games–Howell, Mann–Whitney, Kruskal–Wallis, Power), Crossed Gage R&R (AIAG ANOVA), Kaplan–Meier / Weibull Reliability, OLS & Logistic Regression, and JMP-style Graph Builder (exact Student-$t$ 95% CIs, LOESS, Linked Brushing, 300-DPI PNG + Vector SVG export, and 1-click CSV / LaTeX `booktabs` table export).
5. **Multi-Response DOE & RSM Optimization:** Classical (CCD, Box–Behnken, Full/Fractional, Plackett–Burman, DSD), Mixture (Simplex-Centroid), and Custom D/I-Optimal designs; **Multi-Response `.csv` & `.xlsx` run-sheet export/re-import** with graceful blank/failed-run handling; Derringer–Suich Composite Desirability ($D$), 10,000-draw Monte Carlo RSM robustness simulation, and 1-click CSV/LaTeX ANOVA & coefficient export.
6. **Live Equipment Monitoring & Local OT (Zero External DB):**
   - **Live Twin from Active Flowsheet:** Automatically generates a dynamic disturbance + fault-injection live twin from any imported Aspen or custom P&ID flowsheet.
   - Built-in **Exothermic CSTR (`CSTR-101`)** & **Binary Distillation Column (`T-201`)** simulators, dynamic **HTTP/JSON Push Receiver**, and read-only **Local Modbus TCP PLC** polling (`FC03`/`FC04`), all with ISA-18.2 alarm management, online PCA/PLS scoring, and Snapshot-to-Worksheet capture.
7. **Local Persistence & Branded Offline Audit Reports:** Portable versioned `.procsense.json` snapshots stored strictly on the local filesystem (`DATA_DIR`, zero external DB) and zero-CDN **Offline HTML / Multi-Page PDF** audit reports with embedded P&ID diagrams, Plotly chart snapshots, and SHA-256 provenance stamps.

---

## Local-Only Privacy & Air-Gapped Deployment

- **Zero External Databases:** All project snapshots, saved PCA/PLS models, and optional live NDJSON logs are stored locally under `DATA_DIR` (or in-memory).
- **Zero Telemetry & Zero Outbound Network Calls:** All numerical linear algebra, ML training, PDF rendering, and report generation execute 100% locally inside Node.js and the browser.
- **Classroom-Ready Local Hosting:** Supports `CLASSROOM_MODE=true` (and configurable `SESSION_RATE_LIMIT`, `API_RATE_LIMIT`, `SESSION_TTL_HOURS`) in `.env.example` for university computer labs behind a shared NAT IP.

### Air-Gapped Docker Quickstart

```bash
docker build -t procsense:local .
docker compose up -d
curl http://127.0.0.1:3000/api/health
```

---

## Local Development Quick Start

### Prerequisites
- Node.js `>= 22.x` (no Python runtime or external database required)

### Run Locally
```bash
npm install
npm run dev
```

Open **`http://localhost:3000`**.

### Verify Tests, Typecheck & Production Build
```bash
npm run lint
npm test
npm run build
```
