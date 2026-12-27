# One container for the hosted site: builds the React app, then Django serves it together with the API.
FROM node:22-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 DJANGO_DEBUG=False
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY --from=frontend /app/frontend/dist /app/frontend/dist
RUN DJANGO_SECRET_KEY=build-step-only python manage.py collectstatic --noinput \
    && useradd --system erp && mkdir -p media && chown erp media
USER erp
# 1 worker keeps memory inside Render's free 512 MB.
CMD ["sh", "-c", "python manage.py migrate --noinput && python manage.py setup_live && exec gunicorn config.wsgi:application --bind 0.0.0.0:${PORT:-10000} --workers 1 --threads 4 --timeout 60"]
