# OctoMeet: copia del video en Google Drive

Copia el MP4 de cada grabación desde R2 a la **unidad compartida de Google Drive de la empresa cliente**, con una carpeta por persona. Corre en Cloudflare (Worker + Workflow), así que la transferencia desde R2 no paga egress.

- **Cuenta que sube los videos:** la cuenta de servicio `recordings@<proyecto>.iam.gserviceaccount.com`, con nombre visible "OctoMeet Recordings". Es gratis, no tiene contraseña y no sirve para entrar a Gmail ni a Drive desde el navegador.
- **Apagado por defecto:** sin `DRIVE_EXPORT_URL` en Vercel no pasa nada, y cada empresa se prende aparte en Configuración > Empresas.

## Cómo funciona

1. El cron de la app (`api/cron/auto-join.js`) busca reuniones terminadas de empresas con la copia prendida que todavía tienen el video completo. Por cada una llama a `POST /export` de este Worker, firmado con HMAC. La firma incluye la dirección (`app->worker` o `worker->app`), así que una firma de un tramo no sirve en el otro; por eso la app y el Worker se publican juntos.
2. El Worker crea una instancia del Workflow con id = id de la reunión. Si la instancia ya existe:
   - si terminó, devuelve el archivo;
   - si falló, la reinicia;
   - si está en curso, devuelve su estado.
3. El Workflow ejecuta estos pasos, cada uno con reintentos:
   1. Busca si el archivo ya existe en la unidad, para nunca duplicarlo.
   2. Lee el tamaño en R2.
   3. Busca o crea la carpeta de la persona.
   4. Comparte esa carpeta con la persona como lector, sin mail de Google.
   5. Abre una subida reanudable.
   6. Sube por partes de 16 MiB, preguntando a Drive cuántos bytes ya tiene antes de cada parte.
   7. Comparte el archivo con colegas de la empresa: los que tienen una copia de la reunión y, si la empresa lo eligió, los invitados con mail de la empresa.
   8. Avisa a la app (`POST /api/drive-export/callback`, firmado).
4. La app guarda `stage_info.driveExport = { fileId, link, at }`. El dueño de la reunión ve "Ver en Drive"; quien entra por un link compartido no ve el link.
5. **Retención:** mientras la copia de una empresa esté pendiente, el video completo se guarda hasta 72 h más allá de `VIDEO_FULL_HOURS`. Después se recorta igual.

**Permisos dentro de la unidad:**
- Cada persona ve solo su carpeta. Le aparece en "Compartidos conmigo" y no hace falta que sea miembro de la unidad.
- Los administradores de la unidad, que elige el cliente, ven todo.

## Lo que hace Grok en Google Cloud (proyecto de OctoMeet)

1. APIs y servicios: habilitar **Google Drive API**.
2. IAM > Cuentas de servicio > Crear:
   - ID: `recordings`;
   - nombre: `OctoMeet Recordings`;
   - **sin roles**: no necesita ninguno del proyecto.
3. En esa cuenta: Claves > Agregar clave > JSON. Guardar el archivo en `C:\Users\nicoo\octomeet-recordings.json`. No pegarlo en ningún chat.
4. Si Google no deja crear la clave (política de organización `iam.disableServiceAccountKeyCreation`, que viene prendida en organizaciones nuevas):
   - un administrador de la organización desactiva esa política solo para este proyecto (IAM > Políticas de la organización > "Disable service account key creation" > Personalizar para el proyecto > Off);
   - crea la clave;
   - la vuelve a prender.
5. Pasar la dirección exacta de la cuenta (termina en `.iam.gserviceaccount.com`) al cliente.

## Lo que hace el TI del cliente

1. Crear una unidad compartida nueva, solo para esto, por ejemplo "OctoMeet Grabaciones".
2. Agregar como miembro la cuenta `recordings@...iam.gserviceaccount.com` con el rol **Administrador de contenido**.
3. En la configuración de la unidad, permitir que los administradores de contenido compartan carpetas. Sin esto, cada persona no recibe acceso a su carpeta; la app lo registra en `stage_info.driveExport.shareFailed`.
4. Si su política bloquea miembros externos, permitir esa cuenta en esta unidad.
5. Pasarnos el link o el ID de la unidad. Se carga en OctoMeet en Configuración > Empresas > la empresa > Copia del video en Google Drive.

## Activación (en orden, cada paso con OK)

