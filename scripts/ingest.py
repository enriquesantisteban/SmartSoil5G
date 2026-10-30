import os
import requests
from datetime import datetime, timezone, timedelta
import mysql.connector

# 1. Cargar credenciales desde las variables de entorno de GitHub Actions
API_BASE_URL = "https://z.denodl.com/dapi/v2"
API_KEY = os.getenv("DENODL_API_KEY")

db_config = {
    "host": os.getenv("DB_HOST"),
    "user": os.getenv("DB_USER"),
    "password": os.getenv("DB_PASS"),
    "database": os.getenv("DB_NAME"),
}

# 2. Conectar a MySQL
conn = mysql.connector.connect(**db_config)
cursor = conn.cursor(dictionary=True)

# Obtener los dispositivos registrados en tu BBDD
cursor.execute("SELECT id, denodl_device_id FROM dispositivos")
dispositivos = cursor.fetchall()

if not dispositivos:
    print("No hay dispositivos registrados.")
    exit()

# Definir rango de tiempo (últimas 2 horas)
end_time = datetime.now(timezone.utc)
start_time = end_time - timedelta(hours=2)

end_str = end_time.strftime("%Y-%m-%dT%H:%M:%SZ")
start_str = start_time.strftime("%Y-%m-%dT%H:%M:%SZ")

headers = {"Authorization": f"Bearer {API_KEY}", "Accept": "application/json"}

# 3. Consultar la API de DENODL para cada sonda
for disp in dispositivos:
    id_node = disp["denodl_device_id"]
    db_id = disp["id"]

    url = f"{API_BASE_URL}/data/{id_node}?start={start_str}&end={end_str}"
    response = requests.get(url, headers=headers)

    if response.status_code == 200:
        data = response.json()
        if data:
            sql = """
                INSERT INTO lecturas_sondas 
                (dispositivo_id, fecha_hora, humedad_volumetrica, tension_hidrica, temperatura_suelo, conductividad_aparente, conductividad_poro)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE fecha_hora = fecha_hora;
            """
            for reg in data:
                cursor.execute(
                    sql,
                    (
                        db_id,
                        reg.get("timestamp"),
                        reg.get("vwc"),
                        reg.get("tension"),
                        reg.get("temperature"),
                        reg.get("ec_apparent"),
                        reg.get("ec_pore"),
                    ),
                )
            conn.commit()
            print(f"Sonda [{id_node}]: Sincronizada correctamente.")
        else:
            print(f"Sonda [{id_node}]: Sin nuevos registros.")
    else:
        print(
            f"Error al conectar con la sonda [{id_node}]. Código: {response.status_code}"
        )

cursor.close()
conn.close()
