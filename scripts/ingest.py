from datetime import datetime, timedelta, timezone
import os
import sys

# Añadimos la carpeta raíz al path de Python para importar 'adapters'
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import mysql.connector
from adapters.denodl import fetch_denodl_data

# ===================================================
# DICCIONARIO DE ANONIMIZACIÓN (Privacidad Profesional)
# ===================================================
MAPA_ANONIMIZACION_FINCAS = {
    "HUERTA IBERIKA, S.L.": "Agro Experimental Norte",
    "HUERTA IBERIKA, S. L.": "Agro Experimental Norte",
    "Keops": "Finca Demo Almería",
    "La Rinconada de Alfamen": "Finca Zona Norte",
    "Miguel Rodríguez Ramón": "Explotación Agrícola Sur",
}

MAPA_ANONIMIZACION_PARCELAS = {
    "Finca Curva": "Sector 1",
    "Finca Jose": "Sector 2",
    "Invernadero Nuevo": "Invernadero Principal",
    "Invernadero nuevo": "Invernadero Principal",
    "Níjar 2 (Intensivos)": "Parcela Intensiva A",
    "Bellavista 01": "Parcela Experimental 1",
}

# ===================================================
# CATÁLOGO DE HYDROBALLS (7 Sondas)
# Ajusta finca_real, parcela_real y cultivo según cada sonda
# ===================================================
CATALOGO_NODOS_DENODL = [
    {
        "idNode": 13133,
        "nombre_sensor": "HB Curva (13133 / Alt 100100011E0022FF)",
        "finca_real": "HUERTA IBERIKA, S.L.",
        "parcela_real": "Finca Curva",
        "cultivo": "Tomate2",
        "tipo_suelo": "Regenerativo",
    },
    {
        "idNode": 13137,
        "nombre_sensor": "Nodo 13137 (Alt 100100011E00B57E)",
        "finca_real": "HUERTA IBERIKA, S.L.",
        "parcela_real": "Finca Jose",
        "cultivo": "Tomate3",
        "tipo_suelo": "Regenerativo",
    },
    {
        "idNode": 13128,
        "nombre_sensor": "Nodo 13128 (Alt 100100011E00211D)",
        "finca_real": "HUERTA IBERIKA, S.L.",
        "parcela_real": "Invernadero Nuevo",
        "cultivo": "Tomate",
        "tipo_suelo": "Regenerativo",
    },
    {
        "idNode": 13129,
        "nombre_sensor": "Nodo 13129 (Alt 100100011E00864D)",
        "finca_real": "Keops",
        "parcela_real": "Níjar 2 (Intensivos)",
        "cultivo": "Sin especificar",
        "tipo_suelo": "Regenerativo",
    },
    {
        "idNode": 6670,
        "nombre_sensor": "Nodo 6670 (Alt 010300081E1297D1)",
        "finca_real": "La Rinconada de Alfamen",
        "parcela_real": "Parcela Genérica",
        "cultivo": "Cerezo",
        "tipo_suelo": "Regenerativo",
    },
    {
        "idNode": 7234,
        "nombre_sensor": "Nodo 7234 (Alt 020000081E122F04)",
        "finca_real": "Miguel Rodríguez Ramón",
        "parcela_real": "Bellavista 01",
        "cultivo": "Sin especificar",
        "tipo_suelo": "Regenerativo",
    },
    {
        "idNode": 12597,
        "nombre_sensor": "Nodo 12597 (Alt 010300081E1246F4)",
        "finca_real": "HUERTA IBERIKA, S.L.",
        "parcela_real": "Finca Curva",
        "cultivo": "Tomate",
        "tipo_suelo": "Regenerativo",
    },
]

def anonimizar_finca(nombre_real):
    if not nombre_real:
        return "Finca Genérica"
    if nombre_real in MAPA_ANONIMIZACION_FINCAS:
        return MAPA_ANONIMIZACION_FINCAS[nombre_real]
    for clave, alias in MAPA_ANONIMIZACION_FINCAS.items():
        if clave.lower() in nombre_real.lower():
            return alias
    return "Finca Genérica"


def anonimizar_parcela(nombre_real):
    if not nombre_real:
        return "Parcela Genérica"
    if nombre_real in MAPA_ANONIMIZACION_PARCELAS:
        return MAPA_ANONIMIZACION_PARCELAS[nombre_real]
    for clave, alias in MAPA_ANONIMIZACION_PARCELAS.items():
        if clave.lower() in nombre_real.lower():
            return alias
    return "Parcela Genérica"


def obtener_o_crear_finca(cursor, usuario_id, nombre_finca_seguro):
    cursor.execute(
        "SELECT id FROM fincas WHERE usuario_id = %s AND nombre_finca = %s LIMIT 1",
        (usuario_id, nombre_finca_seguro),
    )
    row = cursor.fetchone()
    if row:
        return row["id"]
    cursor.execute(
        "INSERT INTO fincas (usuario_id, nombre_finca) VALUES (%s, %s)",
        (usuario_id, nombre_finca_seguro),
    )
    return cursor.lastrowid


