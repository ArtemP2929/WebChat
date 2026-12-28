# ---------- stage 1: build the React frontend ----------
FROM node:20-alpine AS frontend
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm install
COPY frontend/ ./
RUN npm run build

# ---------- stage 2: Python backend serving API + built frontend ----------
FROM python:3.12-slim
WORKDIR /app

COPY backend/requirements.txt backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY backend/ backend/
COPY static/ static/
COPY --from=frontend /app/frontend/dist frontend/dist

ENV PORT=8000 \
    DB_PATH=/app/data/messenger.db \
    UPLOAD_DIR=/app/data/uploads
RUN mkdir -p /app/data

EXPOSE 8000
WORKDIR /app/backend
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
