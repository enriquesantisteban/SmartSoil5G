-- ===================================================
-- SmartSoil 5G - Esquema Base (Auto-Discovery)
-- Archivo: database/schema.sql
-- ===================================================

CREATE DATABASE IF NOT EXISTS smartsoil_5g CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE smartsoil_5g;

CREATE TABLE IF NOT EXISTS usuarios (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nombre VARCHAR(100) NOT NULL,
    denodl_api_key VARCHAR(255) NULL,
    creado_en TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS fincas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    usuario_id INT NOT NULL,
    nombre_finca VARCHAR(100) NOT NULL,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS parcelas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    finca_id INT NOT NULL,
    nombre_parcela VARCHAR(100) NOT NULL,
    cultivo VARCHAR(100) NOT NULL,
    tipo_suelo VARCHAR(50) DEFAULT 'Regenerativo',
    FOREIGN KEY (finca_id) REFERENCES fincas(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS dispositivos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    parcela_id INT NOT NULL,
    device_id VARCHAR(50) NOT NULL UNIQUE,
    proveedor VARCHAR(50) DEFAULT 'DENODL',
    nombre_sensor VARCHAR(100) NOT NULL,
    FOREIGN KEY (parcela_id) REFERENCES parcelas(id) ON DELETE CASCADE
);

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

-- Único INSERT manual permitido: Tu usuario y tu llave maestra de la API
INSERT INTO usuarios (id, nombre, denodl_api_key) VALUES 
(1, 'Administrador Demo', '8785900644D0180B9E61848858F5F652A3CE98F494EF86163A5265BCFC77CDC1');
