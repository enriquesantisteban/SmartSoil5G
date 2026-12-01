<<<<<<< HEAD
# SmartSoil 5G: Plataforma de Analítica Predictiva para la Transición a la Agricultura Regenerativa.

## 1.	Definición de la arquitectura y flujo de datos:
o	Diseñar el diagrama de bloques (Sondas DENODL --> API DENODL --> Tu Backend PHP/Python --> Base de Datos --> Frontend JS).
o	Explicar la justificación teórica del 5G/mMTC como la vía de conectividad entre las sondas y la nube.

## 2.	Ingesta de datos y almacenamiento (Big Data):
o	Crear un cron job o script (en PHP o Python) que haga peticiones periódicas a la API Swagger de DENODL.
o	Extraer las 5 variables clave: Humedad volumétrica (%), Tensión hídrica (kPa), Temperatura (ºC), Conductividad aparente (dS/m) y Conductividad del poro (dS/m).
o	Diseñar la estructura de la base de datos MySQL (o de series temporales) para almacenar el histórico masivo.

## 3.	Desarrollo del modelo de Inteligencia Artificial:
o	Objetivo 1 (Predicción): Un modelo de regresión/series temporales (ej. LSTM o Random Forest en Python) que tome las lecturas pasadas de humedad y tensión hídrica para predecir las siguientes 48-72 horas de tendencia.
o	Objetivo 2 (Detección de anomalías): Un algoritmo ligero que salte cuando la conductividad del poro (ECp) o la tensión sobrepasen umbrales críticos (indicando riesgo de salinización o marchitez).

## 4.	Desarrollo de la interfaz Web (Tu especialidad):
o	Dashboard interactivo usando tu stack (PHP, JS, CSS) integrando librerías de gráficos como Chart.js o ApexCharts.
o	Representación visual de las 5 variables en tiempo real y el área de "Predicción de la IA" (ej. gráfico con línea continua para el pasado y línea de puntos para el futuro predicho).

-------------------------------------------------------------------------------------------------------------------------------------------------------


