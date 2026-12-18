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

## Acceso de administrador con Google

La aplicación usa Auth.js con sesión JWT y no da privilegios por el mero hecho de iniciar sesión con Google. Solo reciben el rol `admin` las cuentas con email verificado que estén incluidas en `ADMIN_EMAILS`; otras cuentas obtienen una sesión sin acceso al panel. Las páginas y todas las API de datos comprueban el rol en el servidor.

Configura estas variables en `.env.local` para desarrollo y en **Vercel → Project Settings → Environment Variables** para producción:

```env
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
AUTH_SECRET=
AUTH_TRUST_HOST=true
ADMIN_EMAILS=admin@tu-dominio.com
```

Genera `AUTH_SECRET` con `pnpm exec auth secret` y añade a `ADMIN_EMAILS` los emails Google autorizados, separados por comas. En Google Cloud Console, crea un cliente OAuth de tipo aplicación web y registra estas URI de redirección autorizadas:

- Desarrollo: `http://localhost:3000/api/auth/callback/google`
- Producción: `https://<dominio-de-vercel-o-dominio-propio>/api/auth/callback/google`

Si Google también solicita orígenes JavaScript autorizados, registra `http://localhost:3000` y el origen HTTPS de producción. En Vercel Auth.js detecta el host de la plataforma; `AUTH_URL` no es necesario salvo que la aplicación se sirva bajo una ruta base personalizada.

Las credenciales de OAuth y `AUTH_SECRET` son secretos de servidor. No las publiques ni uses prefijos `NEXT_PUBLIC_`.

## Asistente agronómico Gemini

El botón flotante **Asistente agronómico** consulta las lecturas DENODL en modo de solo lectura y muestra respuestas Gemini, agregados, comparativas y gráficos sencillos. Si DENODL no entrega lecturas reales, el chat informa que faltan datos en vez de presentar valores de demostración como reales.

Configura estas variables únicamente en el entorno del servidor (por ejemplo, `.env.local` para desarrollo o las variables de entorno del despliegue):

```env
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
```

`GEMINI_API_KEY` no debe llevar el prefijo `NEXT_PUBLIC_` ni incluirse en código cliente. `GEMINI_MODEL` acepta únicamente `gemini-3.5-flash-lite` o `gemini-3.1-flash-lite`, modelos Flash-Lite con entrada y salida gratuitas y function calling. El servidor no cambia a un modelo de pago si el modelo no está disponible. El nivel gratuito y sus cuotas dependen de la disponibilidad y condiciones vigentes de Google AI Studio; configura la clave sin activar facturación. Los errores de autenticación, cuota y disponibilidad se explican en el chat y no afectan al dashboard.

El chat consulta hasta 60 días de histórico DENODL. Como la API limita cada consulta a 14 días, el servidor divide automáticamente el intervalo y combina las lecturas antes de calcular los resúmenes. Las preguntas de riego usan directamente la proyección de humedad, calibrada con el histórico diario de Open-Meteo y las lecturas observadas, para dar una decisión breve y consistente; Gemini sigue atendiendo las demás consultas.

Al probar una consulta que active herramientas, el servidor conserva los roles válidos de Gemini al enviar el resultado de cada función. Si Gemini rechaza una petición con HTTP 400, revisa el log `[api/chat] Gemini upstream error`: registra únicamente el estado HTTP, el código del proveedor y la categoría, nunca la API key, el historial ni la pregunta.

Para probar localmente:

1. Añade las dos variables anteriores a `.env.local` y reinicia `pnpm dev`.
2. Asegúrate de tener configuradas las variables existentes `DENODL_API_KEY` y `DENODL_DEVICE_ID` si quieres consultar lecturas reales.
3. Abre el asistente en la esquina inferior derecha, pregunta por una métrica o usa los chips de acceso rápido; prueba también una comparativa o una consulta sin lecturas.
4. Si Gemini no está configurado, el modelo no está disponible o se alcanza la cuota, revisa el mensaje del chat. No es necesario habilitar facturación para ejecutar el proyecto.

Las herramientas del modelo solo aceptan métricas, periodos y sondas de listas permitidas. Las lecturas se filtran y agregan en el servidor; las comparativas del asistente muestran los nombres reales de las fincas, parcelas y sondas asociados a cada dispositivo. Las credenciales no se envían al modelo. El historial vive en la sesión de la página y se puede limpiar desde el chat.
# Autenticación y permisos

La aplicación usa NextAuth v5 (sesión JWT) con Google OIDC y credenciales, y Supabase Postgres para usuarios y permisos. Ejecuta `database/auth-schema.sql` en el SQL Editor de Supabase. La clave `SUPABASE_SERVICE_ROLE_KEY` solo se usa desde el servidor; nunca la expongas con prefijo `NEXT_PUBLIC_`.

Configura en Vercel: `AUTH_SECRET` (secreto aleatorio largo), `AUTH_TRUST_HOST=true`, `ADMIN_EMAILS` (correos separados por coma), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`. Mantén también las variables DENODL y Gemini que use la aplicación. En Google Cloud Console, crea un cliente OAuth de tipo aplicación web y añade como URI autorizadas `http://localhost:3000/api/auth/callback/google` y `https://TU-DOMINIO/api/auth/callback/google` (incluye el dominio de producción de Vercel si es distinto). Los orígenes JS autorizados son `http://localhost:3000` y `https://TU-DOMINIO`.

Para dar de alta a alguien, entra como admin en `/admin/usuarios`, indica nombre, correo, una o varias fincas (separadas por coma, usando el nombre exacto de HydroBall) y permiso. La contraseña es opcional; si no se define, esa cuenta solo podrá entrar con Google y el correo verificado coincidente. Si el usuario ya existe, guardar su mismo correo actualiza las fincas y el permiso; contraseña vacía conserva su contraseña. `read` permite consulta; `write` y `read_write` permiten las rutas de escritura cuando existan. Los administradores de `ADMIN_EMAILS` tienen acceso completo sin registro en la tabla.

La API REST de Supabase se consulta con rol de servicio desde el backend. Si faltan variables o falla la base, la autenticación no concede permisos.

## Inicio de sesión y configuración de despliegue

Google OAuth y correo/contraseña usan Auth.js y la misma sesión JWT. El correo verificado de Google debe estar en `ADMIN_EMAILS` o tener un registro en `public.users`. El acceso por contraseña requiere un registro con `password_hash`; tanto el rol `admin` de la base como la lista `ADMIN_EMAILS` conceden el rol admin. Las rutas `/admin` y sus API vuelven a comprobar ese rol en el servidor.

Variables para Vercel: `AUTH_SECRET`, `AUTH_TRUST_HOST=true`, `ADMIN_EMAILS`, `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`. Para habilitar Google OAuth, configura también `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`. La base Supabase requiere el esquema `database/auth-schema.sql`. Las claves OAuth y la service role key son solo de servidor; no uses prefijo `NEXT_PUBLIC_`.

En Google Cloud Console, usa un cliente OAuth de tipo aplicación web. Registra como URI de redirección autorizada, exactamente, `https://<dominio>/api/auth/callback/google` para cada dominio de producción usado. Para desarrollo local, registra `http://localhost:3000/api/auth/callback/google`. Si se configura el campo de origen JavaScript autorizado, usa solo el origen (`https://<dominio>` o `http://localhost:3000`), sin la ruta callback. Google requiere que el URI de redirección coincida exactamente con el enviado por la aplicación ([documentación de Google](https://developers.google.com/identity/protocols/oauth2/web-server)).
