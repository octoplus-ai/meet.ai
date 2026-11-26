# OctoMeet: auditoría previa al lanzamiento

Fecha: 12 de octubre de 2026. Cuenta indicada: `santiago@octoplusteam.com`.

## Dictamen

**NO-GO para venta abierta por ahora.** Se corrigieron fallos importantes en el código local y se agregaron pruebas. No se modificó producción, no se cobró, no se enviaron correos y no se inició ninguna grabación real. La auditoría no certifica cumplimiento legal, seguridad absoluta ni disponibilidad de proveedores.

La app ya tenía trabajo valioso e integraciones reales. Se conservaron proveedores, precios y cupos de documentos/decks. La nueva implementación de cámara sigue **a quien habla**, como se aclaró durante la investigación: es opcional, separada y movible, no un recuadro incrustado. El máximo de captura quedó en 120 minutos, con el límite menor de Free de 60 minutos. No se aprobó todavía su funcionamiento en una reunión real de dos horas.

## Alcance y evidencia

- Revisión de frontend, APIs, autenticación, permisos por usuario, compartir, IA, cobros, cargas, orquestador, worker y configuración de despliegue.
- Proyecto Vercel verificado: `meet-ai`, dominio `meet.octoplusteam.com`; producción READY en commit `700e8a47df8a4c0dc81d1f0afbebfb262e0d08be`, igual al HEAD local inicial. Los cambios de esta auditoría todavía no están allí.
- Se consultaron nombres/ambientes de variables sin descifrar sus valores. Tener una variable no demuestra una integración operativa.
- Producción sin sesión: `/api/me` devolvió usuario nulo; `/api/meetings` y `/api/settings`, 401. El antiguo `/api/artifacts` devolvía 200 vacío y `/api/health` exponía configuración/cuota; se corrigieron localmente.
- Los logs consultados mostraron llamadas repetidas del cron con `invalid_grant` al refrescar Google. No se atribuye ese fallo a Santiago sin comprobar su sesión: puede afectar también al remitente técnico.
- La clave Anthropic del archivo local devolvió 401 en una consulta de modelos, sin generación paga. **No demuestra que la clave de producción sea inválida.** En producción hay clave configurada, pero no se probó una generación autenticada.
- `OPENAI_API_KEY` estaba configurada solo en Production: las imágenes en Preview/Development requieren configuración propia. `CRON_SECRET` no figuraba en la metadata consultada.
- No se pudo inspeccionar una sesión de navegador autenticada de Santiago. No se modificó su plan ni se usó su identidad para emitir sesiones artificiales.

## Hallazgos corregidos localmente

