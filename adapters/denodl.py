from datetime import datetime
import requests


def fetch_denodl_data(device_id, api_key, start_str, end_str):
    """Obtiene datos de DENODL y los devuelve en un formato estándar agnóstico."""
    url = f"https://z.denodl.com/dapi/v2/data/{device_id}?start={start_str}&end={end_str}"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Accept": "application/json",
    }

    try:
        response = requests.get(url, headers=headers, timeout=15)
        if response.status_code == 200:
            raw_data = response.json()
            readings = []
            for reg in raw_data:
                readings.append({
                    "fecha_hora": reg.get("timestamp"),
                    "humedad_volumetrica": reg.get("vwc"),
                    "tension_hidrica": reg.get("tension"),
                    "temperatura_suelo": reg.get("temperature"),
                    "conductividad_aparente": reg.get("ec_apparent"),
                    "conductividad_poro": reg.get("ec_pore"),
                })
            return readings
        else:
            print(
                f"[DENODL Error] Sonda {device_id} respondió con estado:"
                f" {response.status_code}"
            )
            return []
    except Exception as e:
        print(f"[DENODL Exception] Error al conectar con la API: {e}")
        return []
