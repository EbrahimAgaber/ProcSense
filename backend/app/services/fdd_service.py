"""Fault Detection & Diagnosis (FDD) algorithms:
1. Unsupervised PCA with Hotelling's T^2, SPE (Q-statistic), and Contribution Plots.
2. Supervised classifiers (Random Forest, XGBoost, SVM) with Detection Delay vs. Plant Alarms.
3. Sim-to-Real Instrument-Specific Gaussian Noise Stress-Test (FAR & MDR).
"""

from __future__ import annotations

import uuid
from typing import Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
from scipy.stats import f as f_dist
from scipy.stats import norm
from sklearn.decomposition import PCA
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import LabelEncoder, StandardScaler
from sklearn.svm import SVC
from xgboost import XGBClassifier

from app.schemas import (
    EpisodeDetectionDelay,
    NoiseMetricBlock,
    NoiseStressTestRequest,
    NoiseStressTestResponse,
    PCAContributionResponse,
    PCARequest,
    PCAResponse,
    SupervisedFDDRequest,
    SupervisedFDDResponse,
    TagAlarmLimit,
)
from app.store import PCAModelEntry, SupervisedModelEntry, store


def _prepare_numeric_matrix(df: pd.DataFrame, columns: List[str]) -> np.ndarray:
    sub = df[columns].apply(pd.to_numeric, errors="coerce")
    sub = sub.ffill().bfill().fillna(0.0)
    return sub.to_numpy(dtype=float)


