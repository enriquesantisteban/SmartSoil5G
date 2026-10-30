# 🌾 SmartSoil 5G: Analítica Predictiva IoT para Agricultura Regenerativa

> Proyecto de Fin de Curso — Especialización en Inteligencia Artificial y Big Data aplicados a entornos 5G.

## 📌 Descripción del Proyecto
**SmartSoil 5G** es una plataforma tecnológica avanzada diseñada para monitorizar, almacenar y analizar en tiempo real los parámetros biofísicos del suelo mediante sondas IoT de alta precisión (DENODL). El proyecto unifica **conectividad 5G/IoT**, **procesamiento Big Data de series temporales** y **modelos de Inteligencia Artificial** orientados a optimizar la gestión hídrica y respaldar la transición hacia la **Agricultura Regenerativa**.

A diferencia de las soluciones convencionales de monitorización estática, SmartSoil 5G analiza la dinámica compleja del suelo (como las curvas de retención de humedad y la conductividad del poro) para ayudar a regenerar la salud del suelo y maximizar la eficiencia en el uso del agua.

---

## 🚀 Arquitectura Tecnológica y Stack
El ecosistema del proyecto se divide en las siguientes capas:

* **Conectividad & Captura (5G / IoT):** Recepción de telemetría masiva desde sondas de suelo mediante la API REST v2 de DENODL.
* **Pipeline de Datos (Big Data):** Automatización de ingesta mediante **GitHub Actions** (Python) que descarga registros periódicos de series temporales.
* **Persistencia:** Base de datos relacional optimizada en **MySQL** con índices temporales para un rendimiento fluido en dashboards.
* **Inteligencia Artificial y Analítica (Próximamente):** Modelos de Machine Learning (Python / Scikit-Learn / TensorFlow) para la predicción de estrés hídrico y evolución de nutrientes.
* **Frontend & Dashboard:** Interfaz web interactiva desarrollada en **PHP, JavaScript (Chart.js) y CSS** para la visualización de gráficas y alertas en tiempo real.

---

## 📊 Variables Críticas Analizadas
El sistema procesa y evalúa de manera cruzada 5 parámetros fundamentales extraídos de las sondas:
1. **Humedad Volumétrica (%)**: Volumen de agua presente en el suelo.
2. **Tensión Hídrica (kPa)**: Succión o fuerza con la que las raíces deben extraer el agua.
3. **Temperatura del Suelo (ºC)**: Condicionante clave de la actividad microbiana y la evapotranspiración.
4. **Conductividad Aparente (dS/m)** y **Conductividad del Poro (dS/m)**: Control de la dinámica de sales, nutrientes y respeto por la microbiología del suelo regenerativo.

---

## ⚙️ Estructura del Repositorio
```text
smartsoil-5g/
│
├── .github/
│   └── workflows/
│       └── smartsoil_cron.yml   # Automatización del pipeline de ingesta (GitHub Actions)
│
├── scripts/
│   └── ingest.py                # Script en Python para la ingesta de la API de DENODL
│
├── database/
│   └── schema.sql               # Estructura relacional de MySQL (Tablas y relaciones)
│
├── web/                         # Dashboard e interfaz visual (PHP / JS / CSS)
│   └── index.php                
│
└── README.md                    # Documentación del proyecto
```

## 👨‍💻 Creador del Proyecto
Desarrollado por Enrique Santisteban Fernández
