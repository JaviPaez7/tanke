# Tanke

Buscador de gasolineras baratas en España (datos abiertos del Ministerio para la Transición Ecológica). Prod: [tanke.javistudio.dev](https://tanke.javistudio.dev).

El código de la app vive en **`tanke/`**. En la raíz: compose, CI y README.

## Stack

- React 19 · Vite 7 · Tailwind 4 · Leaflet · PWA · React Router
- Prod: Express (`tanke/server.js`) — estático `dist/` + API (`/api/*`) en :3002
- PostgreSQL · Prisma · sesiones por cookie httpOnly · Nodemailer (Resend SMTP)
- Docker · Traefik · GHCR `ghcr.io/javipaez7/tanke` · `/opt/tanke`

## Comandos

```bash
cd tanke
cp .env.example .env   # si no existe
npm install
npm run db:up          # Postgres local en :5433
npx prisma migrate deploy
npx prisma generate
npm run dev            # Express :3003 + Vite; /api proxied al Express
npm run build
npm run lint
npm test               # vitest
```

## Estructura compartida

`shared/` guarda lo que leen servidor y cliente (los combustibles y
cuándo avisar de precios atrasados). No va en
`src/`: la imagen de producción no copia `src/`, así que el servidor no podría
leerlo. `seo/provinces.js` hace lo mismo con las 52 provincias.

Si algo se escribe dos veces (combustibles, provincias, el normalizador del
JSON del Ministerio), acaba divergiendo. Ya pasó con el GNC.

Las landings SEO (`/gasolineras/:provincia`, `/precios/:combustible`,
`/guia/ahorrar-gasolina` y el 404) se pintan en `seo/html.js` con clases de
Tailwind y cargan el CSS construido de la app: `server.js` lee su nombre del
`dist/index.html` al arrancar y suma a la CSP el hash de su script de tema.
Sin `npm run build` salen sin estilos. `src/index.css` declara
`@source "../seo"` para que Tailwind genere esas clases.

`shared/pageChrome.js` comparte cabecera, hero, pie y selector de tema entre
React y las landings. Sus estilos viven en `src/pageStyles.css`. Vite inserta
el pie y el script de tema en los marcadores de `index.html`; el servidor usa
las mismas piezas, sin depender de `src/` en producción.

## Proxy (crítico)

El browser **solo** llama `/api/gas?id=<provincia|all>` (`src/services/gasStations.js`).

- Dev: Vite proxyea `/api` → Express (`127.0.0.1:3003`)
- Prod: Express fetch con User-Agent de navegador (evita CORS + 403 del Ministerio)
- Origen: `https://energia.serviciosmin.gob.es/ServiciosRestCarburantes/PreciosCarburantes` (`GOV_API_BASE` lo cambia sin tocar código). El host antiguo, `sedeaplicaciones.minetur.gob.es`, da 503 permanente desde el 2 de diciembre de 2026.

No llames la API del Ministerio desde el cliente.

`/api/gas` devuelve `{ stations, fetchedAt, stale }` **ya normalizado** (no el
JSON crudo). Caché de 10 min compartida con las landings SEO; si el Ministerio
falla se sirve la última copia buena en memoria hasta 6 h con `stale: true`, y
después la guardada en Postgres (`StationsCache`, se escribe como mucho una vez
por hora y provincia), también con `stale: true` y su `fetchedAt`. La web y las
landings enseñan la fecha de esa copia solo si pasa de 12 h
(`shared/staleNotice.js`): los precios no cambian todos los días. Tras un fallo no se vuelve a preguntar
al Ministerio durante 1 min si hay copia que servir.

Vigilancia del origen: `govHealth()` (en `/api/health` como `gov`) guarda la
última respuesta buena y desde cuándo falla; un 200 sin estaciones cuenta como
fallo. El job horario consulta una provincia aunque no haya visitas y
`server/lib/opsAlert.js` manda un correo a `OPS_ALERT_EMAIL` si el fallo dura
más de `OPS_ALERT_AFTER_MINUTES` (180), y otro cuando vuelve.

Huecos del histórico: `node server/scripts/backfill-snapshots.js AAAA-MM-DD
[AAAA-MM-DD]` los rellena con el endpoint histórico del Ministerio
(`EstacionesTerrestresHist/FiltroProvincia/dd-mm-aaaa/<id>`) para las
provincias de `SNAPSHOT_PROVINCES`.

## Asistente de búsqueda

`POST /api/assistant/search` (`server/lib/assistant.js`) traduce una frase
("diésel barato en Arona") a los filtros del buscador con Claude Haiku y
salida estructurada. Claude no ve precios: solo rellena provincia, municipio,
combustible, texto, "cerca de mí" y, si hay rutas, origen y destino de un
trayecto; el servidor descarta lo que no sea un valor válido. El municipio se cuadra con el nombre del Ministerio
("Palmas de Gran Canaria (Las)").

- Solo existe con `ANTHROPIC_API_KEY`; `/api/meta` devuelve `assistant` y sin
  clave la UI no lo pinta
- Es de pago y el buscador es público: 10 peticiones/min por IP, caché de 1 h
  por frase y `ASSISTANT_DAILY_LIMIT` (1000 por defecto) al día
- Los ids de combustible duplican `PRICE_FIELD_BY_SORT`; un test los compara
- Sin rutas (sin `ORS_API_KEY`) el prompt le dice que aún no busca por trayecto

## Búsqueda por ruta

`POST /api/route/search` (`server/lib/routeSearch.js`): de un origen (tu
posición o un lugar) a un destino, las gasolineras a menos de 5 km del
trazado, cada una con `routeKm` (distancia en línea recta a la ruta) y
`alongKm` (a qué altura del viaje queda). El navegador filtra después por la
distancia que elige la persona (0,5-5 km) y ordena por precio o por desvío.

- Proveedor: OpenRouteService de HeiGIT (`server/lib/openroute.js`, lo único
  que sabe de él). Plan gratuito con clave: 2000 rutas y 3000 búsquedas de
  lugar al día. Elegido el 16/12/2026 frente a CartoCiudad (ignora los
  sentidos de circulación), el demo de OSRM (no vale para producción) y un
  OSRM propio (no cabe en la RAM del VPS)
- Solo existe con `ORS_API_KEY`; `/api/meta` devuelve `routes` y sin clave la
  UI no enseña el botón "Ruta". `ORS_API_BASE` cambia la base sin tocar código
- Los lugares se buscan solo en España; el origen, cerca del centro de la
  provincia elegida y el destino, cerca del origen (hay una Santa Catalina en
  Las Palmas y otra en Palma)
- El buscador suele acertar con un punto concreto ("Sitycleta Santa
  Catalina"), así que se enseña lo que se pidió más el municipio donde lo
  encontró (`shownPlace`). Ese municipio delata los fallos: "Santa Catalina" a
  secas lleva a La Guancha (Tenerife) aunque salgas de Las Palmas; el
  asistente evita el caso añadiendo el municipio
- Qué provincias cruza la ruta lo dice el índice de `nearestStation` (todas
  las estaciones de España en memoria); los precios salen de
  `fetchStationsCached` de esas provincias
- 10 búsquedas/min por IP, caché de lugares (7 días) y rutas (24 h) y
  `ROUTE_DAILY_LIMIT` (1000 por defecto) búsquedas nuevas al día
- Hay que citar a openrouteservice junto a la ruta (atribución del mapa y del
  panel)

## Cuentas

- Registro/login: `/registro`, `/login`. El registro abre sesión y manda un enlace de verificación (`/verificar?token=…`, 24 h, un solo uso); `server/lib/verification.js`
- Verificación suave: sin confirmar se puede usar todo menos recibir correos de alerta (`runAlerts` filtra `emailVerifiedAt`). `/cuenta` enseña el aviso con "reenviar"
- Recuperar contraseña: `/recuperar` → email → `/restablecer?token=…` (caduca a los 30 min, un solo uso)
- Entrar con Google: ver la sección siguiente
- Front-office extra: `/guias`, `/cuenta` (pestañas: favoritas, alertas, avisos, histórico, ajustes)
- Ajustes: cambiar nombre/email/contraseña, exportar datos (JSON) y borrar la cuenta. El email nuevo queda pendiente (`pendingEmail` en `/api/auth/me`) hasta abrir el enlace enviado a esa dirección; la antigua recibe aviso
- Alertas: el job horario (`server/lib/alerts.js`) las evalúa y manda un correo;
  como mucho uno al día por alerta, salvo bajada de 3 céntimos sobre el último aviso
- Back-office: `/admin` (rol `admin`): usuarios, guías, categorías/etiquetas, avisos e ingesta. Las reglas de validación de guías y taxonomía viven en `server/lib/content.js`; crear y editar validan lo mismo
- Seed inicial: `ADMIN_EMAIL` / `ADMIN_PASSWORD` solo crean el primer administrador; no tienen valores predeterminados y no promocionan cuentas existentes. En el VPS se borran del `.env` tras el primer arranque (la app avisa en el log si siguen ahí)

## Entrar con Google

OAuth con código de autorización, `state`, `nonce` y PKCE, sin librerías ni
tokens guardados. `server/lib/google.js` habla con Google,
`server/lib/googleAccount.js` decide la cuenta y `server/routes/google.js` son
las dos rutas (`/api/auth/google` y `/api/auth/google/callback`).

- Solo existe con `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`; `/api/meta`
  devuelve `google` y sin ellas la UI no pinta el botón
- URI de redirección en Google Cloud: `<APP_URL>/api/auth/google/callback`,
  idéntico letra por letra
- Solo entran emails con `email_verified`. La cuenta se busca por `googleId`
  (el `sub`) y, si no está, por email; nunca se crea otra con el mismo email
- **Cuenta existente con el email confirmado:** se enlaza y conserva su
  contraseña. **Sin confirmar:** pudo crearla otra persona con un email ajeno;
  se enlaza, pero se anulan la contraseña, las sesiones y los enlaces
  pendientes, y `/cuenta` lo explica. Es lo que hace PocketBase en Neto
- `User.passwordHash` puede ser `null`. Quien no tiene contraseña confirma los
  pasos delicados (crear contraseña, cambiar email, baja) habiendo entrado hace
  menos de 10 minutos (`confirmsIdentity`); si no, el servidor contesta 403 con
  `code: "reauth"` y la UI ofrece volver a Google
- Los fallos vuelven a `/login?google=<código>`; los textos están en
  `src/lib/googleErrors.js`
- Los tests simulan Google entero en `server/routes/__tests__/google.test.js`

## Correo

Resend por SMTP, el mismo transporte que Citaly y DanceFloor en el VPS
(`smtp.resend.com:587`, dominio `mail.javistudio.dev`). Se configura con
`SMTP_URL`, `EMAIL_FROM` y `APP_URL` (base de los enlaces del email).

Sin `SMTP_URL` la app arranca igual y escribe los emails en el log: el flujo de
recuperación se puede probar en local sin montar nada.

## No negociables

1. Editar la app en `tanke/`; no reinventar Vercel/serverless (ya retirado).
2. Mantener el proxy server-side y el User-Agent.
3. Puerto 3002 + labels Traefik `tanke.javistudio.dev` / red `public-edge`. Sin `ports` en el compose: nada entra sin pasar por Traefik.
4. `App.jsx` es la fuente de verdad del buscador.
5. UI en español; prefs de búsqueda en `localStorage` (`tanke_*`).
6. El mapa (`components/StationMap.jsx`) se carga con `React.lazy`. No importes
   Leaflet desde `App.jsx` o vuelve al bundle inicial de todas las rutas.