def obtener_o_crear_parcela(
    cursor, finca_id, nombre_parcela_seguro, cultivo, tipo_suelo="Regenerativo"
):
    cultivo_limpio = cultivo or "Sin especificar"
    cursor.execute(
        "SELECT id FROM parcelas WHERE finca_id = %s AND nombre_parcela = %s LIMIT 1",
        (finca_id, nombre_parcela_seguro),
    )
    row = cursor.fetchone()
    if row:
        cursor.execute(
            "UPDATE parcelas SET cultivo = %s WHERE id = %s",
            (cultivo_limpio, row["id"]),
        )
        return row["id"]
    cursor.execute(
        """
        INSERT INTO parcelas (finca_id, nombre_parcela, cultivo, tipo_suelo)
        VALUES (%s, %s, %s, %s)
        """,
        (finca_id, nombre_parcela_seguro, cultivo_limpio, tipo_suelo),
    )
    return cursor.lastrowid


def registrar_dispositivo(
    cursor, parcela_id, device_id, nombre_sensor, proveedor="DENODL"
):
    cursor.execute(
        """
        INSERT INTO dispositivos (parcela_id, device_id, proveedor, nombre_sensor)
        VALUES (%s, %s, %s, %s)
        ON DUPLICATE KEY UPDATE
            parcela_id = VALUES(parcela_id),
            proveedor = VALUES(proveedor),
            nombre_sensor = VALUES(nombre_sensor)
        """,
        (parcela_id, device_id, proveedor, nombre_sensor),
    )


def main():
    db_config = {
        "host": os.getenv("DB_HOST", "localhost"),
        "user": os.getenv("DB_USER", "root"),
        "password": os.getenv("DB_PASS", ""),
        "database": os.getenv("DB_NAME", "smartsoil_5g"),
    }

    conn = mysql.connector.connect(**db_config)
    cursor = conn.cursor(dictionary=True)

    cursor.execute(
        "SELECT id, nombre, denodl_api_key FROM usuarios WHERE denodl_api_key IS NOT NULL AND denodl_api_key != ''"
    )
    usuarios = cursor.fetchall()

    if not usuarios:
        print("No hay usuarios con API Key registrada en la tabla 'usuarios'.")
        cursor.close()
        conn.close()
        return

    end_time = datetime.now(timezone.utc)
    start_time = end_time - timedelta(hours=24)
    end_str = end_time.strftime("%Y-%m-%dT%H:%M:%SZ")
    start_str = start_time.strftime("%Y-%m-%dT%H:%M:%SZ")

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

    for usr in usuarios:
        print(f"\n[Ingesta] Sincronizando catálogo para: {usr['nombre']}")

        for nodo in CATALOGO_NODOS_DENODL:
            device_id = str(nodo["idNode"]).strip()
            finca_segura = anonimizar_finca(nodo.get("finca_real"))
            parcela_segura = anonimizar_parcela(nodo.get("parcela_real"))
            cultivo = nodo.get("cultivo") or "Sin especificar"
            tipo_suelo = nodo.get("tipo_suelo") or "Regenerativo"
            nombre_sensor = nodo.get("nombre_sensor") or f"Hydroball {device_id}"

            finca_id = obtener_o_crear_finca(cursor, usr["id"], finca_segura)
            parcela_id = obtener_o_crear_parcela(
                cursor, finca_id, parcela_segura, cultivo, tipo_suelo
            )
            registrar_dispositivo(
                cursor, parcela_id, device_id, nombre_sensor, "DENODL"
            )

        conn.commit()

        cursor.execute(
            """
            SELECT d.id AS db_id, d.device_id, d.nombre_sensor, d.proveedor
            FROM dispositivos d
            JOIN parcelas p ON d.parcela_id = p.id
            JOIN fincas f ON p.finca_id = f.id
            WHERE f.usuario_id = %s
            """,
            (usr["id"],),
        )
        dispositivos = cursor.fetchall()

        for disp in dispositivos:
            readings = []
            if disp["proveedor"] == "DENODL":
                readings = fetch_denodl_data(
                    disp["device_id"], usr["denodl_api_key"], start_str, end_str
                )

            if readings:
                validas = 0
                for reg in readings:
                    if not reg.get("fecha_hora"):
                        continue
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
                    validas += 1
                conn.commit()
                print(
                    f" -> {disp['nombre_sensor']}: {validas} lecturas guardadas/actualizadas."
                )
            else:
                print(
                    f" -> {disp['nombre_sensor']}: Sin lecturas nuevas o con error de API."
                )

    cursor.close()
    conn.close()


if __name__ == "__main__":
    main()
