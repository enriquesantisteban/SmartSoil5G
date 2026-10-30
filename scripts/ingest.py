import os
from datetime import datetime, timedelta, timezone
import mysql.connector
import requests

# 1. Configuración de conexión a la Base de Datos
db_config = {
    "host": os.getenv("DB_HOST", "localhost"),
    "user": os.getenv("DB_USER", "root"),
    "password": os.getenv("DB_PASS", ""),
    "database": os.getenv("DB_NAME", "smartsoil_5g"),
}

conn = mysql.connector.connect(**db_config)
cursor = conn.cursor(dictionary=True)

# 2. Obtener usuarios que tienen una API Key registrada
cursor.execute("SELECT id, nombre, denodl_api_key FROM usuarios WHERE denodl_api_key IS NOT NULL")
usuarios = cursor.fetchall()

if not usuarios:
    print("No hay usuarios con API Key registrada.")
    exit()

# Rango de consulta: últimas 2 horas
end_time = datetime.now(timezone.utc)
start_time = end_time - timedelta(hours=2)
end_str = end_time.strftime("%Y-%m-%dT%H:%M:%SZ")
start_str = start_time.strftime("%Y-%m-%dT%H:%M:%SZ")

API_BASE_URL = "https://z.denodl.com/dapi/v2"

# 3. Recorrer cada usuario y sincronizar sus dispositivos
for usr in usuarios:
    print(f"\n--- Procesando usuario: {usr['nombre']} ---")
    headers = {
        "Authorization": f"Bearer {usr['denodl_api_key']}",
        "Accept": "application/json",
    }

    # Obtener dispositivos vinculados a las parcelas/fincas de este usuario
    query_dispositivos = """
        SELECT d.id AS db_id, d.denodl_device_id, d.nombre_sensor 
        FROM dispositivos d
        JOIN parcelas p ON d.parcela_id = p.id
        JOIN fincas f ON p.finca_id = f.id
        WHERE f.usuario_id = %s
    """
    cursor.execute(query_dispositivos, (usr["id"],))
    dispositivos = cursor.fetchall()

    for disp in dispositivos:
        id_node = disp["denodl_device_id"]
        db_id = disp["db_id"]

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
                print(f"Sonda [{disp['nombre_sensor']}]: Sincronizada con éxito.")
            else:
                print(f"Sonda [{disp['nombre_sensor']}]: Sin nuevas lecturas.")
        else:
            print(f"Error en sonda [{disp['nombre_sensor']}]. Status: {response.status_code}")

cursor.close()
conn.close()
