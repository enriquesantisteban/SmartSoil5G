import os
from datetime import datetime, timedelta, timezone
import mysql.connector

# Importamos nuestro adaptador de DENODL
from adapters.denodl import fetch_denodl_data

# Configuración de base de datos
db_config = {
    "host": os.getenv("DB_HOST", "localhost"),
    "user": os.getenv("DB_USER", "root"),
    "password": os.getenv("DB_PASS", ""),
    "database": os.getenv("DB_NAME", "smartsoil_5g"),
}

conn = mysql.connector.connect(**db_config)
cursor = conn.cursor(dictionary=True)

# 1. Obtener usuarios y sus API Keys
cursor.execute("SELECT id, nombre, denodl_api_key FROM usuarios WHERE denodl_api_key IS NOT NULL")
usuarios = cursor.fetchall()

# Rango temporal de la ingesta (últimas 2 horas)
end_time = datetime.now(timezone.utc)
start_time = end_time - timedelta(hours=2)
end_str = end_time.strftime("%Y-%m-%dT%H:%M:%SZ")
start_str = start_time.strftime("%Y-%m-%dT%H:%M:%SZ")

for usr in usuarios:
    print(f"\n--- Procesando usuario: {usr['nombre']} ---")

    # 2. Obtener dispositivos asociados al usuario indicando su proveedor
    query_dispositivos = """
        SELECT d.id AS db_id, d.denodl_device_id, d.nombre_sensor, d.proveedor 
        FROM dispositivos d
        JOIN parcelas p ON d.parcela_id = p.id
        JOIN fincas f ON p.finca_id = f.id
        WHERE f.usuario_id = %s
    """
    cursor.execute(query_dispositivos, (usr["id"],))
    dispositivos = cursor.fetchall()

    for disp in dispositivos:
        provider = disp["proveedor"]
        readings = []

        # 3. Enrutamiento dinámico según el fabricante (Patrón Adaptador)
        if provider == "DENODL":
            readings = fetch_denodl_data(disp["denodl_device_id"], usr["denodl_api_key"], start_str, end_str)
        # elif provider == "OTRA_MARCA":
        #     readings = fetch_otra_marca_data(disp["denodl_device_id"], ...) 

        # 4. Inserción agnóstica en la base de datos
        if readings:
            sql = """
                INSERT INTO lecturas_sondas 
                (dispositivo_id, fecha_hora, humedad_volumetrica, tension_hidrica, temperatura_suelo, conductividad_aparente, conductividad_poro)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE fecha_hora = fecha_hora;
            """
            for reg in readings:
                cursor.execute(
                    sql,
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
            print(f"Sonda [{disp['nombre_sensor']}] ({provider}): Sincronizada correctamente.")
        else:
            print(f"Sonda [{disp['nombre_sensor']}]: Sin datos nuevos.")

cursor.close()
conn.close()
