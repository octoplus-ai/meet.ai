# OctoMeet

Aplicación privada de inteligencia de reuniones. React/Vite en `src/`, funciones Node en `api/`, Supabase para identidad/datos, y grabador separado en `../octomeet-bot/`.

## Estado de lanzamiento

Leer [COMMERCIAL-READINESS.md](./COMMERCIAL-READINESS.md). Las correcciones de esta auditoría son locales: compilar y pasar pruebas no certifica los proveedores, permisos, cobros ni borrado de archivos de producción.

## Desarrollo

1. Node 24 LTS y `npm ci`.
2. Copiar `.env.example` a `.env.local` y configurar un ambiente de prueba con credenciales propias. Nunca usar claves `VITE_*` para secretos.
3. `npm run dev`, en http://127.0.0.1:5173.
4. Registrar exactamente el callback local de Google y definir `APP_URL`/`GOOGLE_REDIRECT_URI` con el mismo origen. Reiniciar Vite al modificar variables o helpers API.

El servidor local ejecuta los handlers reales de `api/`: ya no existe un proxy anónimo de IA ni ingreso simulado. Sin base de datos y OAuth configurados se muestra el acceso privado, no datos de demostración. `npm run preview` solo sirve el frontend compilado; no equivale al backend de producción.

## Usuarios y permisos

- Autenticación real mediante Google y sesiones del servidor.
- Acceso cerrado: Santiago, el remitente técnico configurado y correos de `APP_ALLOWED_EMAILS`.
- Autorizar un correo no le asigna plan pago. El plan se conserva al reconectar Google y lo actualiza Stripe.
- Eliminar un correo invitado de la lista invalida su acceso en la próxima comprobación.
- Los destinatarios de informes usan un enlace público habilitado explícitamente o verifican su identidad. No adquieren permiso para generar IA a cargo del propietario.
- Equipos/workspaces, SSO organizacional, agenda pública y reglas globales de retención no están implementados. La interfaz ya no anuncia esos procesos como completados.

## Verificación

```sh
npm test
npm run build
npm audit
npm run test:browser
npm run check:release
```

Las pruebas API usan servicios simulados; las migraciones se ejecutan también sobre PostgreSQL WASM (PGlite) en memoria. No gastan créditos, envían correos ni cobran. Playwright está fijado en este proyecto. Por defecto usa Edge instalado (o `TEST_BROWSER=chrome`); en Linux/CI instalar Chromium y seleccionar `TEST_BROWSER=chromium`:

```sh
npx --no-install playwright install chromium
# TEST_BROWSER=chromium npm run test:browser  (shell POSIX)
# $env:TEST_BROWSER='chromium'; npm run test:browser  (PowerShell)
```

`test:browser` inicia y detiene Vite automáticamente en 5187. Para reutilizar un servidor local, definir `TEST_BASE_URL`. Comprueba login anónimo, UI con respuestas sintéticas, sincronización de cámara y navegador → HTTP real → proxy privado con DB/storage simulados. No reemplaza aceptación autenticada de producción. También ejecutar `node --test test/*.test.js` en orquestador y worker.

`.github/workflows/checks.yml` ejecuta estas pruebas, build y audit sin secretos ni despliegues. Es un archivo preparado localmente; configurar su check como obligatorio en GitHub es un paso posterior. `check:release` comprueba presencia/formato de configuración local, sin imprimir valores ni contactar servicios. No es una aprobación de lanzamiento.

## Cámara y almacenamiento

La cámara de **quien esté hablando**, durante una pantalla compartida, es un video separado: se puede activar/desactivar y mover con puntero o teclado. Nunca se incrusta en el video principal. Intervalos sin una cámara fresca y reconocida se ocultan; una captura fallida no se reemplaza por el último rostro congelado. No recupera cámaras que nunca se capturaron en reuniones históricas.

El grabador tiene un máximo de 120 minutos, conservando 60 minutos para Free. El inicio usa un compositor temprano y evita esperar al mensaje de consentimiento para comenzar a capturar; la latencia real debe medirse en staging.

Nuevas grabaciones requieren `R2_PRIVATE_BUCKET` separado del bucket legado y con acceso público desactivado. La DB guarda referencias privadas por propietario/reunión; el navegador sólo recibe `/api/media/access`, con autorización por request y soporte Range. El código no despublica automáticamente grabaciones históricas ni completa su borrado físico.

## Base y límites operativos

Antes de desplegar código nuevo, revisar y aplicar en **staging** las migraciones versionadas en `supabase/migrations` en orden de nombre, con backup y verificación del esquema existente. No se ejecutaron en producción. Los nuevos RPC son exclusivamente del backend (`service_role`); clientes anónimos/autenticados no deben recibir acceso directo a tablas privadas.

Definir `AI_DAILY_BUDGET_UNITS` y `AI_USER_DAILY_BUDGET_UNITS`: enteros positivos, límites operativos compartidos por instancias, **no dólares ni cupos del plan**. Las unidades de cada operación están en `api/lib/ai-budget.js`; elegir valores con costos y tráfico observados. Sin migración o configuración, nuevas solicitudes IA fallan cerradas. `node --env-file=.env.local scripts/check-ai-readiness.mjs` hace sólo una consulta de metadata a la DB configurada (sin generar IA). No usar credenciales de producción para probar migraciones.

## Integraciones

Anthropic: informes/chat/documentos. OpenAI: imágenes en presentaciones. DeepL: traducción. ElevenLabs: voz/doblaje. Google: identidad/calendario/correo. Stripe: checkout y portal. Sus credenciales y saldo son independientes del plan de OctoMeet.

En el despliegue separado del grabador/orquestador verificar también `ASSEMBLYAI_API_KEY` (transcripción), `GOOGLE_STORAGE_STATE` (sesión del bot), credenciales de Fly y R2. No corresponden a secretos `VITE_*` ni deben copiarse al navegador. El checker local de la app no inspecciona la configuración de esos servidores.

Slack/Discord/Zapier aceptan únicamente sus hosts HTTPS oficiales. Los webhooks personalizados requieren `WEBHOOK_ALLOWED_HOSTS`; no se siguen redirecciones. No hay integración activa con un proveedor solo porque aparezca su nombre en el catálogo.

`GET /api/health` es liveness mínimo. `?details=1` requiere sesión y muestra presencia de configuración, nunca secretos. La presencia de una clave no demuestra que sea válida.

## Despliegue

No desplegar sin cerrar los bloqueantes del informe. Verificar proyecto, dominio, commit y ambiente. Configurar secretos por ambiente, índices únicos de la base y cron autenticado. App/orquestador/worker deben actualizarse coordinadamente: los pases de carga ahora incluyen vencimiento. No aplicar migraciones destructivas ni desplegar directamente sobre clientes sin validación en staging.
