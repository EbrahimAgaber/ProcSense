"""Pydantic schemas for Process Intelligence Workbench API."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class ColumnSummary(BaseModel):
    name: str
    dtype: str
    is_numeric: bool
    missing_count: int
    mean: Optional[float] = None
    std: Optional[float] = None
    min: Optional[float] = None
    max: Optional[float] = None
    q25: Optional[float] = None
    median: Optional[float] = None
    q75: Optional[float] = None


class DatasetUploadResponse(BaseModel):
    dataset_id: str
    filename: str
    rows: int
    cols: int
    columns: List[ColumnSummary]
    preview: List[Dict[str, Any]]


class DatasetRowsResponse(BaseModel):
    dataset_id: str
    total_rows: int
    offset: int
    limit: int
    rows: List[Dict[str, Any]]


class DataCleanRequest(BaseModel):
    dataset_id: str
    strategy: Literal["drop", "ffill", "mean", "median"] = "ffill"
    columns: Optional[List[str]] = None


class PCARequest(BaseModel):
    dataset_id: str
    feature_columns: List[str]
    label_column: Optional[str] = None
    normal_label: Optional[str] = "Normal"
    n_components: Optional[int] = None
    variance_threshold: float = Field(default=0.90, ge=0.5, le=0.999)
    confidence: float = Field(default=0.99, ge=0.80, le=0.9999)
    baseline_rows: Optional[int] = None


class PCAResponse(BaseModel):
    model_id: str
    dataset_id: str
    feature_columns: List[str]
    n_components: int
    explained_variance_ratio: List[float]
    cumulative_variance: List[float]
    t2_limit: float
    spe_limit: float
    t2_values: List[float]
    spe_values: List[float]
    t2_alarms: List[bool]
    spe_alarms: List[bool]
    timestamps: List[Any]
    labels: Optional[List[str]] = None
    # Per-row contributions cached on server; also return summary stats
    alarm_rate_normal: Optional[float] = None
    detection_rate_fault: Optional[float] = None


class PCAContributionRequest(BaseModel):
    model_id: str
    row_index: int


class PCAContributionResponse(BaseModel):
    row_index: int
    t2_value: float
    spe_value: float
    t2_limit: float
    spe_limit: float
    t2_contributions: Dict[str, float]
    spe_contributions: Dict[str, float]
    top_sensor: str


class TagAlarmLimit(BaseModel):
    column: str
    tag_id: str
    lo: Optional[float] = None
    hi: Optional[float] = None
    lolo: Optional[float] = None
    hihi: Optional[float] = None


class SupervisedFDDRequest(BaseModel):
    dataset_id: str
    feature_columns: List[str]
    label_column: str
    normal_label: str = "Normal"
    model_type: Literal["random_forest", "xgboost", "svm"] = "random_forest"
    split_strategy: Literal["chronological", "stratified"] = "chronological"
    test_size: float = Field(default=0.3, ge=0.1, le=0.5)
    alarm_limits: List[TagAlarmLimit] = Field(default_factory=list)


class EpisodeDetectionDelay(BaseModel):
    fault_label: str
    episode_start_idx: int
    ml_detect_idx: Optional[int] = None
    ml_delay_steps: Optional[int] = None
    alarm_detect_idx: Optional[int] = None
    alarm_delay_steps: Optional[int] = None
    lead_time_advantage: Optional[int] = None


class SupervisedFDDResponse(BaseModel):
    model_id: str
    model_type: str
    split_strategy: str
    classes: List[str]
    accuracy: float
    macro_f1: float
    far: float
    mdr: float
    confusion_matrix: List[List[int]]
    feature_importance: Dict[str, float]
    predictions: List[str]
    prediction_confidence: List[float]
    detection_delays: List[EpisodeDetectionDelay]


class InstrumentNoiseConfig(BaseModel):
    column: str
    instrument_class: Literal["TT", "LT", "FT", "PT", "AT", "OP", "CUSTOM"] = "CUSTOM"
    sigma: float = Field(ge=0.0)


class NoiseStressTestRequest(BaseModel):
    dataset_id: str
    feature_columns: List[str]
    label_column: str
    normal_label: str = "Normal"
    model_type: Literal["random_forest", "xgboost", "svm"] = "random_forest"
    split_strategy: Literal["chronological", "stratified"] = "stratified"
    test_size: float = Field(default=0.3, ge=0.1, le=0.5)
    noise_configs: List[InstrumentNoiseConfig]
    noise_multiplier: float = Field(default=1.0, ge=0.0, le=10.0)
    augmentation_copies: int = Field(default=3, ge=1, le=8)


class NoiseMetricBlock(BaseModel):
    accuracy: float
    macro_f1: float
    far: float
    mdr: float
    confusion_matrix: List[List[int]]


class NoiseStressTestResponse(BaseModel):
    classes: List[str]
    model_type: str
    noise_multiplier: float
    applied_sigmas: Dict[str, float]
    clean_on_clean: NoiseMetricBlock
    clean_on_noisy: NoiseMetricBlock
    augmented_on_noisy: NoiseMetricBlock
    sweep_multipliers: List[float]
    sweep_clean_far: List[float]
    sweep_clean_mdr: List[float]
    sweep_aug_far: List[float]
    sweep_aug_mdr: List[float]
