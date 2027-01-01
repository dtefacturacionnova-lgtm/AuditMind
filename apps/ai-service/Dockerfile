FROM python:3.12-slim

WORKDIR /app

# System deps — gcc for scipy/numpy compilation, libpq-dev for asyncpg
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    g++ \
    libpq-dev \
    && rm -rf /var/lib/apt/lists/*

# Install Python dependencies first (layer cache)
COPY requirements.txt constraints.txt ./
RUN pip install --no-cache-dir -r requirements.txt -c constraints.txt

# Copy source code
COPY . .

EXPOSE 8000

# Shell form (not exec) so $PORT and $HOST are expanded.
# Por defecto escucha SOLO en 127.0.0.1 (revisión de seguridad 2026-12-03): el servicio de IA es interno y su única barrera de red es no estar expuesto.
# Dentro de un contenedor 127.0.0.1 no es alcanzable desde fuera: si de verdad se necesita (Railway, docker run -p), definir HOST=0.0.0.0 EXPLÍCITAMENTE
# y publicar el puerto solo en la interfaz interna (p. ej. -p 127.0.0.1:8000:8000). Además exige INTERNAL_API_KEY (no arranca sin ella).
CMD uvicorn main:app --host ${HOST:-127.0.0.1} --port ${PORT:-8000}
