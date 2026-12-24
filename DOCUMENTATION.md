# Process Intelligence Workbench — Complete Technical Documentation & Review Dossier

**Version:** `0.2.0` (Phases 1–4 Complete)  
**Platform:** Integrated Chemical Engineering & Process Analytics Platform  
**Stack:** React 18 · TypeScript 5.6 · Vite 6 · Express 4 · Tailwind CSS 3 · React Flow (`@xyflow/react`) · Plotly.js  

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [System Architecture & Technology Stack](#2-system-architecture--technology-stack)
3. [Unified Design System & Brand Identity](#3-unified-design-system--brand-identity)
4. [Functional Module Reference (Phases 1–4)](#4-functional-module-reference-phases-14)
   - [4.1 Phase 1 — Interactive P&ID Studio (ISA-5.1)](#41-phase-1--interactive-pid-studio-isa-51)
   - [4.2 Phase 1 — Process Data Worksheet & Tag Mapping](#42-phase-1--process-data-worksheet--tag-mapping)
   - [4.3 Cross-Module Live P&ID Replay & Split View](#43-cross-module-live-pid-replay--split-view)
   - [4.4 Phase 2 — Fault Detection & Diagnosis (FDD Lab)](#44-phase-2--fault-detection--diagnosis-fdd-lab)
   - [4.5 Phase 3 — Statistical Process Control & Stats (SPC & Stats)](#45-phase-3--statistical-process-control--stats-spc--stats)
   - [4.6 Phase 4 — Design of Experiments & Response Surface Methodology (DOE & RSM)](#46-phase-4--design-of-experiments--response-surface-methodology-doe--rsm)
5. [Mathematical & Statistical Methodology](#5-mathematical--statistical-methodology)
6. [REST API Contract Reference](#6-rest-api-contract-reference)
7. [Data Model, State Management & Sample Benchmark Dataset](#7-data-model-state-management--sample-benchmark-dataset)
8. [Verification, Automated Testing & Quality Assurance](#8-verification-automated-testing--quality-assurance)
9. [Installation, Scripts & Deployment](#9-installation-scripts--deployment)
10. [Reviewer Evaluation Rubric, Known Limitations & Prioritized Improvement Roadmap](#10-reviewer-evaluation-rubric-known-limitations--prioritized-improvement-roadmap)

---

## 1. Executive Summary

**Process Intelligence Workbench** is a unified, browser-based chemical engineering platform designed to close the operational gap between four historically siloed industrial workflows:

| Workflow | Legacy Tooling | Process Intelligence Workbench Integration |
| :--- | :--- | :--- |
| **Flowsheet & Instrumentation** | Static Visio / AutoCAD P&ID drawings | Interactive ISA-5.1 P&ID canvas with live historian telemetry, alarm overlays, and topology fault propagation |
| **Data Preparation & Tagging** | Ad-hoc Excel sheets & scripts | Uploadable CSV/XLSX worksheet with missing-value cleaning and bidirectional Tag-to-Column registry |
| **Fault Detection & Diagnosis** | Offline Python/MATLAB notebooks | Multivariate PCA ($T^2$/SPE + contribution plots), Supervised FDD (Random Forest, GBDT, SVM), Alarm Delay benchmarking, and ISA Sim-to-Real Noise Stress-Testing |
| **Quality, Stats & Optimization** | Minitab / JMP / Design-Expert | I-MR, $\bar{X}$-$R$, EWMA, CUSUM with Western Electric rules; $C_p/C_{pk}/P_p/P_{pk}/C_{pm}$ + Anderson-Darling normality; OLS + VIF; DOE matrices, Quadratic RSM, Lack-of-Fit ANOVA, 2D/3D Response Surfaces, and Derringer–Suich Optimization |

### Key Differentiators
1. **Single-Runtime Zero-Python Compute Engine:** All numerical linear algebra (Jacobi eigendecomposition, matrix inversion, regularized Betas/Gammas), ML classifiers, SPC/capability statistics, and RSM optimizers are written in strict, zero-native-dependency TypeScript running inside the unified Express backend (`server/`).
2. **Closed-Loop Spatial & Temporal Synchronization:** Clicking an anomalous timestamp in PCA $T^2$/SPE or an out-of-control point in an SPC chart immediately scrubs **Live P&ID Replay** to that row, lighting up alarmed ISA-5.1 sensors, PCA contribution heatmaps, and downstream propagated equipment in **Split P&ID View**.
3. **Out-of-the-Box Industrial Benchmark:** Ships with a 1,500-minute Exothermic CSTR historian dataset (`sample_data/cstr_fault_dataset_ready.csv`) pre-mapped to a 14-node ISA-5.1 CSTR flowsheet plus an interactive CSTR pilot-plant yield simulator in DOE & RSM.

---

## 2. System Architecture & Technology Stack

### High-Level Architecture

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                        Browser Client (React 18 SPA)                       │
│  ┌──────────────┐ ┌───────────┐ ┌─────────┐ ┌───────────┐ ┌─────────────┐  │
│  │ P&ID Studio  │ │ Worksheet │ │ FDD Lab │ │ SPC&Stats │ │  DOE & RSM  │  │
│  │ (React Flow) │ │ (TanStack)│ │ (Plotly)│ │  (Plotly) │ │ (Plotly 3D) │  │
│  └──────┬───────┘ └─────┬─────┘ └────┬────┘ └─────┬─────┘ └──────┬──────┘  │
│         └───────────────┴────────────┴────────────┴──────────────┘         │
│                                      │                                     │
│             Zustand Store (useWorkbenchStore + localStorage)               │
│                 + Typed REST Client (frontend/src/api/client.ts)           │
└──────────────────────────────────────┬─────────────────────────────────────┘
                                       │ JSON / Multipart HTTP (/api/*)
┌──────────────────────────────────────▼─────────────────────────────────────┐
│                 Unified Node.js / Express Server (server.ts)               │
│   Port 3000 · Vite Dev Middleware (dev) / Static dist/ Serving (prod)      │
│                                                                            │
│   Express API Router (server/routes.ts) — 13 REST Endpoints                │
│   ├── server/dataService.ts   (CSV/XLSX ingestion, profiling, cleaning)    │
│   ├── server/fddService.ts    (PCA T²/SPE, Contributions, Supervised FDD)  │
│   ├── server/classifiers.ts   (Random Forest, GBDT/XGBoost, RBF Kernel SVM) │
│   ├── server/statsService.ts  (SPC Charts, Capability, QR OLS Regression)  │
│   ├── server/doeService.ts    (DOE Generator, Mechanistic CSTR, RSM Opt.)  │
│   ├── server/mathStats.ts     (Householder QR OLS, Jacobi Eigen, t/F/Beta) │
│   └── server/store.ts         (Session-Isolated Dataset & Model Registry)  │
└────────────────────────────────────────────────────────────────────────────┘
```

### Repository Structure

```text
/
├── server.ts                          # Unified Express + Vite entrypoint (port 3000)
├── vite.config.ts                     # Vite build config (root: frontend/, outDir: dist/)
├── tsconfig.server.json               # Strict TypeScript config for server/
├── package.json                       # Unified dependencies and npm scripts
├── metadata.json                      # Application manifest metadata
├── sample_data/
│   └── cstr_fault_dataset_ready.csv   # 1,500-row Exothermic CSTR benchmark dataset
├── server/
│   ├── types.ts                       # Shared backend DTOs & mathematical result types
│   ├── store.ts                       # In-memory dataset & trained PCA model cache
│   ├── routes.ts                      # Express API router (/api/*)
│   ├── mathStats.ts                   # Pure TS math, distributions & linear algebra library
│   ├── dataService.ts                 # CSV/XLSX parser, schema profiler, missing-value cleaner
│   ├── classifiers.ts                 # Pure TS Random Forest, GBDT, Linear SVM, stratified splits
│   ├── fddService.ts                  # PCA monitoring, contributions, supervised FDD, noise test
│   ├── statsService.ts                # SPC (I-MR/Xbar-R/EWMA/CUSUM), Capability, Regression
│   ├── doeService.ts                  # DOE matrix builder, CSTR simulator, RSM OLS & optimizer
│   ├── fdd.test.ts                    # Unit tests for math, CSV cleaning, PCA & FDD
│   ├── stats.test.ts                  # Unit tests for Phase 3 SPC, Capability & Regression
│   └── doe.test.ts                    # Unit tests for Phase 4 DOE matrices, RSM & optimizer
└── frontend/
    ├── index.html                     # Entry HTML with Google Fonts & SVG favicon
    ├── tailwind.config.js             # Unified piw.* light theme tokens
    ├── public/favicon.svg             # Custom geometric brand icon
    └── src/
        ├── App.tsx                    # 3-zone top nav shell, Split P&ID layout, Live Replay
        ├── types/index.ts             # Frontend TypeScript interfaces
        ├── api/client.ts              # Typed Fetch API wrapper
        ├── store/useWorkbenchStore.ts # Global Zustand state & live topology overlay engine
        ├── data/defaultCstrFlowsheet.ts # Default 14-node ISA-5.1 CSTR flowsheet & tag specs
        └── components/
            ├── common/BrandLogo.tsx   # Brand mark & lockup component
            ├── common/PlotlyChart.tsx # Light-themed Plotly wrapper with responsive sizing
            ├── pid/                   # PIDStudio, ISAEquipmentNodes, PIDPalette, TagInspector
            ├── worksheet/             # WorksheetView (upload, cleaning, tag mapping, grid)
            ├── replay/                # LiveReplayBar (time scrubber, playback speed, alarm status)
            ├── fdd/                   # FDDLabView (PCA, Supervised FDD, Noise Stress-Test)
            ├── stats/                 # SPCStatsView (SPC Charts, Capability, OLS Regression)
            └── doe/                   # DOERSMView (Design Matrix, RSM & ANOVA, 2D/3D Surface)
```

### Core Dependencies

| Layer | Package | Purpose |
| :--- | :--- | :--- |
| **UI & State** | `react@18.3`, `zustand@5.0`, `tailwindcss@3.4`, `lucide-react@0.460` | Component rendering, persistent global state, utility styling, icons |
| **Flowsheet CAD** | `@xyflow/react@12.3`, `html-to-image@1.11`, `jspdf@2.5` | Interactive ISA-5.1 flowsheet graph, PNG/PDF export |
| **Data Visualization** | `plotly.js-dist-min@2.35`, `@tanstack/react-table@8.20` | Interactive 2D/3D scientific charts, high-density worksheet table |
| **Backend & Ingestion** | `express@4.21`, `multer@1.4`, `csv-parse@5.6`, `xlsx@0.18` | REST API server, multipart uploads (up to 25 MB), CSV/Excel parsing |

---

## 3. Unified Design System & Brand Identity

The application follows a **Swiss-Engineering Light** design constitution (`frontend/tailwind.config.js`) engineered for prolonged control-room and laboratory legibility:

### Color Token Architecture (`piw.*`)
- **Canvas & Surfaces:** Cool archival light-gray canvas (`#F7F8FA`), crisp pure-white elevated cards (`#FFFFFF`), subtle inset panels (`#F1F4F8`), hairline borders (`#E2E6EC` / `#CBD2DC`).
- **Ink Hierarchy:** High-contrast slate charcoal primary ink (`#0F172A`), secondary labels (`#475569`), muted annotations (`#64748B`).
- **Functional Engineering Semantics:**
  - **Primary Accent (Action / Focus):** Cobalt Blue (`#1D4ED8`, hover `#1E40AF`, soft tint `#EFF6FF`).
  - **Nominal / Passing / Optimal:** Forest Emerald (`#15803D`, soft tint `#F0FDF4`).
  - **Warning / Marginal ($1.0 \le C_{pk} < 1.33$, HI/LO):** Warm Amber (`#B45309`, soft tint `#FFFBEB`).
  - **Critical / OOC / Root Cause / HIHI/LOLO:** Signal Crimson (`#B91C1C`, soft tint `#FEF2F2`).
- **Accessibility & Non-Hue Encoding:** Every status indicator pairs color with geometric glyphs (`●` nominal/significant, `▲` warning/alert, `✖` critical/OOC, `◆` axial point, `★` RSM optimum) so status remains unambiguous for color-vision-deficient users.

### Typography & Layout Principles
- **UI Typography:** `Plus Jakarta Sans` for crisp engineering labels and headers.
- **Data & Telemetry Typography:** `IBM Plex Mono` with strict `tabular-nums` alignment across all KPIs, sensor readouts, ANOVA tables, coefficients, and run sheets.
- **Navigation Shell:** Clean 3-zone top bar (`Brand Lockup` | `5-Module Text Navigation` | `Split P&ID` toggle) with zero decorative badges or system telemetry clutter.
- **Responsive Split View:** Toggling **Split P&ID** docks a live compact P&ID flowsheet in the left 50% pane while adapting right-pane KPI grids and multi-column chart layouts cleanly without losing active sub-tabs or analysis results.

---

## 4. Functional Module Reference (Phases 1–4)

### 4.1 Phase 1 — Interactive P&ID Studio (ISA-5.1)
- **Equipment & Instrument Palette (`PIDPalette.tsx`):** Drag-and-drop creation of 8 ISA-5.1 node types: `CSTR Reactor`, `Distillation Column`, `Heat Exchanger`, `Centrifugal Pump`, `Storage Tank`, `Control Valve`, `Transmitter / Sensor`, and `PID Controller`.
- **Stream Routing Modes:** Toggle between solid blue **Process Piping** (`process`) and dashed amber **Instrumentation Signal** (`signal`) edges with directional arrowheads.
- **Tag Inspector (`TagInspector.tsx`):** Configure per-node Tag ID, engineering description, units, instrument class (`TT`, `LT`, `FT`, `PT`, `AT`, `OP`, `CUSTOM`), historian column mapping, and 4-tier alarm thresholds (`LOLO`, `LO`, `HI`, `HIHI`).
- **Canvas Controls & Export:** Light blueprint canvas / dark schematic toggle, top-right MiniMap, JSON flowsheet export/import, PNG/PDF export, and one-click Reset to Default Exothermic CSTR.

### 4.2 Phase 1 — Process Data Worksheet & Tag Mapping
- **File Ingestion:** Upload custom `.csv`, `.tsv`, `.xlsx`, or `.xls` historian datasets (up to 25 MB) or reload the built-in 1,500-row Exothermic CSTR dataset.
- **Column Profiling:** Automatic numeric/categorical type detection, missing-value counts, mean/std/min/max summaries, and missing-data imputation (`Forward Fill`, `Mean`, `Median`, `Drop Rows`).
- **Tag-to-Column Auto-Mapping:** Automatically matches dataset columns (e.g., `TT-101`, `TC-101.OP`) to P&ID Tag Registry entries, with manual dropdown overrides.
- **High-Density Grid:** Paginated, searchable `@tanstack/react-table` grid highlighting the currently active **Live Replay** row.

### 4.3 Cross-Module Live P&ID Replay & Split View
- **Timeline Scrubber (`LiveReplayBar.tsx`):** Play/pause, step forward/backward, and adjust playback speed (`1×`, `2×`, `5×`, `10×`) across all dataset rows.
- **Topology Fault Propagation (`computeLiveOverlays`):**
  - Displays live numeric sensor values and units directly on ISA-5.1 bubbles.
  - Highlights `HI/LO` (amber) and `HIHI/LOLO` (crimson) threshold violations.
  - Renders PCA contribution heatmap rings and marks **Root-Cause** equipment (from either trained ML predictions or ground-truth `fault_label` mapped via `faultNodeMap`).
  - Automatically flags directly connected downstream/upstream units as **Impacted / Propagated**.

### 4.4 Phase 2 — Fault Detection & Diagnosis (FDD Lab)
Organized into three analytical tabs:
1. **PCA Monitoring ($T^2$ & SPE):**
   - Fits PCA exclusively on `Normal` operating rows (by component count or cumulative variance threshold, default 90%).
   - Plots interactive Hotelling's $T^2$ and Squared Prediction Error ($Q$/SPE) charts with Upper Control Limits at chosen confidence (95% / 99%).
   - **Click-to-Diagnose:** Clicking any sample fetches per-sensor $T^2$ and SPE **Contribution Plots**, ranks the top offending transmitter, and synchronizes **Live P&ID Replay** to that exact timestamp.
2. **Supervised FDD & Alarm Benchmark:**
   - Trains pure TypeScript **Random Forest**, **XGBoost-style Gradient Boosted Trees**, or **One-vs-Rest RBF Kernel SVM (L2-Hinge Dual Coordinate Descent)** with either **Chronological** (global time-ordered with embargo gap) or **Block-Stratified** train/test splits, offloaded to Node.js worker threads.
   - Outputs Accuracy, Macro F1, FAR/MDR, interactive **Confusion Matrix Heatmap**, per-sensor **Feature Importance**, and out-of-sample **Detection Delay Comparison** (measuring how many minutes earlier ML detects held-out test fault episodes compared to static plant HI/LO/HIHI/LOLO alarms).
3. **Sim-to-Real Noise Stress-Test:**
   - Assigns realistic ISA-grade instrument noise standard deviations ($\sigma$) per transmitter class (e.g., `TT ±0.5 K`, `FT ±1%`, `PT ±0.015 bar`, `AT ±2%`).
   - Evaluates four regimes side-by-side with 5-trial paired Common Random Numbers (CRN): **Clean → Clean**, **Noise-Augmented → Clean** (clean-data trade-off), **Clean → Noisy**, and **Test-Blind Noise-Augmented (fixed $0.5\times\text{–}2.0\times$ base $\sigma$) → Noisy**.

### 4.5 Phase 3 — Statistical Process Control & Stats (SPC & Stats)
Organized into three analytical tabs:
1. **SPC Control Charts:**
   - Supports **Individuals & Moving Range (I-MR)**, **Subgroup $\bar{X}$-$R$** ($n = 2\text{–}10$), **EWMA** (configurable $\lambda, L$), and **CUSUM** (configurable $k, h$).
   - Optional baseline estimation using only `Normal` operating data.
   - Evaluates **Western Electric Rules 1–4** with an interactive violation breakdown table; clicking any out-of-control point jumps **Live P&ID Replay** directly to that row.
2. **Process Capability & Normality:**
   - Computes short-term ($C_p, C_{pk}, C_{pl}, C_{pu}$) and overall ($P_p, P_{pk}, P_{pl}, P_{pu}, C_{pm}$) indices, estimated Defect Parts Per Million (PPM), and % Out-of-Spec against user-defined `LSL`, `Target`, and `USL`.
   - Renders an observed histogram overlaid with Normal PDF curves and spec limits alongside a **Normal Probability (Q-Q) Plot** with **Anderson-Darling ($A^2$) Normality Test** ($p$-value and pass/fail interpretation).
3. **OLS Regression & Correlation:**
   - Multiple linear regression of any numeric response against selected predictors with full coefficient table ($\hat{\beta}, \text{SE}, t, p$, and **Variance Inflation Factor (VIF)** for multicollinearity screening).
   - Generates **ANOVA table**, **Pareto Chart of Standardized Effects ($|t|$)** with $\alpha = 0.05$ cutoff, **Actual vs. Fitted**, **Residuals vs. Fitted**, and a **Pearson Correlation Heatmap**.

### 4.6 Phase 4 — Design of Experiments & Response Surface Methodology (DOE & RSM)
Organized into three analytical tabs (auto-bootstrapped on first visit with a 3-factor CSTR Rotatable CCD experiment):
1. **Design Matrix & Run Sheet:**
   - Supports 2–4 continuous process factors across 5 industrial designs: **Central Composite (Rotatable, $\alpha = (2^k)^{1/4}$)**, **Central Composite (Face-Centered, $\alpha = 1$)**, **Box-Behnken Design**, **$2^k$ Full Factorial**, and **$2^{k-1}$ Fractional Factorial** (highest-resolution defining relation).
   - Configurable center points (`1–8`), randomized run order, editable factor bounds/units, inline editable response column, **Simulate CSTR Pilot Runs** generator, and **CSV Run Sheet Export**.
2. **RSM Analysis & ANOVA:**
   - Fits **Quadratic**, **2FI**, or **Linear** coded models with automatic full-rank step-down if a design lacks estimable curvature degrees of freedom (e.g., $2^k$ factorial with center points).
   - Displays 4-KPI strip (**$R^2$**, **Adjusted $R^2$**, **Predicted $R^2$ (PRESS)**, **Lack-of-Fit $p$-value**), formatted coded regression equation, **Pareto Chart of $|t|$**, **Main Effects Plot**, **Actual vs. Predicted**, **Residuals vs. Run Order**, **Coded Coefficients Table**, and **ANOVA Table** with **Lack-of-Fit** vs. **Pure Error** decomposition.
3. **Response Surface & Optimizer:**
   - **Derringer–Suich Desirability Optimizer** supporting `Maximize`, `Minimize`, and `Hit Target Value` goals, outputting optimal setpoints in both Natural engineering units and Coded units with **95% Prediction Confidence Intervals**.
   - Interactive **2D Response Contour Plot** (with labeled contours and `★ Optimal Point` marker) and WebGL **3D Response Surface Plot** (orbit/zoom + floor contour projections), with selectable X/Y axes and live **Hold-Value Sliders** for non-plotted factors.
   - **Prediction Profiler ($1 \times k$ Sensitivity Slices):** Individual factor trajectory curves across each variable's operating range at optimal settings.

---

## 5. Mathematical & Statistical Methodology

All core numerical routines reside in `server/mathStats.ts`, `server/fddService.ts`, `server/classifiers.ts`, `server/statsService.ts`, and `server/doeService.ts`.

### Linear Algebra & Exact Distribution Engine (`server/mathStats.ts`)
- **Symmetric Eigendecomposition:** Cyclic Jacobi rotations (`jacobiEigenSymmetric`) converging to machine tolerance ($10^{-12}$) for PCA covariance matrices.
- **Matrix Inversion:** Gauss–Jordan elimination with partial pivoting (`invertMatrix`) and singularity detection ($|\text{pivot}| < 10^{-12}$).
- **Special Functions & Exact Quantiles:**
  - Lanczos $\ln\Gamma(z)$ approximation, continued-fraction regularized incomplete beta $I_x(a,b)$ (`regularizedIncompleteBeta`), and regularized gamma $P(a,x)$ / $Q(a,x)$ for exact Student-$t$, $F$, and $\chi^2$ two-tailed/upper-tail $p$-values and bisected critical values (`tCritical`, `fCritical`, `chi2Critical`).
  - Acklam rational approximation for inverse standard normal $\Phi^{-1}(p)$ (`normalQuantile`).
  - Deterministic Mulberry32 PRNG + Box–Muller Gaussian sampling (`SeededRandom`) ensuring reproducible train/test splits, noise trials, and DOE randomization.

### Multivariate PCA Monitoring (`server/fddService.ts`)
Given standardized $n \times m$ normal matrix $Z$ with top $a$ eigenvectors $P \in \mathbb{R}^{m \times a}$ and eigenvalues $\Lambda = \text{diag}(\lambda_1, \dots, \lambda_a)$:
- **Hotelling's $T^2$:** $T_i^2 = \mathbf{t}_i^\top \Lambda^{-1} \mathbf{t}_i$, with control limit:
  $$T^2_{\text{UCL}} = \frac{a(n^2 - 1)}{n(n - a)} F_{1-\alpha}(a, n - a)$$
- **Squared Prediction Error (SPE / $Q$):** $Q_i = \|\mathbf{z}_i - \mathbf{z}_i P P^\top\|_2^2$, with Jackson–Mudholkar control limit using residual eigenvalue moments $\theta_1, \theta_2, \theta_3$ and $h_0 = 1 - \frac{2\theta_1\theta_3}{3\theta_2^2}$.
- **Variable Contributions (Alcala & Qin, 2009 Complete Decomposition):** $c^{\text{SPE}}_j = (z_j - \hat{z}_j)^2$ and $c^{T^2}_j = \left(P \Lambda^{-1/2} P^\top \mathbf{z}\right)_j^2$, with root-cause attribution gated on active $T^2$ or SPE UCL exceedance.

### Statistical Process Control & Capability (`server/statsService.ts`)
- **I-MR:** Short-term within-sigma estimated via moving range $\hat{\sigma}_{\text{within}} = \overline{MR} / d_2(2)$ where $d_2(2) = 1.128$; $\text{UCL}_{MR} = D_4(2)\overline{MR} = 3.267\,\overline{MR}$.
- **$\bar{X}$-$R$:** Tabulated AIAG/Montgomery constants $A_2, D_3, D_4, d_2$ for subgroup sizes $n \in [2, 10]$.
- **EWMA:** $z_t = \lambda x_t + (1 - \lambda) z_{t-1}$ with exact time-varying limits $\mu_0 \pm L \sigma \sqrt{\frac{\lambda}{2 - \lambda}[1 - (1 - \lambda)^{2t}]}$.
- **CUSUM:** Two-sided tabular accumulators $C_t^+ = \max(0, x_t - (\mu_0 + K) + C_{t-1}^+)$ and $C_t^- = \max(0, (\mu_0 - K) - x_t + C_{t-1}^-)$ against $H = h\sigma$.
- **Nelson / Western Electric Rules (1–4):** Automated scanning for Rule 1 ($|z| > 3$), Rule 2 (9 consecutive points same side of center line), Rule 3 (6 consecutive points steadily increasing or decreasing), and Rule 4 (2 of 3 consecutive points beyond $2\sigma$ same side, including early series `[0, 1]`).
- **Process Capability:** $C_p = \frac{\text{USL} - \text{LSL}}{6\hat{\sigma}_w}$, $C_{pk} = \min\left(\frac{\text{USL} - \bar{x}}{3\hat{\sigma}_w}, \frac{\bar{x} - \text{LSL}}{3\hat{\sigma}_w}\right)$, overall $P_p, P_{pk}$ using sample $s$, Taguchi $C_{pm} = \frac{\text{USL} - \text{LSL}}{6\sqrt{s^2 + (\bar{x} - T)^2}}$, and Stephens-adjusted Anderson–Darling statistic $A^{2*} = A^2(1 + 0.75/n + 2.25/n^2)$.

### Response Surface Methodology & Desirability (`server/doeService.ts`)
- **Second-Order RSM Model:** $\hat{y}(\mathbf{x}) = \beta_0 + \sum_{i=1}^k \beta_i x_i + \sum_{i=1}^k \beta_{ii} x_i^2 + \sum_{i<j} \beta_{ij} x_i x_j$, solved via centered-standardized Householder QR OLS (`solveOlsQR`) with automatic full-rank step-down (`quadratic → 2fi → linear`) and multi-start Projected Gradient Optimization over the exact experimental region (spherical CCD $\|\mathbf{x}\|_2 \le \alpha$, Box–Behnken $\|\mathbf{x}\|_2 \le \sqrt{2} \cap [-1, 1]^k$, or cuboidal $[-1, 1]^k$).
- **Exact PRESS Predicted $R^2$:** Uses the exact Hat matrix diagonal $h_{ii} = \mathbf{z}_i^\top (Z^\top Z)^{-1} \mathbf{z}_i$:
  $$\text{PRESS} = \sum_{i=1}^n \left(\frac{y_i - \hat{y}_i}{1 - h_{ii}}\right)^2, \qquad R^2_{\text{pred}} = 1 - \frac{\text{PRESS}}{\text{SS}_{\text{Total}}}$$
- **Lack-of-Fit ANOVA:** Partitions residual error into **Pure Error** from replicated design points ($\text{SS}_{\text{PE}}, \text{df}_{\text{PE}}$) and **Lack-of-Fit** ($\text{SS}_{\text{LOF}} = \text{SS}_E - \text{SS}_{\text{PE}}, \text{df}_{\text{LOF}} = \text{df}_E - \text{df}_{\text{PE}}$) with $F_{\text{LOF}} = \text{MS}_{\text{LOF}} / \text{MS}_{\text{PE}}$.
- **Derringer–Suich Optimization:** Multi-start coarse grid search over $[-1, 1]^k$ followed by coordinate-descent refinement maximizing desirability $d(\hat{y}) \in [0, 1]$, paired with exact 95% mean response confidence interval $\hat{y}^* \pm t_{0.025, \text{df}_E}\cdot \text{RMSE}\sqrt{\mathbf{z}^{*\top}(Z^\top Z)^{-1}\mathbf{z}^*}$.

---

## 6. REST API Contract Reference

Base path: `/api` (mounted in `server.ts` via `server/routes.ts`). Errors return JSON `{ "detail": "<reason>" }` with `400`, `404`, or `500` status codes.

| Method | Endpoint | Module | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Core | Service liveness check (`{ status: "ok", service: "process-intelligence-workbench" }`) |
| `POST` | `/api/data/upload` | Worksheet | Multipart file upload (`file`, `.csv`/`.tsv`/`.xlsx`/`.xls`, max 25 MB); returns `DatasetInfo` |
| `POST` | `/api/data/load-sample` | Worksheet | Loads built-in 1,500-row Exothermic CSTR benchmark dataset (`sample_cstr_v1`) |
| `GET` | `/api/data/:datasetId/rows` | Worksheet | Paginated row fetch (`?offset=0&limit=5000`) |
| `POST` | `/api/data/clean` | Worksheet | Imputes/cleans missing values (`drop` \| `ffill` \| `mean` \| `median`) on selected columns |
| `POST` | `/api/fdd/pca` | FDD Lab | Fits PCA on normal rows; returns $T^2$/SPE trajectories, limits, variance explained, and `model_id` |
| `POST` | `/api/fdd/pca/contributions` | FDD Lab | Computes sensor-level $T^2$ & SPE contributions for a given `model_id` and `row_index` |
| `POST` | `/api/fdd/supervised/train` | FDD Lab | Trains `random_forest` \| `xgboost` \| `svm`; returns metrics, confusion matrix, feature importance, and alarm delay comparison |
| `POST` | `/api/fdd/noise-stress-test` | FDD Lab | Runs ISA instrument-noise degradation & noise-augmentation recovery benchmark |
| `POST` | `/api/stats/spc` | SPC & Stats | Runs `imr` \| `xbar_r` \| `ewma` \| `cusum` control charts + Western Electric rules 1–4 |
| `POST` | `/api/stats/capability` | SPC & Stats | Computes $C_p/C_{pk}/P_p/P_{pk}/C_{pm}$, PPM, histogram, Q-Q plot, and Anderson-Darling normality |
| `POST` | `/api/stats/regression` | SPC & Stats | Fits Multiple Linear Regression with coefficients, VIF, ANOVA, residuals, and correlation matrix |
| `POST` | `/api/doe/generate` | DOE & RSM | Generates 2–4 factor DOE matrix (`ccd_rotatable`, `ccd_face`, `box_behnken`, `full_factorial`, `fractional_factorial`) |
| `POST` | `/api/doe/simulate` | DOE & RSM | Simulates realistic nonlinear Exothermic CSTR Product Yield (%) responses with configurable noise |
| `POST` | `/api/doe/analyze` | DOE & RSM | Fits RSM OLS, PRESS $R^2$, Lack-of-Fit ANOVA, main effects, 25×25 surface grid, profiler slices & optimal setpoints |

---

## 7. Data Model, State Management & Sample Benchmark Dataset

### Client State & Persistence (`frontend/src/store/useWorkbenchStore.ts`)
- **Persisted in `localStorage` (`piw-workbench-v2`):** P&ID flowsheet `nodes`, `edges`, `tagRegistry`, `faultNodeMap`, and `canvasTheme`.
- **In-Memory Session State (preserved across module switches and Split P&ID toggles):** Active `dataset`, `replayRows`, `replayIndex`, `pcaResult`, `pcaContribution`, `supervisedResult`, `noiseResult`, `spcResult`, `capabilityResult`, `regressionResult`, `doeActiveTab`, `doeDesignType`, `doeFactors`, `doeRuns`, `doeAlpha`, `doeResponseName`, and `rsmResult`.

### Built-In Benchmark Dataset (`sample_data/cstr_fault_dataset_ready.csv`)
- **Dimensions:** 1,500 rows (1-minute sampling interval, $t = 0\dots 1499\text{ min}$) × 12 columns.
- **Process Variables (9 mapped transmitters/controllers):**
  - `TT-101` (Reactor Temp, K), `TT-102` (Jacket Temp, K), `LT-101` (Reactor Level, %), `FT-101` (Feed Flow, L/min), `FT-102` (Coolant Flow, L/min), `PT-101` (Reactor Pressure, bar), `AT-101` (Product Concentration A, mol/L), `TC-101.OP` (Temp Controller OP, %), `LC-101.OP` (Level Controller OP, %).
- **Operating Regimes & Fault Scenarios (`fault_label`):**
  - `Normal`: 820 samples
  - `Jacket_Fouling`: 190 samples
  - `Feed_Temp_Disturbance`: 170 samples
  - `Cooling_Valve_Stuck`: 160 samples
  - `Level_Sensor_Drift`: 160 samples

---

## 8. Verification, Automated Testing & Quality Assurance

### Automated Test Suite (13 / 13 Passing)
Run via Node's built-in test runner (`node:test` + `tsx`):
```bash
npx --yes tsx --test server/fdd.test.ts server/stats.test.ts server/doe.test.ts
```

| Test File | Coverage | Status |
| :--- | :--- | :--- |
| `server/fdd.test.ts` (4 tests) | Statistical quantiles, Jacobi eigendecomposition accuracy, CSV parsing & missing-value imputation, full CSTR PCA + contributions + supervised FDD + noise stress-test | **4 / 4 Pass** |
| `server/stats.test.ts` (5 tests) | Normal/t/F p-value table accuracy, SPC Rule 1/2/EWMA/CUSUM detection, $C_p/C_{pk}/P_p/P_{pk}/C_{pm}$ + Anderson-Darling normality, exact OLS + ANOVA + VIF recovery, live CSTR execution | **5 / 5 Pass** |
| `server/doe.test.ts` (4 tests) | Run counts & $\alpha$ across all 5 DOE designs, exact synthetic quadratic surface recovery + PRESS $R^2$ + Lack-of-Fit, end-to-end CSTR simulation + surface grid + target optimization, automatic full-rank step-down (`2^k` → `2FI`) | **4 / 4 Pass** |

### Static Typechecking, Build & Visual QA
- **Strict TypeScript Check:** `npm run lint` (`tsc --noEmit` across both `frontend/tsconfig.json` and `tsconfig.server.json`) — **0 errors**.
- **Production Bundle:** `npm run build` (Vite production build) — **0 errors**.
- **Real-Browser Visual Verification:** Audited via headless Chromium (`playwright-cli`) at `1440×900` across all 5 modules, all sub-tabs, and Split P&ID view — **0 console errors** and **0 layout overlaps**.

---

## 9. Installation, Scripts & Deployment

### Prerequisites
- Node.js `>= 20.x` (supports `node:test` and ESM)

### Local Development
```bash
npm install
npm run dev
```
The unified server starts on **`http://localhost:3000`**, serving both `/api/*` endpoints and the Vite-compiled React frontend.

### Available Scripts
- `npm run dev` — Run Express + Vite dev middleware on port `3000`.
- `npm run build` — Compile production frontend assets into `dist/`.
- `npm run start` — Serve production build + API via `node server.ts`.
- `npm run lint` — Run strict TypeScript checking for both frontend and backend.

---

## 10. Reviewer Evaluation Rubric, Known Limitations & Prioritized Improvement Roadmap

This section is tailored for **technical reviewers, academic evaluators, and engineering stakeholders** to audit the current release (`v0.2.0`) and guide v1.0 / v2.0 improvements.

### Suggested Review Walkthrough (10-Minute Evaluation Script)
1. **P&ID Studio & Live Replay:** Press **Play** on the bottom Live Replay bar (or scrub into a fault episode around row `900+`) to watch live sensor values, alarms, and propagated equipment highlight dynamically on the ISA-5.1 flowsheet.
2. **Worksheet & Tag Mapping:** Inspect the 1,500-row dataset, verify auto-mapped tags, or upload a custom CSV/Excel plant log.
3. **FDD Lab + Split P&ID:** Enable **Split P&ID**, run **PCA**, click a peak on the $T^2$/SPE chart, and confirm the Contribution Plot identifies the offending transmitter while the P&ID canvas scrubs and highlights that exact instrument. Then run **Supervised FDD** (check Detection Delay vs. Plant Alarms) and **Noise Stress-Test**.
4. **SPC & Stats:** Inspect **I-MR / EWMA / CUSUM** charts, click an out-of-control point to confirm Live Replay synchronization, verify **Capability ($C_p/C_{pk}$ + Q-Q Normality)**, and run **OLS Regression + VIF + Correlation Matrix**.
5. **DOE & RSM:** Explore the pre-populated 3-factor **Central Composite Design**, switch to **RSM & ANOVA** (verify PRESS $R^2$ and Lack-of-Fit $p$-value), then open **Response Surface & Optimizer** to orbit the 3D surface, drag the Coolant Flow hold slider, and test `Hit Target Value` optimization.

### Known Current Limitations (Transparent Audit)
1. **Ephemeral Server-Side Dataset Storage:** Uploaded datasets and fitted PCA models are stored in-memory (`server/store.ts`) without database persistence; restarting the server resets uploaded datasets (though P&ID flowsheets & tag registries persist in browser `localStorage`).
2. **Single-Response DOE Optimization:** Phase 4 currently optimizes one response variable ($Y$) per experiment; industrial plants often require multi-response desirability ($D = (d_1 \cdot d_2 \cdots d_m)^{1/m}$, e.g., maximizing Yield while minimizing Energy Cost & Byproduct Impurity).
3. **Linear SVM Kernel Only:** The pure TypeScript SVM in `server/classifiers.ts` uses an L2-regularized linear hinge-loss formulation (One-vs-Rest); nonlinear RBF kernels are not yet implemented for highly curved decision boundaries.
4. **No Multi-User Authentication / Project Workspaces:** Designed as a single-user engineering workbench without role-based access control or cloud-shared project snapshots.
5. **Synchronous Compute on Main Event Loop:** Large datasets (>25,000 rows) trained with Random Forest / GBDT execute synchronously on the Node.js event loop rather than in Worker Threads.

### Prioritized Improvement Roadmap (Post-Review Recommendations)

| Priority | Initiative | Engineering Impact |
| :--- | :--- | :--- |
| **P0 — High** | **Multi-Response RSM Optimization & Overlaid Contour Sweet-Spot Plots** | Enable simultaneous desirability optimization across 2–4 responses (e.g., Yield, Selectivity, Steam Duty) with shaded feasible operating windows on the 2D contour plot. |
| **P0 — High** | **Persistent Cloud Project Storage & Report Export (PDF/HTML)** | Persist flowsheets, datasets, trained models, and DOE studies in a database (Firestore or PostgreSQL) and add one-click printable engineering audit reports combining P&ID, ANOVA, SPC, and FDD tables. |
| **P1 — Medium** | **Direct DOE-to-P&ID Setpoint Push & Historian Import into DOE** | Allow reviewers/engineers to send optimal RSM setpoints directly to P&ID controller specs (`TC-101`, `LC-101`) and import real plant experimental campaigns directly from the Worksheet into DOE Run Sheets. |
| **P1 — Medium** | **Dynamic PCA (DPCA), PLS & Kernel SVM in Worker Threads** | Add time-lagged Dynamic PCA for autocorrelated chemical processes, Partial Least Squares (PLS) soft-sensors, and RBF-kernel SVM offloaded to Node `worker_threads` for non-blocking large-dataset training. |
| **P2 — Polish** | **Advanced P&ID Features & OPC-UA / MQTT Streaming Bridge** | Add undo/redo history, multi-select alignment guides, custom ISA-5.1 symbol libraries, and an optional live WebSocket/MQTT connector for streaming real-time pilot-plant telemetry. |