def fit_pca_monitoring(req: PCARequest) -> PCAResponse:
    ds = store.get_dataset(req.dataset_id)
    df = ds.df
    cols = [c for c in req.feature_columns if c in df.columns]
    if len(cols) < 2:
        raise ValueError("PCA requires at least 2 numeric feature columns.")

    X_all = _prepare_numeric_matrix(df, cols)
    n_total, p = X_all.shape

    # Determine Normal baseline rows for fitting PCA
    normal_mask = np.zeros(n_total, dtype=bool)
    labels_list: Optional[List[str]] = None
    if req.label_column and req.label_column in df.columns:
        labels_list = df[req.label_column].astype(str).tolist()
        if req.normal_label:
            normal_mask = np.array([lbl == req.normal_label for lbl in labels_list], dtype=bool)

    if normal_mask.sum() >= max(10, p + 2):
        X_train = X_all[normal_mask]
    else:
        n_base = req.baseline_rows or max(20, int(n_total * 0.25))
        n_base = min(n_base, n_total)
        X_train = X_all[:n_base]

    mean = X_train.mean(axis=0)
    std = X_train.std(axis=0, ddof=1)
    std = np.where(std < 1e-9, 1.0, std)

    X_train_scaled = (X_train - mean) / std
    X_all_scaled = (X_all - mean) / std

    pca_full = PCA(n_components=min(p, len(X_train_scaled)))
    pca_full.fit(X_train_scaled)

    cum_var = np.cumsum(pca_full.explained_variance_ratio_)
    if req.n_components is not None:
        k = max(1, min(req.n_components, p - 1 if p > 1 else 1))
    else:
        idx = int(np.searchsorted(cum_var, req.variance_threshold)) + 1
        k = max(1, min(idx, p - 1 if p > 1 else 1))

    P_loadings = pca_full.components_[:k]  # (k, p)
    eigvals = np.maximum(pca_full.explained_variance_[:k], 1e-9)

    # Scores & Residuals for all samples
    T_scores = X_all_scaled @ P_loadings.T
    X_hat = T_scores @ P_loadings
    E_res = X_all_scaled - X_hat

    t2_vals = np.sum((T_scores ** 2) / eigvals, axis=1)
    spe_vals = np.sum(E_res ** 2, axis=1)

    # Hotelling's T^2 upper control limit (F-distribution)
    n_tr = len(X_train_scaled)
    if n_tr > k:
        f_crit = float(f_dist.ppf(req.confidence, k, n_tr - k))
        t2_limit = (k * (n_tr - 1) * (n_tr + 1)) / (n_tr * (n_tr - k)) * f_crit
    else:
        t2_limit = float(np.percentile(t2_vals[:n_tr], req.confidence * 100.0))

    # Jackson-Mudholkar SPE (Q-statistic) upper control limit
    rem_eigvals = pca_full.explained_variance_[k:]
    if len(rem_eigvals) > 0 and np.sum(rem_eigvals) > 1e-12:
        theta1 = float(np.sum(rem_eigvals))
        theta2 = float(np.sum(rem_eigvals ** 2))
        theta3 = float(np.sum(rem_eigvals ** 3))
        h0 = 1.0 - (2.0 * theta1 * theta3) / (3.0 * (theta2 ** 2) + 1e-12)
        h0 = max(h0, 0.05)
        c_alpha = float(norm.ppf(req.confidence))
        term = (c_alpha * np.sqrt(2.0 * theta2 * (h0 ** 2)) / theta1) + 1.0 + (
            theta2 * h0 * (h0 - 1.0) / (theta1 ** 2)
        )
        spe_limit = float(theta1 * (max(term, 1e-6) ** (1.0 / h0)))
    else:
        spe_train = spe_vals[normal_mask] if normal_mask.any() else spe_vals[:n_tr]
        spe_limit = float(np.percentile(spe_train, req.confidence * 100.0))

    t2_alarms = (t2_vals > t2_limit).tolist()
    spe_alarms = (spe_vals > spe_limit).tolist()

    # Detection & false alarm rates if labels exist
    alarm_rate_normal: Optional[float] = None
    detection_rate_fault: Optional[float] = None
    if labels_list is not None and req.normal_label:
        any_alarm = (t2_vals > t2_limit) | (spe_vals > spe_limit)
        if normal_mask.any():
            alarm_rate_normal = round(float(any_alarm[normal_mask].mean()), 4)
        fault_mask = ~normal_mask
        if fault_mask.any():
            detection_rate_fault = round(float(any_alarm[fault_mask].mean()), 4)

    model_id = f"pca_{uuid.uuid4().hex[:10]}"
    store.put_pca_model(
        PCAModelEntry(
            model_id=model_id,
            dataset_id=req.dataset_id,
            feature_columns=cols,
            mean=mean,
            std=std,
            components=P_loadings,
            eigenvalues=eigvals,
            t2_limit=float(t2_limit),
            spe_limit=float(spe_limit),
            t2_values=t2_vals,
            spe_values=spe_vals,
            x_scaled=X_all_scaled,
        )
    )

    time_col = next((c for c in df.columns if "time" in c.lower()), None)
    timestamps = df[time_col].tolist() if time_col else list(range(n_total))

    return PCAResponse(
        model_id=model_id,
        dataset_id=req.dataset_id,
        feature_columns=cols,
        n_components=k,
        explained_variance_ratio=[round(float(v), 5) for v in pca_full.explained_variance_ratio_[:k]],
        cumulative_variance=[round(float(v), 5) for v in cum_var[:k]],
        t2_limit=round(float(t2_limit), 4),
        spe_limit=round(float(spe_limit), 4),
        t2_values=[round(float(v), 4) for v in t2_vals],
        spe_values=[round(float(v), 4) for v in spe_vals],
        t2_alarms=t2_alarms,
        spe_alarms=spe_alarms,
        timestamps=timestamps,
        labels=labels_list,
        alarm_rate_normal=alarm_rate_normal,
        detection_rate_fault=detection_rate_fault,
    )


