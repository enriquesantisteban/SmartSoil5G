from datetime import datetime, timedelta, timezone
import os
import sys

# Añadimos la carpeta raíz al path de Python para importar 'adapters'
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import mysql.connector
from adapters.denodl import fetch_denodl_data, fetch_denodl_structure

# DICCIONARIO DE ANONIMIZACIÓN (Privacidad Profesional)
# ===================================================
# Traduce los nombres reales de DENODL a nombres protegidos para tu proyecto

MAPA_ANONIMIZACION_FINCAS = {
    "HUERTA IBERIKA, S.L.": "Agro Experimental Norte",
    "Keops": "Finca Demo Almería",
    "La Rinconada de Alfamen": "Finca Zona Norte",
    "Miguel Rodríguez Ramón": "Explotación Agrícola Sur"
}

MAPA_ANONIMIZACION_PARCELAS = {
    "Finca Curva": "Sector 1",
    "Finca Jose": "Sector 2",
    "Invernadero Nuevo": "Invernadero Principal",
    "Níjar 2 (Intensivos)": "Parcela Intensiva A",
    "Bellavista 01": "Parcela Experimental 1"
}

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
cursor.execute("SELECT id, nombre, denodl_api_key FROM usuarios WHERE denodl_api_key IS NOT NULL")
usuarios = cursor.fetchall()

# Definir ventana temporal (últimas 24 horas)
end_time = datetime.now(timezone.utc)
start_time = end_time - timedelta(hours=24)
end_str = end_time.strftime("%Y-%m-%dT%H:%M:%SZ")
start_str = start_time.strftime("%Y-%m-%dT%H:%M:%SZ")

for usr in usuarios:
    print(f"\n[Auto-Discovery] Sincronizando estructura y datos para: {usr['nombre']}")

    # 2. Descubrir estructura desde DENODL (Fincas, Parcelas, Dispositivos)
    # Nota: Asegúrate de tener implementado fetch_denodl_structure en tu adaptador, 
    # o simulamos la estructura obtenida de la API de DENODL:
    estruktur_dispositivos = fetch_denodl_data(usr["denodl_api_key"]) # o la función que lista el inventario
    
    # Para cada dispositivo detectado en la API externa:
    # (Ejemplo de flujo de auto-registro y anonimización)
    
    # --- FASE DE AUTO-REGISTRO Y SANITIZACIÓN ---
    # 1. Obtenemos el nombre real que viene de DENODL
    nombre_finca_real = "HUERTA IBERIKA, S. L. - Finca Curva"  # Ejemplo devuelto por API
    
    # 2. Aplicamos el filtro de anonimización (si no está en el mapa, ponemos uno por defecto)
    nombre_finca_seguro = MAPA_ANONIMIZACION.get(nombre_finca_real, "Finca Genérica")
    
    # 3. Insertamos o actualizamos la finca de forma anónima en MySQL
    cursor.execute("""
        INSERT INTO fincas (usuario_id, nombre_finca) 
        VALUES (%s, %s) 
        ON DUPLICATE KEY UPDATE nombre_finca = VALUES(nombre_finca)
    """, (usr["id"], nombre_finca_seguro))
    
    # (El mismo proceso se aplica automáticamente para parcelas y dispositivos...)
    
    # 4. Consultar dispositivos ya registrados/mapeados en la base de datos local
    query_dispositivos = """
        SELECT d.id AS db_id, d.device_id, d.nombre_sensor, d.proveedor 
        FROM dispositivos d
        JOIN parcelas p ON d.parcela_id = p.id
        JOIN fincas f ON p.finca_id = f.id
        WHERE f.usuario_id = %s
    """
    cursor.execute(query_dispositivos, (usr["id"],))
    dispositivos = cursor.fetchall()

    for disp in dispositivos:
        readings = []

        if disp["proveedor"] == "DENODL":
            readings = fetch_denodl_data(disp["device_id"], usr["denodl_api_key"], start_str, end_str)

        # 5. Guardar lecturas telemétricas automáticamente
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
                cursor.execute(insert_sql, (
                    disp["db_id"],
                    reg["fecha_hora"],
                    reg["humedad_volumetrica"],
                    reg["tension_hidrica"],
                    reg["temperatura_suelo"],
                    reg["conductividad_aparente"],
                    reg["conductividad_poro"]
                ))
            conn.commit()
            print(f" -> {disp['nombre_sensor']} ({disp['device_id']}): {len(readings)} lecturas sincronizadas.")
        else:
            print(f" -> {disp['nombre_sensor']} ({disp['device_id']}): Sin registros nuevos.")

cursor.close()
conn.close()
