"""Hybrid local disk + in-memory session store for datasets and trained FDD models."""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd


BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_CACHE_DIR = BACKEND_DIR / ".session_cache"
DATA_CACHE_DIR.mkdir(parents=True, exist_ok=True)
SAMPLE_DATA_PATH = REPO_ROOT / "sample_data" / "cstr_fault_dataset_ready.csv"


@dataclass
class DatasetEntry:
    dataset_id: str
    filename: str
    df: pd.DataFrame


@dataclass
class PCAModelEntry:
    model_id: str
    dataset_id: str
    feature_columns: List[str]
    mean: np.ndarray
    std: np.ndarray
    components: np.ndarray        # shape (k, p)
    eigenvalues: np.ndarray       # shape (k,)
    t2_limit: float
    spe_limit: float
    t2_values: np.ndarray
    spe_values: np.ndarray
    x_scaled: np.ndarray          # shape (n, p)


@dataclass
class SupervisedModelEntry:
    model_id: str
    dataset_id: str
    model_type: str
    feature_columns: List[str]
    label_column: str
    classes: List[str]
    model: Any
    scaler: Any


class SessionStore:
    def __init__(self) -> None:
        self.datasets: Dict[str, DatasetEntry] = {}
        self.pca_models: Dict[str, PCAModelEntry] = {}
        self.supervised_models: Dict[str, SupervisedModelEntry] = {}

    def put_dataset(self, filename: str, df: pd.DataFrame, dataset_id: Optional[str] = None) -> DatasetEntry:
        ds_id = dataset_id or f"ds_{uuid.uuid4().hex[:10]}"
        entry = DatasetEntry(dataset_id=ds_id, filename=filename, df=df)
        self.datasets[ds_id] = entry
        # Persist lightweight parquet/csv copy to session cache
        try:
            df.to_csv(DATA_CACHE_DIR / f"{ds_id}.csv", index=False)
            meta = {"dataset_id": ds_id, "filename": filename}
            (DATA_CACHE_DIR / f"{ds_id}.meta.json").write_text(json.dumps(meta), encoding="utf-8")
        except Exception:
            pass
        return entry

    def get_dataset(self, dataset_id: str) -> DatasetEntry:
        if dataset_id in self.datasets:
            return self.datasets[dataset_id]
        csv_path = DATA_CACHE_DIR / f"{dataset_id}.csv"
        meta_path = DATA_CACHE_DIR / f"{dataset_id}.meta.json"
        if csv_path.exists():
            df = pd.read_csv(csv_path)
            filename = f"{dataset_id}.csv"
            if meta_path.exists():
                filename = json.loads(meta_path.read_text(encoding="utf-8")).get("filename", filename)
            entry = DatasetEntry(dataset_id=dataset_id, filename=filename, df=df)
            self.datasets[dataset_id] = entry
            return entry
        raise KeyError(f"Dataset '{dataset_id}' not found in session store.")

    def put_pca_model(self, entry: PCAModelEntry) -> PCAModelEntry:
        self.pca_models[entry.model_id] = entry
        return entry

    def get_pca_model(self, model_id: str) -> PCAModelEntry:
        if model_id not in self.pca_models:
            raise KeyError(f"PCA model '{model_id}' not found.")
        return self.pca_models[model_id]

    def put_supervised_model(self, entry: SupervisedModelEntry) -> SupervisedModelEntry:
        self.supervised_models[entry.model_id] = entry
        return entry

    def get_supervised_model(self, model_id: str) -> SupervisedModelEntry:
        if model_id not in self.supervised_models:
            raise KeyError(f"Supervised model '{model_id}' not found.")
        return self.supervised_models[model_id]


store = SessionStore()
