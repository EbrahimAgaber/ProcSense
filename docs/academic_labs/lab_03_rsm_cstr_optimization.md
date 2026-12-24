# Lab 3: Design of Experiments (CCD), Response Surface Methodology (RSM), and Multi-Response CSTR Optimization

**Target Course:** Chemical Reaction Engineering / Process Optimization & Experimental Design (Senior / Graduate)  
**Estimated Duration:** 75–90 minutes  
**Software:** ProcSense (Process Intelligence Workbench)  
**Simulator:** Built-in Mechanistic Exothermic CSTR Pilot-Plant Simulator (`A → B → C` series reaction with Arrhenius kinetics and jacket energy balance)

---

## 1. Learning Objectives

By the end of this laboratory module, students will be able to:
1. Construct a 3-factor **Rotatable Central Composite Design (CCD)** and explain the role of factorial corners, axial star points ($\pm\alpha$), and replicated center points (pure error estimation).
2. Fit a second-order quadratic **Response Surface Model (RSM)**, interpret **$R^2$**, **Adjusted $R^2$**, **PRESS Predicted $R^2$**, and **Lack-of-Fit (LOF) ANOVA**.
3. Formulate and solve a **multi-response Derringer–Suich desirability optimization** balancing competing industrial chemical objectives: **Maximize Product Yield (%)**, **Minimize Byproduct Impurity (%)**, and **Minimize Cooling Duty (kW)**.
4. Interpret an **Overlaid Sweet-Spot Contour Plot**, identify feasible vs. infeasible constraint sets, and push optimal operating targets directly to an ISA-5.1 P&ID.

---

## 2. Prerequisites & Background

- Coded vs. natural factor transformations: $x_i = \frac{X_i - (X_{\text{low}}+X_{\text{high}})/2}{(X_{\text{high}}-X_{\text{low}})/2}$.
- Rotatable CCD axial distance $\alpha = (2^k)^{1/4}$ (for $k = 3$ factors, $\alpha = 1.6818$).
- Derringer & Suich (1980) individual desirability functions $d_i(\hat{y}_i) \in [0,1]$ and weighted composite desirability $D = \left(\prod_{i=1}^m d_i^{w_i}\right)^{1/\sum w_i}$.

---

## 3. Step-by-Step ProcSense Procedure

### Part A: Single-Response Rotatable CCD & Quadratic RSM (30 min)
1. Open ProcSense (`http://localhost:3000`) and navigate to **DOE & RSM**.
2. On the **Design Matrix** tab, confirm the default 3-factor Exothermic CSTR setup:
   - **Experimental Design:** `Central Composite (Rotatable, α = 2^(k/4))`, **Center Points:** `4`, **Randomize Run Order:** checked.
   - **Factor A:** `Reactor Temp (TT-101)` `[340, 375] K`
   - **Factor B:** `Residence Time (tau)` `[15, 45] min`
   - **Factor C:** `Coolant Flow (FT-102)` `[60, 100] L/min`
3. Note the total number of runs ($N = 18$) and axial distance ($\alpha = 1.6818$). The built-in pilot-plant simulator automatically populates the initial deterministic yield run (`seed = 42` for design, `seed = 137`, $\sigma = 0.45$ for pilot noise).
4. Switch to **RSM & ANOVA** and record:
   - $R^2$, Adjusted $R^2$, Predicted $R^2$ (PRESS), and Lack-of-Fit $p$-value.
   - Which linear, quadratic, and two-factor interaction terms are statistically significant ($\alpha = 0.05$) on the Pareto chart?
5. Switch to **Response Surface & Optimizer** (Single-Response mode). Record the single-response maximum predicted Product Yield $\hat{Y}^*$, its 95% confidence interval, and optimal natural setpoints `(A*, B*, C*)`. Orbit the 3D surface and drag the **Hold Value** slider for Factor C to inspect surface sensitivity.

### Part B: Multi-Response Desirability & Overlaid Sweet-Spot Contour (35 min)
1. Return to **Design Matrix** and click **Simulate Multi-Response CSTR**.
2. Inspect the **Multi-Response Derringer–Suich Desirability Goals** table that appears with three competing CSTR responses:
   - **Product Yield (%):** `Maximize`, Lower = `76`, Upper = `94`, Weight = `1.5`
   - **Byproduct Impurity (%):** `Minimize`, Lower = `0.5`, Upper = `6.0`, Weight = `1.2`
   - **Cooling Duty (kW):** `Minimize`, Lower = `140`, Upper = `480`, Weight = `1.0`
3. Click **Optimize Composite Desirability**. ProcSense automatically opens **Response Surface & Optimizer → Multi-Response Desirability & Overlaid Contour**.
4. Record:
   - Composite Desirability $D$, Feasible Sweet-Spot Grid Coverage (%), and Joint Optimal Operating Setpoints `(A*, B*, C*)`.
   - Individual model $R^2$, predicted value at optimum $\hat{Y}_i^*$, 95% CI, and individual desirability $d_i$ for all three responses.
5. Click **Apply Optimal Setpoints to P&ID** and toggle **Split P&ID** to confirm `TT-101` and `FT-102` target operating bands update on the flowsheet.