1. **Cloudflare Workers Paid (US$5 por mes):** lo contrata Santiago en el panel de Cloudflare, en Workers & Pages > Plans. Con el plan gratis los pasos tienen 10 ms de CPU y no alcanza para firmar la clave.
2. **Login de wrangler:** lo hace Santiago en su terminal, desde esta carpeta: `npx wrangler login`.
3. **Secretos.** Los valores se leen de archivo y nunca se imprimen. El secreto HMAC se genera una vez y queda en un archivo local hasta cargarlo también en Vercel:
   ```
   cd cloudflare/drive-export
   node -e "require('fs').writeFileSync(require('os').homedir()+'/octomeet-export-hmac.txt', require('crypto').randomBytes(32).toString('hex'))"
   npx wrangler secret put GOOGLE_SA_KEY < "C:\Users\nicoo\octomeet-recordings.json"
   npx wrangler secret put EXPORT_HMAC_SECRET < "C:\Users\nicoo\octomeet-export-hmac.txt"
   echo https://meet.octoplusteam.com/api/drive-export/callback | npx wrangler secret put APP_CALLBACK_URL
   ```
4. **Deploy del Worker:** `npx wrangler deploy`. Anotar la URL `https://octomeet-drive-export.<cuenta>.workers.dev`.
5. **Publicar la app** con esta rama (hash con OK), y después cargar en Vercel production (sin imprimir valores):
   - `DRIVE_EXPORT_URL` = la URL del paso 4;
   - `EXPORT_HMAC_SECRET` = el contenido de `octomeet-export-hmac.txt`.
   
   Redeploy para que tomen los valores.
6. **Prender la empresa:** Configuración > Empresas > Stafi > Copia del video en Google Drive > pegar el link de la unidad > "Subir todas las grabaciones" > Guardar Drive.
7. **Verificar:**
   - en la reunión siguiente, `stage_info.driveExport` pasa de `{ requestedAt, state: 'queued' }` a `{ fileId, link }`;
   - el MP4 aparece en la carpeta de la persona;
   - la persona lo ve en "Compartidos conmigo".
8. **Borrar los archivos locales:** `octomeet-recordings.json` y `octomeet-export-hmac.txt`.

## Volver atrás

- **Una empresa:** desmarcar "Subir todas las grabaciones" en Configuración > Empresas. Lo ya subido queda en su Drive.
- **Todo:** borrar `DRIVE_EXPORT_URL` en Vercel y redeploy. Ningún código nuevo corre sin esa variable. El Worker se puede borrar con `npx wrangler delete`.
- **Revocar el acceso:** el cliente saca la cuenta de la unidad; nosotros borramos la clave en Google Cloud.

## Plan B (no implementado)

Si el TI de un cliente no acepta la cuenta de servicio (bloquea dominios externos como `gserviceaccount.com`), la alternativa es subir con la cuenta de usuario **santiago@octoplusteam.com** mediante un refresh token de OAuth.

- **Qué hay que cambiar:** solo `src/google-auth.js` (`googleToken`), que es la única función que obtiene el token de Google.
- **Lo que hay que tener en cuenta:**
  - el permiso `drive` completo es restringido para la app OAuth;
  - Santiago vería todas las grabaciones del cliente;
  - si cambia la contraseña, se corta la subida;
  - las `appProperties` que usamos para no duplicar dependen del proyecto de Google Cloud: hay que usar el mismo proyecto.

## Límites y riesgos conocidos

- **Pasos y CPU:** Workflows en Workers Paid permite 10.000 pasos por instancia y 30 s de CPU por paso. Una grabación de 4 h en 1080p (unos 6 GB) son unas 380 partes.
- **Memoria:** cada parte de 16 MiB se lee entera en memoria; el Worker tiene 128 MB.
- **Carpeta duplicada:** dos exportaciones de la misma persona que arrancan en el mismo segundo podrían crear dos carpetas con el mismo nombre (búsqueda y creación no son atómicas en Drive). Es poco probable con el cron de a 5 reuniones; si pasa, se unen a mano.
- **Sesión vencida:** una sesión de subida de Drive vence a la semana. Si vence, el Workflow falla sin reintentos inútiles y la app lo vuelve a pedir a las 6 h, lo que reinicia la instancia.
- **Sin probar contra Google ni Cloudflare reales:** las pruebas usan un Drive, un R2 y un Workflow simulados (`tests/drive-export.test.js`). La primera exportación real hay que mirarla con `npx wrangler tail`.
