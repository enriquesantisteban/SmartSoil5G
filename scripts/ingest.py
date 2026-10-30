from datetime import datetime, timedelta, timezone
import os
import sys

# Añadimos la carpeta raíz al path de Python para poder importar 'adapters' desde 'scripts'
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import mysql.connector
from adapters.denodl import fetch_denodl_data

# Conexión a la base de datos MySQL en XAMPP
db_config = {
    "host": os.getenv("DB_HOST", "localhost"),
    "user": os.getenv("DB_USER", "root"),
    "password": os.getenv("DB_PASS", ""),
    "database": os.getenv("DB_NAME", "smartsoil_5g"),
}

conn = mysql.connector.connect(**db_config)
cursor = conn.cursor(dictionary=True)

# 1. Leer usuarios con API Key registrada
cursor.execute(
    "SELECT id, nombre, denodl_api_key FROM usuarios WHERE denodl_api_key IS NOT"
    " NULL"
)
usuarios = cursor.fetchall()

# Definir ventana temporal (últimas 24 horas para garantizar datos al probar)
end_time = datetime.now(timezone.utc)
start_time = end_time - timedelta(hours=24)
end_str = end_time.strftime("%Y-%m-%dT%H:%M:%SZ")
start_str = start_time.strftime("%Y-%m-%dT%H:%M:%SZ")

for usr in usuarios:
    print(f"\nSincronizando datos para el cliente: {usr['nombre']}")

    # 2. Consultar sondas asociadas al cliente
    query = """
        SELECT d.id AS db_id, d.device_id, d.nombre_sensor, d.proveedor 
        FROM dispositivos d
        JOIN parcelas p ON d.parcela_id = p.id
        JOIN fincas f ON p.finca_id = f.id
        WHERE f.usuario_id = %s
    """
    cursor.execute(query, (usr["id"],))
    dispositivos = cursor.fetchall()

    for disp in dispositivos:
        readings = []

        # Enrutamiento dinámico según proveedor
        if disp["proveedor"] == "DENODL":
            readings = fetch_denodl_data(
                disp["device_id"], usr["denodl_api_key"], start_str, end_str
            )

        # 3. Guardar lecturas automáticamente en la base de datos
        if readings:
            insert_sql = """
                INSERT INTO lecturas_sondas 
                (dispositivo_id, fecha_hora, humedad_volumetrica, tension_hidrica, temperatura_suelo, conductividad_aparente, conductividad_poro)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE 
                    humedad_volumetrica = VALUES(humedad_volumetrica),
                    tension_hidrica = VALUES(tension_hidrica),
                    temperatura_suelo = VALUES(temperatura_suelo),
                    conductividad_aparente = VALUES(conductividad_aparente),
                    conductividad_poro = VALUES(conductividad_poro);
            """
            for reg in readings:
                cursor.execute(
                    insert_sql,
                    (
                        disp["db_id"],
                        reg["fecha_hora"],
                        reg["humedad_volumetrica"],
                        reg["tension_hidrica"],
                        reg["temperatura_suelo"],
                        reg["conductividad_aparente"],
                        reg["conductividad_poro"],
                    ),
                )
            conn.commit()
            print(
                f" -> {disp['nombre_sensor']} ({disp['device_id']}):"
                f" {len(readings)} lecturas insertadas/actualizadas."
            )
        else:
            print(
                f" -> {disp['nombre_sensor']} ({disp['device_id']}): Sin"
                " registros nuevos en el periodo."
            )

cursor.close()
conn.close()
