"""Fault Detection & Diagnosis (FDD) API endpoints."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.schemas import (
    NoiseStressTestRequest,
    NoiseStressTestResponse,
    PCAContributionRequest,
    PCAContributionResponse,
    PCARequest,
    PCAResponse,
    SupervisedFDDRequest,
    SupervisedFDDResponse,
)
from app.services.fdd_service import (
    compute_pca_contributions,
    fit_pca_monitoring,
    run_noise_stress_test,
    train_supervised_fdd,
)

router = APIRouter(prefix="/api/fdd", tags=["fdd"])


@router.post("/pca", response_model=PCAResponse)
def run_pca(req: PCARequest) -> PCAResponse:
    try:
        return fit_pca_monitoring(req)
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/pca/contributions", response_model=PCAContributionResponse)
def get_pca_contributions(req: PCAContributionRequest) -> PCAContributionResponse:
    try:
        return compute_pca_contributions(req.model_id, req.row_index)
    except (KeyError, IndexError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/supervised/train", response_model=SupervisedFDDResponse)
def train_supervised(req: SupervisedFDDRequest) -> SupervisedFDDResponse:
    try:
        return train_supervised_fdd(req)
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/noise-stress-test", response_model=NoiseStressTestResponse)
def noise_stress_test(req: NoiseStressTestRequest) -> NoiseStressTestResponse:
    try:
        return run_noise_stress_test(req)
    except (KeyError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
