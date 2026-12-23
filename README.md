# Tanke

Encuentra las gasolineras más baratas de España según combustible, depósito y ubicación. Datos oficiales del Ministerio para la Transición Ecológica y el Reto Demográfico.

**En vivo:** [tanke.javistudio.dev](https://tanke.javistudio.dev)

| Búsqueda con IA: «diésel barato en Telde» rellena los filtros | Mapa con los precios |
|---|---|
| ![Tanke tras pedir «diésel barato en Telde»: Claude responde y deja puestos Diésel, Las Palmas y Telde](docs/screenshots/buscador.webp) | ![Mapa de gasolineras de Las Palmas con sus precios](docs/screenshots/mapa.webp) |

## Características

- Búsqueda en lenguaje natural con IA: «diésel barato en Arona» o «gasolina 98 cerca de mí a 10 km» rellenan los filtros de provincia, municipio, combustible, texto y GPS ([detalle](#búsqueda-con-ia))
- Filtro por provincia / municipio (por defecto Canarias · Las Palmas)
- Ordenar por Gasolina 95/98, Diésel / Diésel+, GLP
- Estimación de coste y ahorro según litros del depósito
- GPS + radio (km); ordenar por precio o distancia
- Gasolineras en tu ruta: de tu posición o de un lugar a un destino, con la distancia máxima al trayecto (0,5-5 km) y orden por precio o por desvío; también desde el asistente («gasolinera en mi ruta de San Telmo a Santa Catalina») ([detalle](#búsqueda-por-ruta))
- Al activar el GPS la provincia se ajusta sola a donde estás, no a la guardada
- Vista lista y mapa (Leaflet)
- Modo oscuro; preferencias de búsqueda en `localStorage`
- PWA instalable
- Cuentas: favoritas, alertas de precio, avisos e histórico de Canarias
- Alertas de precio que avisan por email cuando una gasolinera baja de tu tope (solo a direcciones verificadas)
- Verificación de email al registrarse (enlace de un solo uso, caduca en 24 h) y cambio de email confirmado desde la dirección nueva, con aviso a la antigua
- Entrada con Google además de email y contraseña, con OAuth y PKCE (opcional: sin `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` no aparece)
- Recuperación de contraseña por email (enlace de un solo uso, caduca en 30 min)
- Ajustes de cuenta: cambiar nombre, email y contraseña, descargar tus datos y darte de baja
- Guías editables con categorías y etiquetas, filtro por categoría en `/guias`, y panel `/admin` (usuarios, guías, categorías/etiquetas, avisos, ingesta)

## Stack

| Capa | Tecnología |
|------|------------|
| Frontend | React 19 · Vite 7 · Tailwind CSS 4 · Leaflet · React Router |
| API | Express (`server.js` + `server/`) |
| Auth | Cookies httpOnly · bcryptjs · Prisma Session |
| Email | Nodemailer sobre Resend SMTP (`mail.javistudio.dev`) |
| BD | PostgreSQL 16 · Prisma |
| Datos | API pública de carburantes (Ministerio) |
| IA | Claude Haiku 5.5 (SDK de Anthropic) con salida estructurada |
| Rutas | OpenRouteService (HeiGIT): lugares y ruta en coche |
| Infra | Docker · Traefik · GHCR · VPS Hetzner |

La app vive en [`tanke/`](./tanke/). El proxy evita CORS y el 403 del origen gubernamental.

## Búsqueda con IA

El cuadro «Pide lo que buscas» convierte una frase en los filtros que ya tiene la app. No sustituye al buscador: lo rellena, y el usuario ve y puede corregir lo que ha entendido.

- **Servidor y salida estructurada.** `POST /api/assistant/search` llama a Claude Haiku 5.5 (configurable con `ANTHROPIC_MODEL`) con un esquema JSON de filtros. La clave nunca llega al navegador y el modelo no ve precios ni gasolineras: solo traduce la frase.
- **Validación.** Todo lo que devuelve el modelo se comprueba antes de usarlo: provincia y combustible tienen que ser valores conocidos, y el municipio se cuadra con el nombre exacto que usa el Ministerio. Lo que no encaja se descarta, y un municipio que no reconoce se busca como texto.
- **Coste acotado.** 10 peticiones por minuto por IP, caché de 1 hora por frase y un tope diario (`ASSISTANT_DAILY_LIMIT`, 1.000 por defecto). Al llegar al tope, el asistente se apaga hasta el día siguiente y quedan los filtros normales.
- **Opcional.** Sin `ANTHROPIC_API_KEY` el cuadro no aparece y la app funciona igual.
- **Pruebas.** `server/lib/__tests__/assistant.test.js` cubre la validación de la respuesta, la caché, el caso sin clave y la ruta HTTP, con el cliente de Claude simulado.

Código: [`server/lib/assistant.js`](tanke/server/lib/assistant.js), [`server/routes/assistant.js`](tanke/server/routes/assistant.js) y [`src/components/AssistantSearch.jsx`](tanke/src/components/AssistantSearch.jsx).

## Búsqueda por ruta

El botón «Ruta» (o una frase de trayecto en el asistente) enseña las gasolineras que quedan de camino, en la lista y en el mapa con el trazado dibujado.

- **Servidor.** `POST /api/route/search` busca el origen y el destino (solo en España), pide la ruta en coche a OpenRouteService y mide la distancia de cada gasolinera al trazado. Devuelve las que quedan a menos de 5 km con su distancia a la ruta y a qué altura del viaje están; el navegador filtra por la distancia elegida y ordena por precio o por desvío.
- **Lugares repetidos.** Hay una Santa Catalina en Las Palmas y otra en Palma: el origen se busca cerca de la provincia elegida y el destino cerca del origen. El asistente añade el municipio a los barrios.
- **Proveedor.** OpenRouteService de HeiGIT, plan gratuito con clave (2.000 rutas y 3.000 búsquedas de lugar al día, uso comercial permitido). Se descartaron CartoCiudad (ignora los sentidos de circulación), el servidor de demostración de OSRM (no admite producción) y un OSRM propio (no cabe en la memoria del VPS).
- **Coste acotado.** 10 búsquedas por minuto por IP, caché de lugares (7 días) y de rutas (24 h) y un tope diario (`ROUTE_DAILY_LIMIT`, 1.000 por defecto).
- **Opcional.** Sin `ORS_API_KEY` el botón no aparece y el asistente responde que aún no busca por ruta.

Código: [`server/lib/routeSearch.js`](tanke/server/lib/routeSearch.js), [`server/lib/openroute.js`](tanke/server/lib/openroute.js), [`server/lib/routeGeometry.js`](tanke/server/lib/routeGeometry.js) y [`src/components/RoutePanel.jsx`](tanke/src/components/RoutePanel.jsx).

## Arranque local

```bash
cd tanke
cp .env.example .env
npm install
npm run db:up
npx prisma migrate deploy
npx prisma generate
npm run dev                   # Express :3003 + Vite; /api → Express
```

Para crear el primer administrador, define `ADMIN_EMAIL` y `ADMIN_PASSWORD` en
`.env` antes del primer arranque. No existen credenciales predeterminadas ni se
promocionan automáticamente cuentas ya registradas.

```bash
npm run build
npm run lint
npm test
```

## Seguridad

- Sesiones con token aleatorio (solo se guarda su hash), cookie `httpOnly` + `SameSite=Lax` + `Secure`; bcrypt para las contraseñas
- Contraseñas: 8–128 caracteres, no pueden contener el email y se comprueban contra [Have I Been Pwned](https://haveibeenpwned.com/API/v3#PwnedPasswords) por rango k-anónimo (si el servicio no responde se aceptan y queda aviso en el log)
- El login compara siempre contra un hash, exista o no la cuenta, para no delatar emails por tiempo de respuesta
- Verificación de email en modelo suave: la cuenta se usa desde el registro, pero las alertas solo se envían a direcciones confirmadas; un cambio de email no se aplica hasta confirmarlo desde la nueva y avisa a la antigua. Cambiar o restablecer la contraseña anula cualquier cambio pendiente
- Escrituras bajo `/api` protegidas frente a CSRF por `Sec-Fetch-Site`/`Origin` además de la cookie `Lax`
- Rate limiting con `express-rate-limit`: por IP en auth y buscador, por usuario en las escrituras de la cuenta; topes por cuenta (20 alertas activas, 100 favoritas, 20 avisos al día) publicados en `/api/meta`
- `/api/gas` solo acepta los 52 códigos de provincia o `all`; la caché del Ministerio está acotada
- Content Security Policy propia (`server/lib/csp.js`): scripts solo de la app (el del tema va por hash calculado al arrancar), conexiones solo a la API y a OpenFreeMap, sin `object-src` ni `unsafe-eval`. Arranca en modo informe (`Content-Security-Policy-Report-Only`, los avisos salen en el log vía `/api/csp-report`); `CSP_ENFORCE=true` en el `.env` pasa a bloquear sin desplegar. Traefik sigue poniendo HSTS, `nosniff`, `Referrer-Policy` y `frame-ancestors`
- El contenedor corre con el usuario `node` (no root), sin puerto publicado en el host y con `no-new-privileges`; las imágenes base van fijadas a un parche concreto y Dependabot propone las subidas (npm, Docker, Actions)
- Riesgos aceptados: el registro responde 409 si el email ya existe (enumeración de cuentas); el limitador vive en memoria y se reinicia con el contenedor

## Despliegue

- **Docker / VPS:** `tanke/Dockerfile` (Express en `:3002`) + `docker-compose.yml` (app + Postgres) → `tanke.javistudio.dev`
- **CI:** GitHub Actions ejecuta lint y tests; si pasan, construye la imagen GHCR y despliega en el VPS. En los pull requests hace lo mismo pero sin publicar la imagen ni desplegar
- El VPS guarda su copia del compose en `/opt/tanke`, con `POSTGRES_PASSWORD` y `SMTP_URL` en el `.env` de al lado. `ADMIN_EMAIL` y `ADMIN_PASSWORD` solo hacen falta para crear el primer administrador: **bórralas del `.env` después del primer arranque** (la app avisa en el log mientras sigan ahí; la contraseña en claro acabaría en cada backup de configuración). El proyecto Compose se llama `tanke` y los datos viven en el volumen `tanke_pg`, cuyo nombre explícito no depende de la carpeta del despliegue
- Las migraciones se aplican solas al arrancar el contenedor (`docker-entrypoint.sh`)
- Healthcheck en `/api/health`; responde 200 mientras el proceso pueda atender

## Autor

[Javier Páez](https://www.linkedin.com/in/javipaez/) · [portfolio](https://portfolio.javistudio.dev) · [javistudio.dev](https://javistudio.dev)