def compute_pca_contributions(model_id: str, row_index: int) -> PCAContributionResponse:
    m = store.get_pca_model(model_id)
    if row_index < 0 or row_index >= len(m.x_scaled):
        raise IndexError(f"row_index {row_index} out of bounds (0..{len(m.x_scaled)-1}).")

    x = m.x_scaled[row_index]  # (p,)
    P = m.components           # (k, p)
    lam_inv = 1.0 / m.eigenvalues

    # Complete decomposition contribution for T^2: c_j = (M^{1/2} x)_j^2
    # where M = P^T Lambda^{-1} P
    half_M_x = (P.T @ (np.sqrt(lam_inv) * (P @ x)))
    t2_contrib = half_M_x ** 2

    # Residual (SPE) contribution: e_j^2
    x_hat = (x @ P.T) @ P
    e = x - x_hat
    spe_contrib = e ** 2

    t2_map = {col: round(float(val), 5) for col, val in zip(m.feature_columns, t2_contrib)}
    spe_map = {col: round(float(val), 5) for col, val in zip(m.feature_columns, spe_contrib)}

    # Combined normalized score to identify primary driving sensor
    t2_norm = t2_contrib / (t2_contrib.sum() + 1e-12)
    spe_norm = spe_contrib / (spe_contrib.sum() + 1e-12)
    combined = 0.5 * t2_norm + 0.5 * spe_norm
    top_sensor = m.feature_columns[int(np.argmax(combined))]

    return PCAContributionResponse(
        row_index=row_index,
        t2_value=round(float(m.t2_values[row_index]), 4),
        spe_value=round(float(m.spe_values[row_index]), 4),
        t2_limit=round(float(m.t2_limit), 4),
        spe_limit=round(float(m.spe_limit), 4),
        t2_contributions=t2_map,
        spe_contributions=spe_map,
        top_sensor=top_sensor,
    )


def _build_classifier(model_type: str, n_classes: int, seed: int = 42):
    if model_type == "random_forest":
        return RandomForestClassifier(
            n_estimators=160,
            max_depth=14,
            min_samples_leaf=2,
            class_weight="balanced_subsample",
            random_state=seed,
            n_jobs=-1,
        )
    if model_type == "xgboost":
        objective = "multi:softprob" if n_classes > 2 else "binary:logistic"
        return XGBClassifier(
            n_estimators=140,
            max_depth=5,
            learning_rate=0.08,
            subsample=0.85,
            colsample_bytree=0.85,
            objective=objective,
            eval_metric="mlogloss" if n_classes > 2 else "logloss",
            random_state=seed,
            n_jobs=-1,
        )
    if model_type == "svm":
        return SVC(
            C=4.0,
            kernel="rbf",
            gamma="scale",
            probability=True,
            class_weight="balanced",
            random_state=seed,
        )
    raise ValueError(f"Unsupported model_type: {model_type}")


def _compute_far_mdr(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    normal_idx: Optional[int],
) -> Tuple[float, float]:
    if normal_idx is None:
        return 0.0, 0.0
    is_normal = y_true == normal_idx
    is_fault = ~is_normal
    far = float(np.mean(y_pred[is_normal] != normal_idx)) if is_normal.any() else 0.0
    mdr = float(np.mean(y_pred[is_fault] == normal_idx)) if is_fault.any() else 0.0
    return round(far, 4), round(mdr, 4)


def _split_indices(
    y: np.ndarray,
    strategy: str,
    test_size: float,
    seed: int = 42,
) -> Tuple[np.ndarray, np.ndarray]:
    n = len(y)
    idx = np.arange(n)
    if strategy == "chronological":
        # Per-class chronological split so every fault class appears in both train and test
        # while preserving strict temporal order inside each class/episode.
        train_parts: List[np.ndarray] = []
        test_parts: List[np.ndarray] = []
        for cls in np.unique(y):
            c_idx = idx[y == cls]
            split_pt = max(1, int(len(c_idx) * (1.0 - test_size)))
            if split_pt >= len(c_idx) and len(c_idx) > 1:
                split_pt = len(c_idx) - 1
            train_parts.append(c_idx[:split_pt])
            test_parts.append(c_idx[split_pt:])
        return np.sort(np.concatenate(train_parts)), np.sort(np.concatenate(test_parts))
    else:
        tr, te = train_test_split(idx, test_size=test_size, stratify=y, random_state=seed)
        return np.sort(tr), np.sort(te)


