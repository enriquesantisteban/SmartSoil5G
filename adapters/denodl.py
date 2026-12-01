from datetime import datetime
import requests

BASE_URL = "https://z.denodl.com/dapi/v2"

LABEL_TO_FIELD = {
    "SOIL_TEMPERATURE": "temperatura_suelo",
    "TEMPERATURE": "temperatura_suelo",
    "SOIL_VOLUMETRIC_HUMIDITY": "humedad_volumetrica",
    "SOIL_MOISTURE": "humedad_volumetrica",
    "VWC": "humedad_volumetrica",
    "VOLUMETRIC_WATER_CONTENT": "humedad_volumetrica",
    "WATER_TENSION": "tension_hidrica",
    "WATER_POTENTIAL": "tension_hidrica",
    "SOIL_TENSION": "tension_hidrica",
    "TENSION": "tension_hidrica",
    "CONDUCTIVITY_OF_THE_SOIL_MATRIX_AND_WATER": "conductividad_aparente",
    "BULK_EC": "conductividad_aparente",
    "APPARENT_EC": "conductividad_aparente",
    "EC_BULK": "conductividad_aparente",
    "PORE_SOLUTION_CONDUCTIVITY": "conductividad_poro",
    "PORE_EC": "conductividad_poro",
    "EC_PORE": "conductividad_poro",
}


def _normalizar_fecha(ts):
    if not ts:
        return None
    if isinstance(ts, str):
        limpio = ts.replace("Z", "+00:00")
        try:
            dt = datetime.fromisoformat(limpio)
            return dt.strftime("%Y-%m-%d %H:%M:%S")
        except ValueError:
            return ts[:19].replace("T", " ")
    return str(ts)


def fetch_denodl_data(device_id, api_key, start_str, end_str):
    """Obtiene lecturas de DENODL usando datetimeFrom/datetimeTo y parsea 'series'."""
    url = f"{BASE_URL}/data/{device_id}"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Accept": "application/json",
    }
    params = {
        "datetimeFrom": start_str,
        "datetimeTo": end_str,
    }

    try:
        response = requests.get(url, headers=headers, params=params, timeout=15)
        if response.status_code != 200:
            print(f"[DENODL Error] Sonda {device_id} respondió con estado: {response.status_code}")
            return []

        payload = response.json()
        series_list = payload.get("series", []) if isinstance(payload, dict) else []
        por_instante = {}

        for serie in series_list:
            if not isinstance(serie, dict):
                continue
            label = str(serie.get("label", "")).upper()
            campo = LABEL_TO_FIELD.get(label)
            if not campo:
                continue

            for m in serie.get("measurements", []):
                if not isinstance(m, dict):
                    continue
                fecha_norm = _normalizar_fecha(m.get("datetime") or m.get("timestamp"))
                if not fecha_norm:
                    continue

                if fecha_norm not in por_instante:
                    por_instante[fecha_norm] = {
                        "fecha_hora": fecha_norm,
                        "humedad_volumetrica": None,
                        "tension_hidrica": None,
                        "temperatura_suelo": None,
                        "conductividad_aparente": None,
                        "conductividad_poro": None,
                    }
                por_instante[fecha_norm][campo] = m.get("value")

        return [por_instante[k] for k in sorted(por_instante.keys())]
    except Exception as e:
        print(f"[DENODL Exception] Error al conectar con la API: {e}")
        return []