## Paso 1: Exploración de la API de DENODL e Ingesta de Datos
Consultando la especificación Swagger de la API de DENODL ([https://z.denodl.com/dapi/swagger/index.html](https://z.denodl.com/dapi/swagger/index.html)), el flujo general de autenticación e integración de datos sigue este patrón estándar REST/JSON:

[ Petición Auth ] ---> ( Bearer Token / API Key )
                                                   |
                                                   v
[ Endpoint Lecturas ] ---> ( Retorna JSON con datos de sondas )
                                                  |
                                                  v
[ Script Ingesta PHP/Python ] ---> [ Base de Datos MySQL ]

### 1. Endpoints Típicos a Identificar en Swagger
Al entrar al panel Swagger de DENODL, debes identificar principalmente 3 operaciones:

1. Autenticación (/api/v1/auth o /login): Intercambio de credenciales por un Token Bearer (JWT) o uso de una X-API-Key fija en la cabecera.
2. Listado de Dispositivos/Sondas (/api/v1/devices o /nodes): Obtiene el listado de IDs de las sondas instaladas en las parcelas de Viagro.
3. Lecturas de Telemetría (/api/v1/data o /telemetry): Endpoint que devuelve los registros temporales filtrados por ID de sonda y rango de fechas.

## Paso 2: Diseño de la Base de Datos Relacional (MySQL)
Para almacenar eficientemente millones de registros de series temporales sin ralentizar tu aplicación web, estructuraremos la base de datos de forma limpia y relacional. (DATOS SOLO PARA PRUEBAS)

```SQL
-- ===================================================
-- SmartSoil 5G - Estructura y Configuración Inicial
-- ===================================================

CREATE DATABASE IF NOT EXISTS smartsoil_5g CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE smartsoil_5g;

-- 1. TABLA DE USUARIOS
CREATE TABLE IF NOT EXISTS usuarios (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nombre VARCHAR(100) NOT NULL,
    denodl_api_key VARCHAR(255) NULL,
    creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. TABLA DE FINCAS
CREATE TABLE IF NOT EXISTS fincas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    usuario_id INT NOT NULL,
    nombre_finca VARCHAR(100) NOT NULL,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

-- 3. TABLA DE PARCELAS Y CULTIVOS
CREATE TABLE IF NOT EXISTS parcelas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    finca_id INT NOT NULL,
    nombre_parcela VARCHAR(100) NOT NULL,
    cultivo VARCHAR(100) NOT NULL,
    tipo_suelo VARCHAR(50) DEFAULT 'Regenerativo',
    FOREIGN KEY (finca_id) REFERENCES fincas(id) ON DELETE CASCADE
);

-- 4. TABLA DE DISPOSITIVOS / SONDAS
CREATE TABLE IF NOT EXISTS dispositivos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    parcela_id INT NOT NULL,
    device_id VARCHAR(50) NOT NULL UNIQUE,
    proveedor VARCHAR(50) DEFAULT 'DENODL',
    nombre_sensor VARCHAR(100) NOT NULL,
    FOREIGN KEY (parcela_id) REFERENCES parcelas(id) ON DELETE CASCADE
);

-- 5. TABLA DE LECTURAS TELEMÉTRICAS (Series Temporales)
CREATE TABLE IF NOT EXISTS lecturas_sondas (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    dispositivo_id INT NOT NULL,
    fecha_hora DATETIME NOT NULL,
    humedad_volumetrica DECIMAL(5,2),
    tension_hidrica DECIMAL(7,2),
    temperatura_suelo DECIMAL(5,2),
    conductividad_aparente DECIMAL(5,3),
    conductividad_poro DECIMAL(5,3),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (dispositivo_id) REFERENCES dispositivos(id) ON DELETE CASCADE,
    UNIQUE KEY uniq_dispositivo_fecha (dispositivo_id, fecha_hora),
    INDEX idx_fecha_dispositivo (dispositivo_id, fecha_hora)
);

-- ===================================================
-- ALTA DE ESTRUCTURA (Anonimizada pero operativa)
-- ===================================================

-- 1. Usuario con tu API Key real
INSERT INTO usuarios (id, nombre, denodl_api_key) VALUES 
(1, 'José Antonio', '8785900644D0180B9E61848858F5F652A3CE98F494EF86163A5265BCFC77CDC1');

-- 2. Fincas anonimizadas
INSERT INTO fincas (id, usuario_id, nombre_finca) VALUES 
(1, 1, 'Finca Demostración 1'),
(2, 1, 'Finca Demostración 2'),
(3, 1, 'Finca Demostración 3'),
(4, 1, 'Finca Demostración 4'),
(5, 1, 'Invernadero Experimental');

-- 3. Parcelas y Cultivos
INSERT INTO parcelas (id, finca_id, nombre_parcela, cultivo) VALUES 
(1, 1, 'Parcela Alfa', 'Tomate'),
(2, 3, 'Parcela Beta', 'Tomate'),
(3, 5, 'Invernadero Central', 'Tomate');

-- 4. Dispositivos vinculados a los device_id reales de DENODL
-- (Sustituye '100100011E00XXXX' por el ID real de la tercera sonda)
INSERT INTO dispositivos (id, parcela_id, device_id, proveedor, nombre_sensor) VALUES 
(1, 1, '100100011E0022FF', 'DENODL', 'Sonda Sector 1'),
(2, 2, '100100011E00B57E', 'DENODL', 'Sonda Sector 2'),
(3, 3, '100100011E00XXXX', 'DENODL', 'Sonda Invernadero');
```
    
Nota de rendimiento: El índice idx_fecha_dispositivo es vital para que tu Dashboard web en PHP cargue los gráficos al instante cuando haya decenas de miles de filas acumuladas.
## Paso 3: Script de Ingesta Automática (ingest_smartsoil.php)
Dado que te mueves como pez en el agua con PHP, puedes programar un script ingest_smartsoil.php que se ejecute mediante un Cron Job cada 15 o 30 minutos en el servidor:

```PHP
<?php
// ==========================================
// SmartSoil 5G - Script de Ingesta DENODL
// ==========================================

// Configuración de la API
$api_base_url = "https://z.denodl.com/dapi/v2";
$api_key      = "TU_API_KEY_O_TOKEN_AQUI"; // El token de autorización de DENODL

// Conexión a la base de datos MySQL usando PDO
$host    = "localhost";
$db      = "smartsoil_5g";
$user    = "tu_usuario_db";
$pass    = "tu_contrasenya_db";

try {
    $pdo = new PDO("mysql:host=$host;dbname=$db;charset=utf8mb4", $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC
    ]);
} catch (PDOException $e) {
    die("Error de conexión a la base de datos: " . $e->getMessage());
}

// 1. Obtener de tu BBDD los nodos (sondas) activos que gestionas en Viagro
$stmt_nodos = $pdo->query("SELECT id, denodl_device_id FROM dispositivos");
$dispositivos = $stmt_nodos->fetchAll();

// Definir el rango temporal de la consulta (ej. últimas 2 horas para asegurar solape sin duplicar)
$start_time = urlencode(date('Y-m-d\TH:i:s\Z', strtotime('-2 hours')));
$end_time   = urlencode(date('Y-m-d\TH:i:s\Z'));

foreach ($dispositivos as $disp) {
    $idNode = $disp['denodl_device_id']; // El ID que reconoce la API de DENODL
    $db_dispositivo_id = $disp['id'];   // Tu ID interno en la tabla de MySQL

    // Construir la petición al endpoint /v2/data/{idNode}[cite: 1]
    $url = "{$api_base_url}/data/{$idNode}?start={$start_time}&end={$end_time}";

    $ch = curl_init($url);
    curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
    curl_setopt($ch, CURLOPT_HTTPHEADER, [
        "Authorization: Bearer " . $api_key,
        "Accept: application/json"
    ]);

    $response = curl_exec($ch);
    $http_code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($http_code === 200 && $response) {
        $data = json_decode($response, true);
        
        // Procesamiento de las series temporales devueltas por DENODL
        // Nota: Adaptaremos las claves internas según el JSON exacto que devuelva tu nodo
        if (!empty($data)) {
            $stmt_insert = $pdo->prepare("
                INSERT INTO lecturas_sondas 
                (dispositivo_id, fecha_hora, humedad_volumetrica, tension_hidrica, temperatura_suelo, conductividad_aparente, conductividad_poro)
                VALUES (:disp_id, :fecha, :humedad, :tension, :temp, :ec_ap, :ec_poro)
                ON DUPLICATE KEY UPDATE fecha_hora = fecha_hora;
            ");

            // Recorrido de los registros devueltos por la API
            foreach ($data as $registro) {
                // Mapeo de variables (ajustar nombres de claves según el JSON real de tu sonda)
                $stmt_insert->execute([
                    ':disp_id' => $db_dispositivo_id,
                    ':fecha'   => $registro['timestamp'] ?? date('Y-m-d H:i:s'),
                    ':humedad' => $registro['vwc'] ?? null,               // % Humedad volumétrica
                    ':tension' => $registro['tension'] ?? null,         // kPa Tensión hídrica
                    ':temp'    => $registro['temperature'] ?? null,     // ºC Temperatura
                    ':ec_ap'   => $registro['ec_apparent'] ?? null,     // dS/m Conductividad aparente
                    ':ec_poro' => $registro['ec_pore'] ?? null          // dS/m Conductividad del poro
                ]);
            }
            echo "Sonda [{$idNode}]: Sincronización exitosa.\n";
        }
    } else {
        echo "Error al conectar con la sonda [{$idNode}]. Código HTTP: {$http_code}\n";
    }
}
?>
```






=======
# SmartSoil 5G: Plataforma de Analítica Predictiva para la Transición a la Agricultura Regenerativa.

## 1.	Definición de la arquitectura y flujo de datos:
o	Diseñar el diagrama de bloques (Sondas DENODL --> API DENODL --> Tu Backend PHP/Python --> Base de Datos --> Frontend JS).
o	Explicar la justificación teórica del 5G/mMTC como la vía de conectividad entre las sondas y la nube.

## 2.	Ingesta de datos y almacenamiento (Big Data):
o	Crear un cron job o script (en PHP o Python) que haga peticiones periódicas a la API Swagger de DENODL.
o	Extraer las 5 variables clave: Humedad volumétrica (%), Tensión hídrica (kPa), Temperatura (ºC), Conductividad aparente (dS/m) y Conductividad del poro (dS/m).
o	Diseñar la estructura de la base de datos MySQL (o de series temporales) para almacenar el histórico masivo.

## 3.	Desarrollo del modelo de Inteligencia Artificial:
o	Objetivo 1 (Predicción): Un modelo de regresión/series temporales (ej. LSTM o Random Forest en Python) que tome las lecturas pasadas de humedad y tensión hídrica para predecir las siguientes 48-72 horas de tendencia.
o	Objetivo 2 (Detección de anomalías): Un algoritmo ligero que salte cuando la conductividad del poro (ECp) o la tensión sobrepasen umbrales críticos (indicando riesgo de salinización o marchitez).

## 4.	Desarrollo de la interfaz Web (Tu especialidad):
o	Dashboard interactivo usando tu stack (PHP, JS, CSS) integrando librerías de gráficos como Chart.js o ApexCharts.
o	Representación visual de las 5 variables en tiempo real y el área de "Predicción de la IA" (ej. gráfico con línea continua para el pasado y línea de puntos para el futuro predicho).

-------------------------------------------------------------------------------------------------------------------------------------------------------


## Paso 1: Exploración de la API de DENODL e Ingesta de Datos
Consultando la especificación Swagger de la API de DENODL ([https://z.denodl.com/dapi/swagger/index.html](https://z.denodl.com/dapi/swagger/index.html)), el flujo general de autenticación e integración de datos sigue este patrón estándar REST/JSON:

[ Petición Auth ] ---> ( Bearer Token / API Key )
                                                   |
                                                   v
[ Endpoint Lecturas ] ---> ( Retorna JSON con datos de sondas )
                                                  |
                                                  v
[ Script Ingesta PHP/Python ] ---> [ Base de Datos MySQL ]

### 1. Endpoints Típicos a Identificar en Swagger
Al entrar al panel Swagger de DENODL, debes identificar principalmente 3 operaciones:

1. Autenticación (/api/v1/auth o /login): Intercambio de credenciales por un Token Bearer (JWT) o uso de una X-API-Key fija en la cabecera.
2. Listado de Dispositivos/Sondas (/api/v1/devices o /nodes): Obtiene el listado de IDs de las sondas instaladas en las parcelas de Viagro.
3. Lecturas de Telemetría (/api/v1/data o /telemetry): Endpoint que devuelve los registros temporales filtrados por ID de sonda y rango de fechas.

## Paso 2: Diseño de la Base de Datos Relacional (MySQL)
Para almacenar eficientemente millones de registros de series temporales sin ralentizar tu aplicación web, estructuraremos la base de datos de forma limpia y relacional. (DATOS SOLO PARA PRUEBAS)

```SQL
-- ===================================================
-- SmartSoil 5G - Estructura y Configuración Inicial
-- ===================================================

CREATE DATABASE IF NOT EXISTS smartsoil_5g CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE smartsoil_5g;

-- 1. TABLA DE USUARIOS
CREATE TABLE IF NOT EXISTS usuarios (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nombre VARCHAR(100) NOT NULL,
    denodl_api_key VARCHAR(255) NULL,
    creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. TABLA DE FINCAS
CREATE TABLE IF NOT EXISTS fincas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    usuario_id INT NOT NULL,
    nombre_finca VARCHAR(100) NOT NULL,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

-- 3. TABLA DE PARCELAS Y CULTIVOS
CREATE TABLE IF NOT EXISTS parcelas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    finca_id INT NOT NULL,
    nombre_parcela VARCHAR(100) NOT NULL,
    cultivo VARCHAR(100) NOT NULL,
    tipo_suelo VARCHAR(50) DEFAULT 'Regenerativo',
    FOREIGN KEY (finca_id) REFERENCES fincas(id) ON DELETE CASCADE
);

-- 4. TABLA DE DISPOSITIVOS / SONDAS
CREATE TABLE IF NOT EXISTS dispositivos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    parcela_id INT NOT NULL,
    device_id VARCHAR(50) NOT NULL UNIQUE,
    proveedor VARCHAR(50) DEFAULT 'DENODL',
    nombre_sensor VARCHAR(100) NOT NULL,
    FOREIGN KEY (parcela_id) REFERENCES parcelas(id) ON DELETE CASCADE
);

-- 5. TABLA DE LECTURAS TELEMÉTRICAS (Series Temporales)
CREATE TABLE IF NOT EXISTS lecturas_sondas (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    dispositivo_id INT NOT NULL,
    fecha_hora DATETIME NOT NULL,
    humedad_volumetrica DECIMAL(5,2),
    tension_hidrica DECIMAL(7,2),
    temperatura_suelo DECIMAL(5,2),
    conductividad_aparente DECIMAL(5,3),
    conductividad_poro DECIMAL(5,3),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (dispositivo_id) REFERENCES dispositivos(id) ON DELETE CASCADE,
    UNIQUE KEY uniq_dispositivo_fecha (dispositivo_id, fecha_hora),
    INDEX idx_fecha_dispositivo (dispositivo_id, fecha_hora)
);

-- ===================================================
-- ALTA DE ESTRUCTURA (Anonimizada pero operativa)
-- ===================================================

-- 1. Usuario con tu API Key real
INSERT INTO usuarios (id, nombre, denodl_api_key) VALUES 
(1, 'José Antonio', '8785900644D0180B9E61848858F5F652A3CE98F494EF86163A5265BCFC77CDC1');

-- 2. Fincas anonimizadas
INSERT INTO fincas (id, usuario_id, nombre_finca) VALUES 
(1, 1, 'Finca Demostración 1'),
(2, 1, 'Finca Demostración 2'),
(3, 1, 'Finca Demostración 3'),
(4, 1, 'Finca Demostración 4'),
(5, 1, 'Invernadero Experimental');

-- 3. Parcelas y Cultivos
INSERT INTO parcelas (id, finca_id, nombre_parcela, cultivo) VALUES 
(1, 1, 'Parcela Alfa', 'Tomate'),
(2, 3, 'Parcela Beta', 'Tomate'),
(3, 5, 'Invernadero Central', 'Tomate');

-- 4. Dispositivos vinculados a los device_id reales de DENODL
-- (Sustituye '100100011E00XXXX' por el ID real de la tercera sonda)
INSERT INTO dispositivos (id, parcela_id, device_id, proveedor, nombre_sensor) VALUES 
(1, 1, '100100011E0022FF', 'DENODL', 'Sonda Sector 1'),
(2, 2, '100100011E00B57E', 'DENODL', 'Sonda Sector 2'),
(3, 3, '100100011E00XXXX', 'DENODL', 'Sonda Invernadero');
```
    
Nota de rendimiento: El índice idx_fecha_dispositivo es vital para que tu Dashboard web en PHP cargue los gráficos al instante cuando haya decenas de miles de filas acumuladas.
## Paso 3: Script de Ingesta Automática (ingest_smartsoil.php)
Dado que te mueves como pez en el agua con PHP, puedes programar un script ingest_smartsoil.php que se ejecute mediante un Cron Job cada 15 o 30 minutos en el servidor:

```PHP
<?php
// ==========================================
// SmartSoil 5G - Script de Ingesta DENODL
// ==========================================

// Configuración de la API
$api_base_url = "https://z.denodl.com/dapi/v2";
$api_key      = "TU_API_KEY_O_TOKEN_AQUI"; // El token de autorización de DENODL

// Conexión a la base de datos MySQL usando PDO
$host    = "localhost";
$db      = "smartsoil_5g";
$user    = "tu_usuario_db";
$pass    = "tu_contrasenya_db";

try {
    $pdo = new PDO("mysql:host=$host;dbname=$db;charset=utf8mb4", $user, $pass, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC
    ]);
} catch (PDOException $e) {
    die("Error de conexión a la base de datos: " . $e->getMessage());
}

// 1. Obtener de tu BBDD los nodos (sondas) activos que gestionas en Viagro
$stmt_nodos = $pdo->query("SELECT id, denodl_device_id FROM dispositivos");
$dispositivos = $stmt_nodos->fetchAll();

// Definir el rango temporal de la consulta (ej. últimas 2 horas para asegurar solape sin duplicar)
$start_time = urlencode(date('Y-m-d\TH:i:s\Z', strtotime('-2 hours')));
$end_time   = urlencode(date('Y-m-d\TH:i:s\Z'));

foreach ($dispositivos as $disp) {
    $idNode = $disp['denodl_device_id']; // El ID que reconoce la API de DENODL
    $db_dispositivo_id = $disp['id'];   // Tu ID interno en la tabla de MySQL

    // Construir la petición al endpoint /v2/data/{idNode}[cite: 1]
    $url = "{$api_base_url}/data/{$idNode}?start={$start_time}&end={$end_time}";

    $ch = curl_init($url);
    curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
    curl_setopt($ch, CURLOPT_HTTPHEADER, [
        "Authorization: Bearer " . $api_key,
        "Accept: application/json"
    ]);

    $response = curl_exec($ch);
    $http_code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);

    if ($http_code === 200 && $response) {
        $data = json_decode($response, true);
        
        // Procesamiento de las series temporales devueltas por DENODL
        // Nota: Adaptaremos las claves internas según el JSON exacto que devuelva tu nodo
        if (!empty($data)) {
            $stmt_insert = $pdo->prepare("
                INSERT INTO lecturas_sondas 
                (dispositivo_id, fecha_hora, humedad_volumetrica, tension_hidrica, temperatura_suelo, conductividad_aparente, conductividad_poro)
                VALUES (:disp_id, :fecha, :humedad, :tension, :temp, :ec_ap, :ec_poro)
                ON DUPLICATE KEY UPDATE fecha_hora = fecha_hora;
            ");

            // Recorrido de los registros devueltos por la API
            foreach ($data as $registro) {
                // Mapeo de variables (ajustar nombres de claves según el JSON real de tu sonda)
                $stmt_insert->execute([
                    ':disp_id' => $db_dispositivo_id,
                    ':fecha'   => $registro['timestamp'] ?? date('Y-m-d H:i:s'),
                    ':humedad' => $registro['vwc'] ?? null,               // % Humedad volumétrica
                    ':tension' => $registro['tension'] ?? null,         // kPa Tensión hídrica
                    ':temp'    => $registro['temperature'] ?? null,     // ºC Temperatura
                    ':ec_ap'   => $registro['ec_apparent'] ?? null,     // dS/m Conductividad aparente
                    ':ec_poro' => $registro['ec_pore'] ?? null          // dS/m Conductividad del poro
                ]);
            }
            echo "Sonda [{$idNode}]: Sincronización exitosa.\n";
        }
    } else {
        echo "Error al conectar con la sonda [{$idNode}]. Código HTTP: {$http_code}\n";
    }
}
?>
```






>>>>>>> origin/main
