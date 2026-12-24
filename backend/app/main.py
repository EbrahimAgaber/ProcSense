"""FastAPI entry point for Process Intelligence Workbench."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routers import data, fdd

app = FastAPI(
    title="Process Intelligence Workbench API",
    version="0.2.0",
    description="Chemical engineering P&ID, Data/SPC, and ML Fault Detection & Diagnosis engine.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(data.router)
app.include_router(fdd.router)


@app.get("/api/health")
def health_check() -> dict:
    return {"status": "ok", "service": "process-intelligence-workbench"}