### Part C: Infeasible Constraint Stress-Test (10 min)
1. Return to **Design Matrix** and tighten the bounds to create an intentionally conflicting requirement: set **Product Yield** Lower = `98`, Upper = `100`, and **Cooling Duty** Upper = `110` kW.
2. Click **Optimize Composite Desirability** and observe how ProcSense flags the infeasible region cleanly without producing `NaN` values. Restore the original bounds afterward.

---

## 4. Student Deliverable Questions

1. **Lack-of-Fit Diagnosis:** In Part A, the quadratic model achieves $R^2 = 97.92\%$ and Predicted $R^2 = 84.18\%$, yet the Lack-of-Fit $p$-value is `0.0001` (statistically significant). Explain why a high-$R^2$ polynomial can still exhibit significant Lack-of-Fit when approximating a mechanistic Arrhenius CSTR with very tight center-point replicate precision ($\sigma = 0.45\%$).
2. **Yield vs. Impurity & Duty Trade-Off:** Compare the Single-Response optimal residence time (`B* = 36.88 min`) with the Multi-Response joint optimum (`B* = 33.14 min`). Explain from series-reaction kinetics (`A → B → C`) and reactor heat balance why reducing residence time simultaneously suppresses byproduct `C` and lowers jacket cooling duty.
3. **Why Center Points Matter:** If you reduced Center Points from `4` to `1`, what specific row in the ANOVA table could no longer be computed, and why?
4. **Infeasible Design Space:** In Part C, what engineering action should a process engineer take when Composite Desirability $D = 0$ across the entire experimental region?

---

## 5. Instructor Key (Verified Against Live ProcSense v0.2.0 Output)

> All values below were computed directly from `server/doeService.ts` using default 3-factor Rotatable CCD (`center_points = 4`, `seed = 42`) and deterministic CSTR simulation (`seed = 137`).

### Part A: Single-Response Quadratic RSM (`noise_std = 0.45`)

| Metric | Exact ProcSense Value |
| :--- | :---: |
| Design Size / Axial Distance $\alpha$ | **18 runs** (8 corner + 6 axial + 4 center), **$\alpha = 1.6818$** |
| $R^2$ / Adjusted $R^2$ / Predicted $R^2$ (PRESS) | **0.9792** (97.92%) / **0.9557** / **0.8418** |
| Lack-of-Fit $p$-value | **0.0001** |
| Single-Response Optimum Setpoints `(A*, B*, C*)` | **`A = 329.20 K`**, **`B = 36.88 min`**, **`C = 81.05 L/min`** |
| Predicted Max Product Yield $\hat{Y}^*$ (95% CI) | **96.38%** (`[86.86%, 105.90%]`) |

### Part B: Multi-Response Derringer–Suich Optimization (`noise_std = 0.35`)

| Metric | Exact ProcSense Value |
| :--- | :---: |
| Feasible Sweet-Spot Found? | **Yes** (**7.2%** feasible 2D slice coverage) |
| Composite Desirability ($D$) | **1.0000** |
| Joint Optimal Setpoints `(A*, B*, C*)` | **`A = 328.53 K`**, **`B = 33.14 min`**, **`C = 84.18 L/min`** |

| Response | Goal & Bounds | $R^2$ | Pred $R^2$ | Predicted @ Optimum $\hat{Y}^*$ (95% CI) | Individual $d_i$ |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Product Yield (%)** | Maximize `[76, 94]` | **97.93%** | **84.29%** | **95.29%** (`[85.82, 104.76]`) | **1.000** |
| **Byproduct Impurity (%)** | Minimize `[0.5, 6.0]` | **98.29%** | **87.01%** | **−0.01%** *(~0% quadratic approx)* | **1.000** |
| **Cooling Duty (kW)** | Minimize `[140, 480]` | **99.93%** | **99.46%** | **139.46 kW** (`[135.38, 143.54]`) | **1.000** |

### Grading Rubric Notes
- **Q1:** Because pure-error variance across the 4 center replicates is tiny ($\sigma \approx 0.45$), even small third-order/exponential curvature residuals from Arrhenius kinetics $k(T) = k_0 \exp(-E_a/RT)$ yield a large $F_{\text{LOF}} = \text{MS}_{\text{LOF}}/\text{MS}_{\text{PE}}$. Engineers should narrow the operating window around the optimum and run a follow-up confirmatory design (EVOP) rather than blindly extrapolating.
- **Q2:** Longer residence time drives consecutive over-reaction of desired product `B` into byproduct `C` and increases total exothermic heat load requiring jacket removal; shortening $\tau$ from `36.88` to `33.14 min` (with slightly higher coolant flow `84.18 L/min`) brings cooling duty under `140 kW` and impurity below `0.5%` while sacrificing only `~1.1%` yield.
- **Q3:** With only 1 center point, there are zero replicate degrees of freedom ($\text{df}_{\text{PE}} = 0$), so **Pure Error** and **Lack-of-Fit** cannot be separated from residual error.
- **Q4:** Relax one or more specification bounds based on economic/safety priority, adjust response weights $w_i$, or expand the physical operating region (e.g., upgrade heat exchanger capacity) and re-run DOE experiments.
