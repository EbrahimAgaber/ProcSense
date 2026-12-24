# ProcSense Commercial & Academic Licensing Decision Guide

> **Owner Action Required:** No `LICENSE` file has been committed automatically. Select **Option A** or **Option B** below, review with legal counsel if required, and commit the corresponding `LICENSE` file at the repository root before distributing commercial pilot builds.

---

## Why This Decision Matters Before Paid Pilots

Chemical engineering consultancies and university departments have distinct procurement expectations:
- **Consultancies (Commercial Revenue):** Require unambiguous commercial usage rights, NDA/air-gapped deployment guarantees, and paid support/enterprise SLAs. Without a clear commercial boundary, a public repository risks unmonetized commercial forks.
- **Universities (Academic Adoption & Pipeline):** Require frictionless, zero-cost permission for classroom instruction, student homework, and non-commercial academic research.

---

## Recommended Options

### Option A: Source-Available License (Recommended for Consultancy-Led Monetization)

**Suggested Licenses:**
- **PolyForm Noncommercial License 1.0.0** (free for universities, students, and non-commercial academic research; commercial consultancy & plant use requires a paid ProcSense Commercial License), **OR**
- **Business Source License (BSL 1.1)** (source-available with a 3–4 year Change Date converting to Apache-2.0, permitting academic/non-production evaluation while requiring a commercial license for client billable engineering work).

| Dimension | Impact |
| :--- | :--- |
| **University Adoption** | Free and frictionless for teaching labs (`docs/academic_labs/`) and student coursework. |
| **Consultancy Revenue Protection** | Strongly protects commercial value of the entire platform (P&ID, FDD, SPC, Multi-Response DOE, Audit Reports). |
| **Client Legal Friction** | Low — firms receive a clean commercial license agreement with air-gapped Docker deployment. |
| **Open-Source Community Contributions** | Moderate (not OSI-approved open source until BSL Change Date). |

---

### Option B: Open-Core Dual Model (MIT Core + Commercial Enterprise Modules)

**Structure:**
- **MIT or Apache-2.0** for the core single-user workbench (P&ID Studio, Worksheet, basic PCA/SPC, single-response DOE).
- **Commercial Proprietary License** (separate private package or `enterprise/` directory) for billable consultancy & enterprise features: Branded Audit Report Export, Multi-Response DOE Desirability, Multi-User RBAC/Cloud Storage Adapters, and Live OPC-UA/MQTT Historian Connectors.

| Dimension | Impact |
| :--- | :--- |
| **University Adoption** | Maximum adoption and citation friendliness (OSI-approved core). |
| **Consultancy Revenue Protection** | Protects enterprise & billable-output features; requires maintaining a clean boundary between open core and commercial modules. |
| **Client Legal Friction** | Very low for evaluation; paid tier upgrades cleanly when consultancies want branded deliverables and team workspaces. |
| **Engineering Overhead** | Higher — requires enforcing module licensing boundaries and maintaining separate commercial packaging. |

---

## Next Steps for Repository Owner

1. Decide between **Option A (PolyForm Noncommercial 1.0.0 / BSL 1.1)** and **Option B (Open-Core MIT + Commercial)**.
2. Commit the chosen `LICENSE` file (and `COMMERCIAL_LICENSE.md` contact terms if applicable) at the repository root.
3. Update the `"license"` field in `package.json` to match (e.g., `"SEE LICENSE IN LICENSE"` for source-available/dual-license, or `"MIT"` for open-core).
