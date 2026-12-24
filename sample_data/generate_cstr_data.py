"""Generate a physics-informed synthetic exothermic CSTR fault dataset.

Produces `sample_data/cstr_fault_dataset_ready.csv` with realistic closed-loop
dynamics, ISA-5.1 tag columns matching the default CSTR P&ID flowsheet, and
5 labeled process states (Normal + 4 distinct fault scenarios).
"""

from __future__ import annotations

import os
from pathlib import Path
import numpy as np
import pandas as pd


FAULT_NAMES = {
    0: "Normal",
    1: "Cooling_Valve_Stuck",
    2: "Feed_Temp_Disturbance",
    3: "Jacket_Fouling",
    4: "Level_Sensor_Drift",
}


def generate_cstr_dataset(seed: int = 42, n_steps: int = 1500) -> pd.DataFrame:
    rng = np.random.default_rng(seed)

    # Nominal steady-state operating targets
    T_sp = 350.0        # Reactor temp setpoint (K)
    L_sp = 60.0         # Reactor level setpoint (%)
    F_in_nom = 100.0    # Feed flowrate (L/min)
    T_in_nom = 305.0    # Feed temperature (K)
    C_in_nom = 1.0      # Feed concentration (mol/L)
    T_c_in = 295.0      # Coolant supply temperature (K)

    # Dynamic states
    T = T_sp
    T_j = 316.0         # Jacket temperature (K)
    L = L_sp            # True tank level (%)
    C_A = 0.26          # Concentration of A (mol/L)
    P = 2.10            # Reactor pressure (bar)

    # Controller integral terms
    tc_int = 50.0
    lc_int = 50.0

    # Schedule of fault episodes: (start, end, fault_id)
    episodes = [
        (0, 360, 0),       # Normal baseline (good for PCA training)
        (360, 520, 1),     # Fault 1: Cooling Valve V-3 Stuck at 24%
        (520, 620, 0),     # Recovery / Normal
        (620, 790, 2),     # Fault 2: Feed Temp Disturbance (+22 K)
        (790, 890, 0),     # Recovery / Normal
        (890, 1080, 3),    # Fault 3: Jacket Heat Exchanger Fouling
        (1080, 1180, 0),   # Recovery / Normal
        (1180, 1340, 4),   # Fault 4: Level Sensor LT-101 Drift
        (1340, n_steps, 0) # Final Normal
    ]

    fault_ids = np.zeros(n_steps, dtype=int)
    for start, end, fid in episodes:
        fault_ids[start:end] = fid

    records = []
    dt = 0.25  # integration step (min)

    for step in range(n_steps):
        fid = int(fault_ids[step])

        # Compute smooth ramp factor within active fault episode
        ramp = 0.0
        if fid != 0:
            ep_start = next(s for s, e, f in episodes if s <= step < e and f == fid)
            ramp = min(1.0, (step - ep_start) / 25.0)

        # Feed disturbances (small natural process variations)
        F_in = F_in_nom + 1.8 * np.sin(step / 35.0) + rng.normal(0, 0.45)
        T_in = T_in_nom + 0.6 * np.cos(step / 50.0) + rng.normal(0, 0.18)
        if fid == 2:
            T_in += 24.0 * ramp

        # Level measurement (with optional sensor drift fault)
        L_drift = 16.0 * ramp if fid == 4 else 0.0
        L_meas = np.clip(L + L_drift + rng.normal(0, 0.15), 0.0, 100.0)

        # Temperature measurement
        T_meas = T + rng.normal(0, 0.14)

        # PI Temperature Controller (TC-101 -> manipulates V-3 cooling valve)
        err_T = T_meas - T_sp
        tc_int = np.clip(tc_int + 0.42 * err_T * dt, 0.0, 100.0)
        tc_op = float(np.clip(tc_int + 3.2 * err_T, 0.0, 100.0))

        # PI Level Controller (LC-101 -> manipulates V-2 outlet valve)
        err_L = L_meas - L_sp
        lc_int = np.clip(lc_int + 0.35 * err_L * dt, 0.0, 100.0)
        lc_op = float(np.clip(lc_int + 2.2 * err_L, 0.0, 100.0))

        # Actual valve positions (V-3 sticks during Fault 1)
        v3_pos = 22.0 if (fid == 1 and ramp > 0.15) else tc_op
        v2_pos = lc_op

        # Coolant flowrate driven by V-3
        F_c = np.clip(1.6 * v3_pos + rng.normal(0, 0.35), 5.0, 165.0)

        # Outlet flowrate driven by V-2
        F_out = np.clip(2.0 * v2_pos + rng.normal(0, 0.3), 10.0, 200.0)

        # Heat transfer coefficient degrades under Jacket Fouling (Fault 3)
        UA_factor = 1.0 - 0.52 * ramp if fid == 3 else 1.0

        # Simplified exothermic Arrhenius rate
        k_rxn = 0.28 * np.exp(22.0 * (1.0 - T_sp / max(T, 280.0)))
        r_A = k_rxn * C_A

        # Volume proportional to true level
        V_eff = max(25.0, L * 1.67)  # ~100 L at 60% level

        # State updates (Euler with damping for realistic stability)
        dL = (F_in - F_out) / 28.0
        L = float(np.clip(L + dL * dt, 15.0, 96.0))

        dC = (F_in / V_eff) * (C_in_nom - C_A) - r_A
        C_A = float(np.clip(C_A + dC * dt + rng.normal(0, 0.0015), 0.02, 0.98))

        Q_gen = 92.0 * r_A
        Q_rem = 0.62 * UA_factor * (T - T_j)
        dT = (F_in / V_eff) * (T_in - T) + Q_gen - Q_rem
        T = float(np.clip(T + dT * dt, 300.0, 415.0))

        dTj = (F_c / 45.0) * (T_c_in - T_j) + 0.85 * Q_rem
        T_j = float(np.clip(T_j + dTj * dt, 290.0, 380.0))

        # Pressure tracks reactor temperature + slight vapor-pressure nonlinearity
        P = float(np.clip(2.10 + 0.038 * (T - T_sp) + 0.0007 * max(0.0, T - T_sp) ** 2 + rng.normal(0, 0.008), 1.2, 5.5))

        records.append({
            "timestamp_min": step,
            "TT-101": round(T_meas, 3),
            "TT-102": round(T_j + rng.normal(0, 0.14), 3),
            "LT-101": round(L_meas, 3),
            "FT-101": round(F_in + rng.normal(0, 0.30), 3),
            "FT-102": round(F_c, 3),
            "PT-101": round(P, 4),
            "AT-101": round(C_A + rng.normal(0, 0.003), 4),
            "TC-101.OP": round(tc_op, 3),
            "LC-101.OP": round(lc_op, 3),
            "fault_id": fid,
            "fault_label": FAULT_NAMES[fid],
        })

    return pd.DataFrame(records)


def main() -> None:
    out_dir = Path(__file__).resolve().parent
    out_path = out_dir / "cstr_fault_dataset_ready.csv"
    df = generate_cstr_dataset()
    df.to_csv(out_path, index=False)
    print(f"Generated {len(df)} rows -> {out_path}")
    print(df["fault_label"].value_counts().to_string())


if __name__ == "__main__":
    main()
