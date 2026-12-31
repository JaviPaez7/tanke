import {
  provinceDisplay,
  provinceIds,
} from "../../seo/provinces.js";
import { FUELS, govHealth } from "../lib/stations.js";
import { ACCOUNT_LIMITS } from "../lib/limits.js";
import { isAssistantEnabled } from "../lib/assistant.js";
import { isRoutingEnabled } from "../lib/openroute.js";
import { isGoogleEnabled } from "../lib/google.js";
import { prisma } from "../db.js";

export function registerMetaRoutes(app) {
  // Sonda para el healthcheck de Docker. Responde 200 mientras el proceso
  // pueda atender: el buscador funciona sin base de datos, asi que una BD
  // caida se informa pero no marca el contenedor como enfermo (reiniciarlo no
  // arreglaria la BD y si tiraria las busquedas que si funcionan).
  app.get("/api/health", async (_req, res) => {
    let db = false;
    if (prisma) {
      try {
        await prisma.$queryRaw`SELECT 1`;
        db = true;
      } catch {
        db = false;
      }
    }
    // `gov` dice cuándo respondió bien el Ministerio por última vez. No cambia
    // `ok`: si el origen cae, reiniciar el contenedor no lo arregla.
    const gov = govHealth();
    res.set("Cache-Control", "no-store").json({
      ok: true,
      db,
      uptime: Math.round(process.uptime()),
      gov: {
        lastOkAt: gov.lastOkAt && new Date(gov.lastOkAt).toISOString(),
        failingSince: gov.failingSince && new Date(gov.failingSince).toISOString(),
        minutesSinceOk: gov.minutesSinceOk,
      },
    });
  });

  app.get("/api/meta", (_req, res) => {
    const provinces = Object.entries(provinceIds).map(([name, id]) => ({
      id,
      name,
      label: provinceDisplay[name] || name,
    }));
    res.json({
      provinces,
      fuels: FUELS,
      limits: ACCOUNT_LIMITS,
      // Sin clave de Anthropic el buscador no enseña el asistente.
      assistant: isAssistantEnabled(),
      // Sin clave de OpenRouteService no hay búsqueda por ruta.
      routes: isRoutingEnabled(),
      // Sin credenciales de Google (o sin base de datos) no hay botón.
      google: Boolean(prisma) && isGoogleEnabled(),
      reportTypes: [
        { id: "horario", label: "Horario incorrecto" },
        { id: "cerrada", label: "Estación cerrada" },
        { id: "precio", label: "Precio sospechoso" },
        { id: "otro", label: "Otro" },
      ],
    });
  });
}
