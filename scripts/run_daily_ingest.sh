#!/bin/zsh
set -euo pipefail

PROJECT_DIR="/Users/enriquesantisteban/Desktop/Proyectos/SmartSoil5G"
LOG_DIR="$PROJECT_DIR/logs"
mkdir -p "$LOG_DIR"

export DB_PASS="Enrique.2025"
export PATH="/usr/local/mysql/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

cd "$PROJECT_DIR"
source "$PROJECT_DIR/venv/bin/activate"

echo "=== Inicio ingesta: $(date '+%Y-%m-%d %H:%M:%S') ===" >> "$LOG_DIR/ingest_17h.log"
python -u "$PROJECT_DIR/scripts/ingest.py" >> "$LOG_DIR/ingest_17h.log" 2>&1
echo "=== Fin ingesta: $(date '+%Y-%m-%d %H:%M:%S') ===" >> "$LOG_DIR/ingest_17h.log"
