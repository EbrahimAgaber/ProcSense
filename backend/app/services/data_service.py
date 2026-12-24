"""Dataset parsing, summary statistics, and cleaning utilities."""

from __future__ import annotations

import io
from typing import Any, Dict, List, Optional

import numpy as np
import pandas as pd

from app.schemas import ColumnSummary, DatasetUploadResponse


def parse_uploaded_file(filename: str, content: bytes) -> pd.DataFrame:
    lower = filename.lower()
    if lower.endswith(".csv") or lower.endswith(".txt"):
        df = pd.read_csv(io.BytesIO(content))
    elif lower.endswith(".xlsx") or lower.endswith(".xls"):
        df = pd.read_excel(io.BytesIO(content))
    else:
        raise ValueError("Unsupported file format. Please upload CSV or Excel (.xlsx/.xls).")

    # Normalize column names (strip surrounding whitespace)
    df.columns = [str(c).strip() for c in df.columns]
    return df


def _safe_float(val: Any) -> Optional[float]:
    if val is None or (isinstance(val, float) and (np.isnan(val) or np.isinf(val))):
        return None
    try:
        return round(float(val), 6)
    except Exception:
        return None


def summarize_dataframe(df: pd.DataFrame) -> List[ColumnSummary]:
    summaries: List[ColumnSummary] = []
    for col in df.columns:
        series = df[col]
        is_num = bool(pd.api.types.is_numeric_dtype(series))
        missing = int(series.isna().sum())
        if is_num and series.notna().any():
            clean = series.dropna()
            summaries.append(
                ColumnSummary(
                    name=str(col),
                    dtype=str(series.dtype),
                    is_numeric=True,
                    missing_count=missing,
                    mean=_safe_float(clean.mean()),
                    std=_safe_float(clean.std(ddof=1)) if len(clean) > 1 else 0.0,
                    min=_safe_float(clean.min()),
                    max=_safe_float(clean.max()),
                    q25=_safe_float(clean.quantile(0.25)),
                    median=_safe_float(clean.median()),
                    q75=_safe_float(clean.quantile(0.75)),
                )
            )
        else:
            summaries.append(
                ColumnSummary(
                    name=str(col),
                    dtype=str(series.dtype),
                    is_numeric=is_num,
                    missing_count=missing,
                )
            )
    return summaries


def dataframe_to_records(df: pd.DataFrame, offset: int = 0, limit: int = 200) -> List[Dict[str, Any]]:
    sliced = df.iloc[offset : offset + limit].copy()
    # Replace NaN/inf with None for valid JSON
    sliced = sliced.replace([np.inf, -np.inf], np.nan)
    records = sliced.where(pd.notna(sliced), None).to_dict(orient="records")
    # Ensure native Python scalar types
    cleaned_records: List[Dict[str, Any]] = []
    for row in records:
        cleaned_records.append({
            str(k): (v.item() if hasattr(v, "item") else v)
            for k, v in row.items()
        })
    return cleaned_records


def build_upload_response(dataset_id: str, filename: str, df: pd.DataFrame) -> DatasetUploadResponse:
    return DatasetUploadResponse(
        dataset_id=dataset_id,
        filename=filename,
        rows=int(len(df)),
        cols=int(len(df.columns)),
        columns=summarize_dataframe(df),
        preview=dataframe_to_records(df, offset=0, limit=100),
    )


def clean_dataframe(df: pd.DataFrame, strategy: str, columns: Optional[List[str]] = None) -> pd.DataFrame:
    result = df.copy()
    target_cols = columns if columns else list(result.columns)
    target_cols = [c for c in target_cols if c in result.columns]

    if strategy == "drop":
        result = result.dropna(subset=target_cols).reset_index(drop=True)
    elif strategy == "ffill":
        result[target_cols] = result[target_cols].ffill().bfill()
    elif strategy == "mean":
        for c in target_cols:
            if pd.api.types.is_numeric_dtype(result[c]):
                result[c] = result[c].fillna(result[c].mean())
    elif strategy == "median":
        for c in target_cols:
            if pd.api.types.is_numeric_dtype(result[c]):
                result[c] = result[c].fillna(result[c].median())
    return result