| Área | Problema | Corrección y límite |
|---|---|---|
| Login | Entrada simulada/localStorage podía mostrar la app sin sesión | Solo sesión real del servidor y Google; lista cerrada de correos autorizados |
| OAuth | Estado no vinculado al navegador; cada login podía restablecer Free | Estado firmado con caducidad, PKCE y preservación del plan; origen canónico de callback |
| Perfil | Serialización de `app_users` podía exponer credenciales de integraciones | Proyección explícita de campos públicos y aviso de reconexión Google |
| Compartir | Cookie de verificación falsificable y comprobaciones dispares | Cookies firmadas, vencimiento, revocación y autorización común para informe/edición/medios/IA |
| OTP | Intentos y consumo vulnerables a errores/concurrencia | Código criptográfico, cooldown, consumo/contador condicional y fallo real de envío |
| IA | Errores indistinguibles de plan, proveedor o guardado | Errores útiles; dueño para generar; destinatarios solo abren artefactos guardados |
| Cuotas | Carrera de concurrencia y pérdida de cupo por errores | Reservas transaccionales PostgreSQL, devolución idempotente y expiración; artefacto/consumo atómicos, sin fallback en memoria |
| Artefactos | Regeneración podía perder caché; imágenes adjuntas desaparecían | Upsert y conjunto completo de imágenes persistido; validación anidada de documentos/decks |
| Transcripciones | Informe local con ID/video de demo no servía a APIs de generación | Importación en tablas reales por propietario; fuente preservada y reintentos idempotentes |
| Costos | Abrir listado podía regenerar reportes históricos | Quitada reanálisis automática de históricos; recuperación de capturas activas conservada |
| Presupuesto | Límites IA por instancia y reservas huérfanas | Presupuesto global y por cuenta persistente, ráfagas con reloj DB, límites explícitos y mantenimiento autenticado; unidades operativas, no USD |
| Recuperación | Análisis fallido podía perder fuente o borrar informe anterior | Fuente y media persistidas antes de IA; RPC parcial/atómico con bloqueo de dueño y reunión; reintento usa transcripción conservada y no cuenta fallos como éxitos |
| Privacidad de medios | Links públicos o firmas duraderas entregadas al cliente | Nuevos objetos en bucket privado separado; URLs locales con autorización por request, GET/HEAD/Range y cancelación; histórico público sigue pendiente |
| Cámara opcional | Rostro equivocado/congelado, grabación incrustada y sincronización rota al reabrir | Selección estricta de hablante/cámara fresca, manifiesto de intervalos, OFF seguro, archivo separado, botón/movimiento y reconexión del video al remontar |
| Voz/traducción | Lotes largos truncados; TTS nuevo público; doblaje duplicado | Lotes completos, sin nuevas publicaciones TTS y claim único de inicio de doblaje |
| Stripe | Firmas sin ventana temporal, eventos viejos y checkout duplicado | Validación de firma/edad, estado canónico, guard por suscripción, checkout/portal reales |
| Borrado | Eliminación de datos antes de cancelar pago o detener bot | Confirmar cancelación/detención primero; falla conserva lo necesario para reintentar. Objetos externos siguen pendientes |
| Grabador | Cierre sin confirmar, recortes de contenido válido y temporales reutilizados | ACK y drenado de chunks, cierre FFmpeg confirmado, principal sin recortes heurísticos, archivos aislados por reunión y entrega independiente de IA/PiP; falta Linux real |
| Cargas | Body grande antes de validar, URL arbitraria y tickets no revocables | Ticket de 15 minutos ligado a reunión, hash persistido y revalidación de dueño/reunión antes de buffer y ASR; rechaza URL arbitraria/duración inválida; replay distribuido pendiente |
| Red | URLs arbitrarias podían abrirse en navegador del bot; webhooks arbitrarios | Validación exacta HTTPS/Google Meet en 3 capas, revisión de redirecciones principales; hosts de webhooks autorizados sin redirects |
| Diagnóstico/cron | `x-vercel-cron` bastaba; secretos en query de diagnósticos | Bearer secreto obligatorio; diagnósticos no aceptan secreto en URL; health público mínimo |
| UI | Éxitos simulados en facturación, equipos, agenda y ajustes | Portal, logout-all y guardados reales; funciones no implementadas claramente informadas |
| UI de datos | Rename/delete ignoraban fallo; informes fallidos desaparecían | Confirmar respuesta antes de cambiar estado; capturas fallidas visibles; error de carga/reintento |
| UI móvil/comercial | Tabla comprimida, compartir daba falso éxito y planes prometían funciones inexistentes | Tabla desplazable, controles visibles a 360 px, guardado confirmado y retiro de claims no respaldados (SSO, HIPAA, retención, equipos); precios conservados |
| Desarrollo | Proxy IA anónimo y API desconocida devolvía HTML | Handlers API reales, 401/404 JSON, límite de body, localhost y comprobación de origen |
| Dependencias/CI | Herramientas antiguas y falta de control repetible | Vite 7.3.7, Nodemailer 10.1, Tailwind 4.3.3 compilado; Node 24/lockfiles; workflow local preparado con tests/build/audit, sin secretos ni despliegue |
| Imágenes de servidores | `COPY . .` podía incorporar archivos locales de aprovisionamiento/logs | Dockerfiles copian sólo fuentes runtime y entrypoint; dockerignore excluye sesiones, logs y archivos de secretos; build Docker pendiente |

## Bloqueantes pendientes antes de vender

