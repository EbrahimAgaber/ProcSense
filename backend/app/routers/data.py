"""Data upload, sample loading, pagination, and cleaning endpoints."""

from __future__ import annotations

import pandas as pd
from fastapi import APIRouter, File, HTTPException, Query, UploadFile

from app.schemas import DataCleanRequest, DatasetRowsResponse, DatasetUploadResponse
from app.services.data_service import (
    build_upload_response,
    clean_dataframe,
    dataframe_to_records,
    parse_uploaded_file,
)
from app.store import SAMPLE_DATA_PATH, store

router = APIRouter(prefix="/api/data", tags=["data"])


@router.post("/upload", response_model=DatasetUploadResponse)
async def upload_dataset(file: UploadFile = File(...)) -> DatasetUploadResponse:
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing filename.")
    content = await file.read()
    try:
        df = parse_uploaded_file(file.filename, content)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if df.empty:
        raise HTTPException(status_code=400, detail="Uploaded dataset is empty.")
    entry = store.put_dataset(file.filename, df)
    return build_upload_response(entry.dataset_id, entry.filename, entry.df)


@router.post("/load-sample", response_model=DatasetUploadResponse)
def load_sample_cstr() -> DatasetUploadResponse:
    if not SAMPLE_DATA_PATH.exists():
        raise HTTPException(
            status_code=404,
            detail=f"Sample dataset not found at {SAMPLE_DATA_PATH}. Run sample_data/generate_cstr_data.py.",
        )
    df = pd.read_csv(SAMPLE_DATA_PATH)
    entry = store.put_dataset("cstr_fault_dataset_ready.csv", df, dataset_id="sample_cstr_v1")
    return build_upload_response(entry.dataset_id, entry.filename, entry.df)


@router.get("/{dataset_id}/rows", response_model=DatasetRowsResponse)
def get_dataset_rows(
    dataset_id: str,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=200, ge=1, le=5000),
) -> DatasetRowsResponse:
    try:
        entry = store.get_dataset(dataset_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    rows = dataframe_to_records(entry.df, offset=offset, limit=limit)
    return DatasetRowsResponse(
        dataset_id=dataset_id,
        total_rows=int(len(entry.df)),
        offset=offset,
        limit=limit,
        rows=rows,
    )


@router.post("/clean", response_model=DatasetUploadResponse)
def clean_dataset(req: DataCleanRequest) -> DatasetUploadResponse:
    try:
        entry = store.get_dataset(req.dataset_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    cleaned = clean_dataframe(entry.df, strategy=req.strategy, columns=req.columns)
    updated = store.put_dataset(entry.filename, cleaned, dataset_id=entry.dataset_id)
    return build_upload_response(updated.dataset_id, updated.filename, updated.df)
