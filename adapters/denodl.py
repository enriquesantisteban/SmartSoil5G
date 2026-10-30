from datetime import datetime
import requests

def fetch_denodl_data(device_id, api_key, start_str, end_str):
    """
    Adaptador específico para conectar con la API de DENODL
    y devolver los datos normalizados.
    """
    API_BASE_URL = "https://z.denodl.com/dapi/v2"
    url = f"{API_BASE_URL}/data/{device_id}?start={start_str}&end={end_str}"
    
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Accept": "application/json",
    }

    response = requests.get(url, headers=headers)

    if response.status_code == 200:
        raw_data = response.json()
        normalized_readings = []
        
        # Traducción al formato estándar (agnóstico)
        for reg in raw_data:
            normalized_readings.append({
                "fecha_hora": reg.get("timestamp"),
                "humedad_volumetrica": reg.get("vwc"),
                "tension_hidrica": reg.get("tension"),
                "temperatura_suelo": reg.get("temperature"),
                "conductividad_aparente": reg.get("ec_apparent"),
                "conductividad_poro": reg.get("ec_pore")
            })
        return normalized_readings
    else:
        print(f"Error en API DENODL para dispositivo {device_id}. Status: {response.status_code}")
        return []