1. **Privacidad y borrado de grabaciones.** El acceso privado nuevo está implementado localmente, pero falta crear/configurar y comprobar `R2_PRIVATE_BUCKET` con acceso público OFF, separado del legado. Ocultar links en respuestas NO revoca URLs públicas históricas; migrar inventario de videos, portadas, PiP y clips TTS con autorización y backup. El borrado externo trazable sigue pendiente de autorización explícita del usuario tras bloqueo de revisión de seguridad: no se implementaron eliminadores ni se borraron objetos reales. Debe conservar identificadores de proveedores, incluidos doblajes de estado incierto, hasta completar la limpieza. No prometer eliminación integral.
2. **Google y cuenta real.** Reconectar las cuentas que muestran `invalid_grant`, incluyendo remitente técnico si corresponde. Verificar con Santiago el plan actual, scopes de calendario/correo, callback y estado de la app OAuth para los usuarios que se invitarán. La corrección evita futuros resets de plan, pero no repara automáticamente un plan previamente degradado.
3. **Generación real y ambientes.** Validar claves y saldo de producción sin exponerlos; la consulta local previa devolvió 401 y no demuestra un fallo productivo. El control local `check:release` actualmente falla por configuración completa ausente: no se cargó una copia productiva para resolverlo. Definir presupuestos operativos positivos antes de habilitar IA. Probar documento, deck con/sin imágenes, reapertura, traducción, voz y fallo recuperable con una cuenta real. Free conserva 0 documentos/decks: no se modificó el plan de Santiago para saltar esa regla.
4. **Base de datos.** Se agregaron migraciones versionadas `001_ai_limits`, `002_core_guards` y `004_media_report_delivery`; están probadas en PostgreSQL WASM en memoria, NO aplicadas a staging/producción. Revisar duplicados/esquema antes de los índices únicos y RLS/grants antes de aplicar. `scripts/check-schema.sql` y `check-ai-readiness.mjs` consultan metadata. Probar concurrencia multi-conexión y restauración de backup en una base separada; PGlite no demuestra carga distribuida.
5. **Pagos y operación real.** Configurar portal Stripe y `CRON_SECRET`; probar checkout en modo test, webhook duplicado/tardío, cambio/cancelación, no duplicar suscripción y luego validación real controlada. Confirmar políticas de facturación, privacidad/consentimiento y soporte antes de ofrecer contratos; no se auditaron como asesoría legal.
6. **Despliegue coordinado y captura.** App, migraciones, orquestador, worker y warm pools deben actualizarse coordinadamente en staging. Faltan imágenes Linux con FFmpeg/X11/Pulse, credenciales válidas del navegador y prueba real de 120 minutos (60 Free), carga, reproducción, cámara OFF/ON, cambios de hablante, cámara apagada, pantalla 720p/1080p, CPU, reconexión y recuperación. No se midió demora inicial en Meet real. El proxy de media corta a 55 s (función 60 s): aprobar reproducción por rangos y resolver/ensayar descargas completas grandes con redes lentas antes de prometerlas.
7. **Abuso, costos y escala.** Presupuestos IA y reservas ya son durables en el código, pero falta aplicarlos, fijar límites según costos observados y monitorearlos. Cola/registro/cupos de grabación del orquestador mantienen dependencia de memoria/instancia única; los tickets tienen revocación persistida pero no consumo único distribuido. No se verificó alta disponibilidad ni carga; limitar el alcance inicial y cerrar esto antes de escalar. La restricción de navegación principal no es un firewall completo de subrecursos. Falta política operativa de alertas, soporte, incidentes, retención y revisión comercial/legal.

## Funciones que no se deben ofrecer como terminadas

Workspaces/equipos administrables, SSO empresarial, páginas públicas de agenda, reglas organizacionales de acceso/retención, filtros host-only y controles separados de transcripción. Se retiraron o aclararon controles ficticios. Revisar la página de planes y material comercial para no vender capacidades aún no implementadas ni prometer compatibilidad de grabador con plataformas distintas de las probadas.

## Decisión sobre la cámara de quien habla

Se mantiene una implementación **opcional y desactivable** para validar en staging. La pantalla principal no debe depender de ella ni llevarla incrustada; si falta evidencia de cámara fresca/hablante o de alineación, se informa indisponibilidad. El backend registra cobertura, razón y estados; el reproductor oculta huecos, sincroniza al reabrir y permite mover el recuadro. Los eventos de frames y estado de pista son mejores señales que dimensiones de un `<video>` o su último fotograma, pero no prueban por sí solos identidad semántica del hablante. [Frames de video](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback), [estado de la pista](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/muted).