def _compute_feature_importance(model, model_type: str, X_val: np.ndarray, y_val: np.ndarray, cols: List[str]) -> Dict[str, float]:
    if hasattr(model, "feature_importances_"):
        raw = np.asarray(model.feature_importances_, dtype=float)
    else:
        # Fast permutation importance fallback for RBF SVM
        rng = np.random.default_rng(42)
        base_acc = accuracy_score(y_val, model.predict(X_val))
        raw = np.zeros(len(cols), dtype=float)
        for j in range(len(cols)):
            X_perm = X_val.copy()
            rng.shuffle(X_perm[:, j])
            raw[j] = max(0.0, base_acc - accuracy_score(y_val, model.predict(X_perm)))
    total = float(raw.sum())
    if total > 1e-12:
        raw = raw / total
    return {col: round(float(val), 5) for col, val in zip(cols, raw)}


def _compute_detection_delays(
    df: pd.DataFrame,
    true_labels: List[str],
    pred_labels: List[str],
    normal_label: str,
    alarm_limits: List[TagAlarmLimit],
) -> List[EpisodeDetectionDelay]:
    n = len(true_labels)
    # Build boolean vector of traditional plant alarm triggers
    plant_alarm = np.zeros(n, dtype=bool)
    for lim in alarm_limits:
        if lim.column not in df.columns:
            continue
        vals = pd.to_numeric(df[lim.column], errors="coerce").to_numpy(dtype=float)
        if lim.hi is not None:
            plant_alarm |= vals > lim.hi
        if lim.lo is not None:
            plant_alarm |= vals < lim.lo
        if lim.hihi is not None:
            plant_alarm |= vals > lim.hihi
        if lim.lolo is not None:
            plant_alarm |= vals < lim.lolo

    # Detect contiguous fault episodes
    delays: List[EpisodeDetectionDelay] = []
    i = 0
    while i < n:
        lbl = true_labels[i]
        if lbl != normal_label:
            start = i
            while i < n and true_labels[i] == lbl:
                i += 1
            end = i

            # First ML detection (2 consecutive non-normal predictions for stability)
            ml_det: Optional[int] = None
            for t in range(start, end):
                if pred_labels[t] != normal_label:
                    if t + 1 < end and pred_labels[t + 1] != normal_label:
                        ml_det = t
                        break
                    elif t == end - 1:
                        ml_det = t
                        break

            # First traditional plant alarm
            alarm_det: Optional[int] = None
            for t in range(start, end):
                if plant_alarm[t]:
                    alarm_det = t
                    break

            ml_delay = (ml_det - start) if ml_det is not None else None
            alarm_delay = (alarm_det - start) if alarm_det is not None else None
            lead_adv = (
                (alarm_delay - ml_delay)
                if (ml_delay is not None and alarm_delay is not None)
                else None
            )

            delays.append(
                EpisodeDetectionDelay(
                    fault_label=lbl,
                    episode_start_idx=start,
                    ml_detect_idx=ml_det,
                    ml_delay_steps=ml_delay,
                    alarm_detect_idx=alarm_det,
                    alarm_delay_steps=alarm_delay,
                    lead_time_advantage=lead_adv,
                )
            )
        else:
            i += 1

    return delays


