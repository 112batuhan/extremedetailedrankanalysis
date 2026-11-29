# Türkiye Skill Index: dashboard + live map predictor.
# Build:  docker build -t tr-skill .
# Run:    docker run -p 8765:8765 -e OTR_API_KEY=... -e OSU_CLIENT_ID=... -e OSU_CLIENT_SECRET=... tr-skill
# Railway sets PORT itself; set the three API variables in the service's Variables tab.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=8765 \
    CACHE_DIR=/tmp/api-cache

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Only what the server needs: code, the fitted model snapshot, the dashboard and the example pool.
COPY api.py analyze.py serve.py mapclass.py skills.py ./
# tuned map-classifier settings (calibrate.py); the rest of data/ stays out
COPY data/mapclass_params.json data/
COPY model/ model/
COPY dashboard/ dashboard/
COPY pools/ pools/

RUN useradd --create-home app && mkdir -p /tmp/api-cache && chown app /tmp/api-cache
USER app

EXPOSE 8765
CMD ["python", "serve.py"]
