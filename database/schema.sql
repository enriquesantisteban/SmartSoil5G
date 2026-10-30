-- 1. Tabla de Parcelas/Fincas
CREATE TABLE parcelas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nombre VARCHAR(100) NOT NULL,
    ubicacion VARCHAR(100),
    cultivo VARCHAR(50),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 2. Tabla de Dispositivos / Sondas DENODL
CREATE TABLE dispositivos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    denodl_device_id VARCHAR(50) UNIQUE NOT NULL, -- ID de la sonda en la API
    parcela_id INT,
    nombre_sensor VARCHAR(50),
    latitud DECIMAL(10,8),
    longitud DECIMAL(11,8),
    FOREIGN KEY (parcela_id) REFERENCES parcelas(id) ON DELETE CASCADE
);

-- 3. Tabla de Lecturas Telemétricas (Series Temporales para Big Data/IA)
CREATE TABLE lecturas_sondas (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    dispositivo_id INT NOT NULL,
    fecha_hora DATETIME NOT NULL,
    humedad_volumetrica DECIMAL(5,2),   -- %
    tension_hidrica DECIMAL(7,2),       -- kPa
    temperatura_suelo DECIMAL(4,2),     -- ºC
    conductividad_aparente DECIMAL(5,3),-- dS/m
    conductividad_poro DECIMAL(5,3),    -- dS/m
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (dispositivo_id) REFERENCES dispositivos(id) ON DELETE CASCADE,
    INDEX idx_fecha_dispositivo (dispositivo_id, fecha_hora) -- Índice para consultas rápidas
);
