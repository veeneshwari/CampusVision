# Visioncampus — Python + FastAPI + SQLite + HTML/CSS/JS Architecture

## Technical Stack
- **Frontend**: HTML5, CSS3, Vanilla JavaScript (`frontend/`)
- **Backend**: Python 3.11+ + FastAPI (`backend/main.py`)
- **Database**: SQLite (`database/db.py`)
- **Password Security**: Argon2 via `argon2-cffi`
- **Authentication**: JWT via `PyJWT` (`24h` tokens + `/api/auth/refresh`)
- **QR Generation**: Python `qrcode` + `Pillow`
- **Maps / GPS**: Browser Geolocation API (`navigator.geolocation`) + Haversine campus geo-fence
- **ML Training**: Supervised Logistic Regression, Multinomial Naive Bayes, OLS/Multiple Linear Regression (`ml_training/`)
- **ML Testing**: Holdout Accuracy / Precision / Recall / F1 / R² / MAE & automated evaluation suite (`ml_testing/`)

## Folder Structure
- `frontend/` — Standalone HTML, CSS, and JavaScript portal (all 8 roles, 6 workflows, SVG charts)
- `backend/` — FastAPI server, JWT & RBAC guards, QR generation, API endpoints
- `database/` — SQLite schema, Argon2 hashing, initial seed accounts, live ML retraining query loader
- `ml_training/` — Historical + live dataset builders, model state, and trainers
- `ml_testing/` — Holdout validation metrics, prediction functions, and `unittest` test suite

## Run Locally
```bash
pip install -r requirements.txt
python -m unittest ml_testing/test_models.py
uvicorn backend.main:app --reload --port 8000
```
Open `http://127.0.0.1:8000/`.

## Free-Tier Deployment Options
1. **Render (Web Service - Free Tier)**: Connect repo/folder, Build `pip install -r requirements.txt`, Start `uvicorn backend.main:app --host 0.0.0.0 --port $PORT` (configured in `render.yaml`).
2. **Railway / Koyeb / Fly.io**: Uses `Procfile` (`uvicorn backend.main:app --host 0.0.0.0 --port $PORT`).
3. **PythonAnywhere**: Configure WSGI adapter or run ASGI service.
