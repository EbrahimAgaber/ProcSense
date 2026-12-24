# Process Intelligence Workbench

An integrated chemical engineering platform unifying **Interactive P&ID Design (ISA-5.1)**, **Data Worksheet & Tag Mapping**, and **Machine Learning Fault Detection & Diagnosis (FDD)** with **Live P&ID Replay**.

## Quick Start

### 1. Start the FastAPI Backend
```powershell
cd backend
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

### 2. Start the React + Vite Frontend
```powershell
cd frontend
npm run dev
```

Open **http://localhost:5173**. The built-in physics-informed Exothermic CSTR dataset (`sample_data/cstr_fault_dataset_ready.csv`) and matching ISA-5.1 CSTR P&ID flowsheet load automatically so you can immediately scrub **Live P&ID Replay**, run **PCA ($T^2$/SPE) + Contribution Plots**, train **Random Forest / XGBoost / SVM** with Detection Delay vs. Plant Alarms, and run the **Sim-to-Real Noise Stress-Test**.