def train_supervised_fdd(req: SupervisedFDDRequest) -> SupervisedFDDResponse:
    ds = store.get_dataset(req.dataset_id)
    df = ds.df
    cols = [c for c in req.feature_columns if c in df.columns]
    if not cols:
        raise ValueError("Select at least one feature column.")
    if req.label_column not in df.columns:
        raise ValueError(f"Label column '{req.label_column}' not found in dataset.")

    X = _prepare_numeric_matrix(df, cols)
    y_str = df[req.label_column].astype(str).to_numpy()
    le = LabelEncoder()
    y = le.fit_transform(y_str)
    classes = [str(c) for c in le.classes_]

    if len(classes) < 2:
        raise ValueError("Supervised FDD requires at least 2 distinct fault/normal classes.")

    tr_idx, te_idx = _split_indices(y, req.split_strategy, req.test_size)

    scaler = StandardScaler()
    X_tr = scaler.fit_transform(X[tr_idx])
    X_te = scaler.transform(X[te_idx])
    X_all_scaled = scaler.transform(X)

    model = _build_classifier(req.model_type, len(classes))
    model.fit(X_tr, y[tr_idx])

    y_te_pred = model.predict(X_te)
    all_pred_idx = model.predict(X_all_scaled)
    all_probs = model.predict_proba(X_all_scaled)
    confidences = np.max(all_probs, axis=1)

    normal_idx = classes.index(req.normal_label) if req.normal_label in classes else None
    far, mdr = _compute_far_mdr(y[te_idx], y_te_pred, normal_idx)

    cm = confusion_matrix(y[te_idx], y_te_pred, labels=list(range(len(classes)))).tolist()
    acc = round(float(accuracy_score(y[te_idx], y_te_pred)), 4)
    mf1 = round(float(f1_score(y[te_idx], y_te_pred, average="macro", zero_division=0)), 4)

    feat_imp = _compute_feature_importance(model, req.model_type, X_te, y[te_idx], cols)

    pred_labels = [classes[int(i)] for i in all_pred_idx]
    delays = _compute_detection_delays(
        df=df,
        true_labels=y_str.tolist(),
        pred_labels=pred_labels,
        normal_label=req.normal_label,
        alarm_limits=req.alarm_limits,
    )

    model_id = f"fdd_{uuid.uuid4().hex[:10]}"
    store.put_supervised_model(
        SupervisedModelEntry(
            model_id=model_id,
            dataset_id=req.dataset_id,
            model_type=req.model_type,
            feature_columns=cols,
            label_column=req.label_column,
            classes=classes,
            model=model,
            scaler=scaler,
        )
    )

    return SupervisedFDDResponse(
        model_id=model_id,
        model_type=req.model_type,
        split_strategy=req.split_strategy,
        classes=classes,
        accuracy=acc,
        macro_f1=mf1,
        far=far,
        mdr=mdr,
        confusion_matrix=cm,
        feature_importance=feat_imp,
        predictions=pred_labels,
        prediction_confidence=[round(float(c), 4) for c in confidences],
        detection_delays=delays,
    )