No se migró de proveedor: la alternativa directa Meet Media API no admite nuevas inscripciones al Developer Preview según la documentación vigente, por lo que no es una salida inmediata sin comprobar acceso existente. Recall ofrece diseños mezclados y medios por participante como alternativa a evaluar, no equivalentes automáticamente a una cámara móvil durante reproducción; implicaría confirmar acceso, costo y contrato de datos. [Google Meet Media API](https://developers.google.com/workspace/meet/media-api/guides/get-started), [Recall: capacidades del bot](https://docs.recall.ai/docs/bot-overview).

Criterio de salida: si el fixture Linux y las reuniones controladas no mantienen una cámara correcta y sincronizada, lanzar sin esta función (`PIP_DURING_SHARE=0`) en lugar de prometerla. No puede reconstruirse una cámara ausente de un video histórico ya grabado.

## Verificación reproducible

Resultado del cierre local: **135/135 pruebas de app, 18/18 de worker y 9/9 de orquestador aprobadas; 10 escenarios de navegador aprobados; build exitoso.** Ninguna prueba creó reuniones, cargos ni correos reales. `check:release` falla correctamente por configuración de ambiente ausente; no se interpretó como un fallo de las pruebas ni se eludió cargando secretos productivos.

- `npm test`: acceso, aislamiento, OAuth, OTP, media, IA, cuotas, Stripe, detención previa al borrado, URLs, integraciones, reintentos y HTTP local. Migraciones ejecutadas en PGlite; proveedores y demás DB simulados. No equivale a producción.
- `npm run test:browser`: login privado y dashboard en 360/768/1280 px; importación/reapertura/error; compartir sin falso éxito; recuadro con remount, seek, huecos de cobertura y teclado. `browser-media` prueba navegador → HTTP → handler real → almacenamiento/DB simulados con fixture >4 MiB, Range/HEAD/416 y revocación. No sustituye OAuth real ni reproducción de dos horas.
- `npm run build`: build de producción. Queda advertencia de bundles grandes; no se ocultó el warning.
- `npm audit --json`: **0 vulnerabilidades conocidas en app, worker y orquestador**, incluyendo herramientas de desarrollo, después de la autorización humana para consultar npm. Tailwind 4.3.3 reemplazó la cadena vulnerable; se revisaron capturas locales de login/dashboard y cámara. Sigue pendiente matriz real Chrome/Safari/Firefox y accesibilidad completa. [Compatibilidad de Tailwind 4](https://tailwindcss.com/docs/upgrade-guide).
- Pruebas bot: `node --test test/*.test.js`; compositor ejecutado en Edge con share sintética 960×540 y cámara HD, verificación de principal sin cámara incrustada, track apagado y flush ACK. FFmpeg se prueba mediante argumentos/mocks, no mediante codificación Linux; no se reconstruyó Docker.
- CI preparado: `.github/workflows/checks.yml`, acciones fijadas a SHA, Node 24, tests/build/audit/navegador, permisos de lectura y sin deploy/secrets. No se subió ni ejecutó en GitHub; branch protection queda por configurar.

## Aceptación final requerida

- [ ] Staging con base y claves separadas, cuenta dueña y segunda cuenta invitada.
- [ ] Dueño entra; no invitado no entra; baja de invitado revoca; logout-all revoca todas sus sesiones.
- [ ] Cuenta B no accede por ID, enlace restringido, caché, grabación, exportación ni edición de A.
- [ ] Permiso Viewer/Editor y revocación comprobados también sin cookies/con cookies antiguas.
- [ ] Documento/deck/imágenes y reapertura después de recargar; rechazo de plan/quota y error proveedor sin falso éxito.
- [ ] Una grabación real completa y una carga; tiempos, audio, pantalla, presentador y reporte aceptados.
- [ ] Facturación y cancelación verificadas; cero segundo cobro por doble click/reintento.
- [ ] Borrado físico privado y restauración de backup demostrados con datos de prueba.
- [ ] Alertas, gastos, retención, soporte, limitaciones comerciales y rollback definidos.
- [ ] Publicación explícitamente autorizada después de cerrar lo anterior.

## Referencias técnicas contrastadas

- [Tailwind: Play CDN no está destinado a producción](https://tailwindcss.com/docs/installation/play-cdn).
- [Node: ciclos de soporte](https://nodejs.org/en/about/previous-releases).
- [Nodemailer: avisos de seguridad del proyecto](https://github.com/nodemailer/nodemailer/security).
- [Anthropic: Claude Sonnet 4.6](https://platform.claude.com/docs/en/models/sonnet-4-6/overview). La existencia del modelo no certifica acceso/saldo de una cuenta.
