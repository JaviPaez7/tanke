import { provinceIds } from "../../seo/provinces.js";
import { rateLimit } from "../lib/auth.js";
import {
  NoRouteError,
  RoutingProviderError,
  RoutingUnavailableError,
} from "../lib/openroute.js";
import {
  MAX_PLACE_LENGTH,
  PlaceNotFoundError,
  RouteLimitError,
  SamePlaceError,
  searchAlongRoute,
} from "../lib/routeSearch.js";

// Caja holgada de España con Canarias, Baleares, Ceuta y Melilla. Fuera de
// ella no hay gasolineras del Ministerio que buscar.
const SPAIN = { minLat: 27.4, maxLat: 44.0, minLng: -18.4, maxLng: 4.6 };

/** {lat, lng} dentro de España, {place} con texto razonable o null. */
export function parseEndpoint(value) {
  if (!value || typeof value !== "object") return null;
  if (typeof value.place === "string") {
    const place = value.place.trim().replace(/\s+/g, " ");
    return place.length >= 2 && place.length <= MAX_PLACE_LENGTH ? { place } : null;
  }
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  if (
    value.lat == null ||
    value.lng == null ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < SPAIN.minLat ||
    lat > SPAIN.maxLat ||
    lng < SPAIN.minLng ||
    lng > SPAIN.maxLng
  ) {
    return null;
  }
  return { lat, lng };
}

export function registerRouteRoutes(app) {
  // Cada búsqueda nueva gasta cupo del plan gratuito de OpenRouteService:
  // cupo corto por IP además del tope diario.
  const limit = rateLimit({
    max: 10,
    message: "Demasiadas rutas seguidas. Espera un minuto.",
  });

  app.post("/api/route/search", limit, async (req, res) => {
    const from = parseEndpoint(req.body?.from);
    const to = parseEndpoint(req.body?.to);
    if (!from || !to) {
      return res.status(400).json({
        error: "Indica de dónde sales y adónde vas (un lugar de España).",
      });
    }

    const province = typeof req.body?.province === "string" ? req.body.province : "";
    res.setHeader("Cache-Control", "no-store");

    try {
      res.json(await searchAlongRoute({ from, to, provinceId: provinceIds[province] }));
    } catch (error) {
      if (error instanceof PlaceNotFoundError) {
        return res.status(404).json({
          error: `No encuentro «${error.place}» en España. Prueba a añadir el municipio.`,
        });
      }
      if (error instanceof SamePlaceError) {
        return res.status(422).json({ error: "El origen y el destino son el mismo sitio." });
      }
      if (error instanceof NoRouteError) {
        return res.status(422).json({
          error: "No hay ruta por carretera entre esos dos sitios.",
        });
      }
      if (error instanceof RoutingUnavailableError) {
        return res.status(503).json({ error: "La búsqueda por ruta no está disponible." });
      }
      if (error instanceof RouteLimitError) {
        return res.status(503).json({
          error: "La búsqueda por ruta ha llegado a su límite de hoy. Usa los filtros.",
        });
      }
      if (error instanceof RoutingProviderError) {
        console.error(`Route error: ${error.message}`);
        return res.status(502).json({
          error: "No hemos podido calcular la ruta ahora mismo. Inténtalo en un rato.",
        });
      }
      throw error;
    }
  });
}