def _evaluate_block(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    n_classes: int,
    normal_idx: Optional[int],
) -> NoiseMetricBlock:
    far, mdr = _compute_far_mdr(y_true, y_pred, normal_idx)
    return NoiseMetricBlock(
        accuracy=round(float(accuracy_score(y_true, y_pred)), 4),
        macro_f1=round(float(f1_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        far=far,
        mdr=mdr,
        confusion_matrix=confusion_matrix(y_true, y_pred, labels=list(range(n_classes))).tolist(),
    )


def run_noise_stress_test(req: NoiseStressTestRequest) -> NoiseStressTestResponse:
    ds = store.get_dataset(req.dataset_id)
    df = ds.df
    cols = [c for c in req.feature_columns if c in df.columns]
    if not cols:
        raise ValueError("Select at least one feature column for noise stress-testing.")
    if req.label_column not in df.columns:
        raise ValueError(f"Label column '{req.label_column}' not found.")

    X = _prepare_numeric_matrix(df, cols)
    y_str = df[req.label_column].astype(str).to_numpy()
    le = LabelEncoder()
    y = le.fit_transform(y_str)
    classes = [str(c) for c in le.classes_]
    normal_idx = classes.index(req.normal_label) if req.normal_label in classes else None

    tr_idx, te_idx = _split_indices(y, req.split_strategy, req.test_size)
    X_tr_clean, y_tr = X[tr_idx], y[tr_idx]
    X_te_clean, y_te = X[te_idx], y[te_idx]

    # Map configured per-column base sigma
    sigma_lookup = {cfg.column: cfg.sigma for cfg in req.noise_configs}
    base_sigmas = np.array([sigma_lookup.get(c, 0.0) for c in cols], dtype=float)
    applied_sigmas = base_sigmas * req.noise_multiplier

    rng = np.random.default_rng(123)

    # 1. Clean-trained model
    scaler_clean = StandardScaler()
    X_tr_clean_s = scaler_clean.fit_transform(X_tr_clean)
    X_te_clean_s = scaler_clean.transform(X_te_clean)

    clean_model = _build_classifier(req.model_type, len(classes), seed=42)
    clean_model.fit(X_tr_clean_s, y_tr)

    # 2. Noise-augmented model (clean + noisy copies across 0.5x..1.5x of target noise)
    aug_X_list = [X_tr_clean]
    aug_y_list = [y_tr]
    for copy_i in range(req.augmentation_copies):
        scale_factor = 0.6 + 0.45 * copy_i / max(1, req.augmentation_copies - 1) if req.augmentation_copies > 1 else 1.0
        noise = rng.normal(0.0, np.maximum(applied_sigmas * scale_factor, 0.0), size=X_tr_clean.shape)
        aug_X_list.append(X_tr_clean + noise)
        aug_y_list.append(y_tr)

    X_tr_aug = np.vstack(aug_X_list)
    y_tr_aug = np.concatenate(aug_y_list)

    scaler_aug = StandardScaler()
    X_tr_aug_s = scaler_aug.fit_transform(X_tr_aug)
    aug_model = _build_classifier(req.model_type, len(classes), seed=42)
    aug_model.fit(X_tr_aug_s, y_tr_aug)

    # Evaluate at requested noise multiplier
    te_noise = rng.normal(0.0, np.maximum(applied_sigmas, 0.0), size=X_te_clean.shape)
    X_te_noisy = X_te_clean + te_noise

    clean_on_clean = _evaluate_block(y_te, clean_model.predict(X_te_clean_s), len(classes), normal_idx)
    clean_on_noisy = _evaluate_block(y_te, clean_model.predict(scaler_clean.transform(X_te_noisy)), len(classes), normal_idx)
    aug_on_noisy = _evaluate_block(y_te, aug_model.predict(scaler_aug.transform(X_te_noisy)), len(classes), normal_idx)

    # Sweep noise severity curve (0x to max(3x, 1.5 * multiplier))
    max_mult = max(3.0, round(req.noise_multiplier * 1.5, 1))
    sweep_multipliers = [round(float(m), 2) for m in np.linspace(0.0, max_mult, 7)]
    sweep_clean_far: List[float] = []
    sweep_clean_mdr: List[float] = []
    sweep_aug_far: List[float] = []
    sweep_aug_mdr: List[float] = []

    for mult in sweep_multipliers:
        sig = base_sigmas * mult
        X_te_m = X_te_clean + rng.normal(0.0, np.maximum(sig, 0.0), size=X_te_clean.shape)
        c_far, c_mdr = _compute_far_mdr(y_te, clean_model.predict(scaler_clean.transform(X_te_m)), normal_idx)
        a_far, a_mdr = _compute_far_mdr(y_te, aug_model.predict(scaler_aug.transform(X_te_m)), normal_idx)
        sweep_clean_far.append(c_far)
        sweep_clean_mdr.append(c_mdr)
        sweep_aug_far.append(a_far)
        sweep_aug_mdr.append(a_mdr)

    return NoiseStressTestResponse(
        classes=classes,
        model_type=req.model_type,
        noise_multiplier=req.noise_multiplier,
        applied_sigmas={c: round(float(s), 5) for c, s in zip(cols, applied_sigmas)},
        clean_on_clean=clean_on_clean,
        clean_on_noisy=clean_on_noisy,
        augmented_on_noisy=aug_on_noisy,
        sweep_multipliers=sweep_multipliers,
        sweep_clean_far=sweep_clean_far,
        sweep_clean_mdr=sweep_clean_mdr,
        sweep_aug_far=sweep_aug_far,
        sweep_aug_mdr=sweep_aug_mdr,
    )
