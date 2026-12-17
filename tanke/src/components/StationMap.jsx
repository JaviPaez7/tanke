import { useEffect, useMemo, useRef } from "react";
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  useMap,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { maplibreGL } from "@maplibre/maplibre-gl-leaflet";
import { setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre 6 decodifica las teselas vectoriales en un Web Worker que vive en
// un módulo aparte y que resuelve con `new URL("./maplibre-gl-worker.mjs",
// import.meta.url)`. Al empaquetar, esa URL apunta a /assets/ y el fichero no
// existe: el servidor devolvía index.html, el worker moría y el mapa se
// quedaba gris con los marcadores encima. Con `?worker&url` Vite empaqueta el
// worker (y el chunk compartido que importa) en un fichero propio y nos da su
// URL definitiva.
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import icon from "leaflet/dist/images/marker-icon.png";
import iconShadow from "leaflet/dist/images/marker-shadow.png";
import { CrownIcon, MapPinIcon } from "../icons";
import { ICON_PATHS } from "../iconPaths";
import { priceFormat } from "../lib/format";
import { brandFor } from "../data/brands";

// Todo Leaflet vive en este fichero para que Vite lo pueda separar en su propio
// chunk: antes se importaba desde App.jsx y los 43 KB (gzip) del motor de mapas
// viajaban en el bundle inicial de TODAS las rutas, incluidas /login y /guias,
// donde no hay mapa que enseñar.
L.Marker.prototype.options.icon = L.icon({
  iconUrl: icon,
  shadowUrl: iconShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
});

setWorkerUrl(maplibreWorkerUrl);

// CARTO dejo de servir sus basemaps a quien no tiene cuenta: las teselas
// seguian llegando con 200, pero estampadas con "API KEY REQUIRED" encima del
// mapa. OpenFreeMap las sirve sin clave ni registro y, al ser open source de
// arriba abajo (planetiler + estos mismos estilos), si algun dia cambia de
// politica el basemap se autohospeda en el VPS cambiando solo esta URL.
const BASEMAP_STYLES = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
};

// El plugin no cuelga la atribucion del control de Leaflet, asi que la ponemos
// a mano; sin ella incumplimos la licencia de OpenStreetMap.
const BASEMAP_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> | © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

// Teselas vectoriales dentro del Leaflet que ya habia: MapLibre pinta solo el
// fondo (pane "tilePane"), y los marcadores, popups y el circulo del radio
// siguen siendo Leaflet puro y por encima.
function BaseMap({ isDark }) {
  const map = useMap();

  useEffect(() => {
    const layer = maplibreGL({
      style: BASEMAP_STYLES[isDark ? "dark" : "light"],
      attributionControl: false,
    });
    layer.addTo(map);
    map.attributionControl?.addAttribution(BASEMAP_ATTRIBUTION);

    return () => {
      map.attributionControl?.removeAttribution(BASEMAP_ATTRIBUTION);
      map.removeLayer(layer);
    };
  }, [map, isDark]);

  return null;
}

const formatPrice = (n) => priceFormat.format(n);

const createPriceIcon = (price, avg, isCheapest, stationName) => {
  let colorClass = "bg-slate-600";
  if (price > 0 && avg > 0) {
    if (price < avg - 0.01) colorClass = "bg-green-600";
    else if (price > avg + 0.01) colorClass = "bg-red-600";
    else colorClass = "bg-orange-500";
  }

  if (isCheapest)
    colorClass = "bg-yellow-500 border-yellow-300 marker-cheapest";

  const logoUrl = brandFor(stationName)?.url ?? null;

  return L.divIcon({
    className: "custom-price-marker",
    html: `
      <div class="flex flex-col items-center relative transition-transform hover:scale-110">
        ${
          isCheapest
            ? `<span class="mb-[-5px] drop-shadow-md z-30 text-yellow-400">
                 <svg viewBox="0 0 256 256" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="${ICON_PATHS.crown}"/></svg>
               </span>`
            : ""
        }
        ${
          logoUrl
            ? `
          <div class="absolute -top-2 -left-2 w-5 h-5 rounded-full bg-white shadow-md border border-slate-200 z-20 flex items-center justify-center p-0.5 overflow-hidden">
            <img src="${logoUrl}" alt="" class="w-full h-full object-contain" />
          </div>
        `
            : ""
        }
        <div class="${colorClass} text-white text-[10px] font-black px-1.5 py-0.5 rounded-lg shadow-lg border-2 border-white flex items-center justify-center whitespace-nowrap">
          ${price > 0 ? formatPrice(price) : "--"}&nbsp;€
        </div>
        <div class="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-t-[6px] border-t-${isCheapest ? "yellow-500" : colorClass.split("-")[1] + "-600"}"></div>
      </div>
    `,
    iconSize: [45, 35],
    iconAnchor: [22, 35],
  });
};

const FIT_OPTIONS = { padding: [40, 40], maxZoom: 14 };
// Espera tras el último cambio antes de volar: al escribir en el buscador cada
// tecla cambia la lista, y sin pausa el mapa daba un salto por letra.
const FIT_DELAY_MS = 350;

// Encuadra las gasolineras que se pintan. Antes se centraba en la primera de
// la lista a zoom 10: al filtrar por un municipio el mapa seguía mostrando
// media isla y las estaciones quedaban en una esquina, o fuera.
function FitToStations({ stations, userLocation, route }) {
  const map = useMap();
  const appliedKey = useRef(null);

  useEffect(() => {
    const points = stations
      .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lng))
      .map((s) => [s.lat, s.lng]);
    // Con ruta se encuadra el trayecto entero aunque no haya gasolineras.
    if (route) points.push(...route.points);
    // Sin resultados el mapa se queda donde está: volar a ninguna parte
    // desorienta más que no moverse.
    if (points.length === 0) return;
    if (userLocation) points.push([userLocation.lat, userLocation.lng]);

    const bounds = L.latLngBounds(points);
    const key = bounds.toBBoxString();
    // Reordenar (más baratas / más cercanas) no cambia el encuadre.
    if (key === appliedKey.current) return;

    // Al abrir el mapa se encuadra sin animación: venir volando desde la
    // vista de España entera cada vez que se pulsa "Mapa" cansa.
    if (appliedKey.current === null) {
      appliedKey.current = key;
      map.fitBounds(bounds, FIT_OPTIONS);
      return;
    }

    const timer = setTimeout(() => {
      appliedKey.current = key;
      const reduceMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      if (reduceMotion) map.fitBounds(bounds, FIT_OPTIONS);
      else map.flyToBounds(bounds, { ...FIT_OPTIONS, duration: 0.8 });
    }, FIT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [stations, userLocation, route, map]);

  return null;
}

// La licencia de openrouteservice pide citarlo junto a la ruta dibujada.
const ROUTE_ATTRIBUTION =
  'Ruta: <a href="https://openrouteservice.org" target="_blank" rel="noopener">openrouteservice</a> by HeiGIT';

function RouteLayer({ route }) {
  const map = useMap();

  useEffect(() => {
    map.attributionControl?.addAttribution(ROUTE_ATTRIBUTION);
    return () => map.attributionControl?.removeAttribution(ROUTE_ATTRIBUTION);
  }, [map]);

  return (
    <>
      <Polyline
        positions={route.points}
        pathOptions={{ color: "#4f46e5", weight: 5, opacity: 0.75 }}
      />
      <CircleMarker
        center={[route.from.lat, route.from.lng]}
        radius={8}
        pathOptions={{ color: "#ffffff", weight: 3, fillColor: "#16a34a", fillOpacity: 1 }}
      >
        <Popup>
          <span className="font-bold">Salida:</span> {route.from.label}
        </Popup>
      </CircleMarker>
      <CircleMarker
        center={[route.to.lat, route.to.lng]}
        radius={8}
        pathOptions={{ color: "#ffffff", weight: 3, fillColor: "#dc2626", fillOpacity: 1 }}
      >
        <Popup>
          <span className="font-bold">Destino:</span> {route.to.label}
        </Popup>
      </CircleMarker>
    </>
  );
}

export default function StationMap({
  stations,
  markerLimit,
  isDark,
  userLocation,
  searchRadius,
  route,
  currentAverage,
  getPriceForStation,
}) {
  // Memo para que el encuadre no se recalcule en cada render del buscador
  // (mover el slider del depósito, por ejemplo, no cambia las estaciones).
  const visibleStations = useMemo(
    () => stations.slice(0, markerLimit),
    [stations, markerLimit],
  );
  const currentPrices = visibleStations
    .map((s) => getPriceForStation(s))
    .filter((p) => p > 0);
  const minPrice = currentPrices.length > 0 ? Math.min(...currentPrices) : 0;

  return (
    <div className="h-150 w-full rounded-3xl overflow-hidden shadow-xl border border-slate-200 dark:border-slate-800 z-0 relative">
      <MapContainer
        center={[40.416, -3.703]}
        zoom={6}
        scrollWheelZoom={true}
        className="h-full w-full"
      >
        {/* Cambiar de estilo recrea la capa: MapLibre no permite intercambiar
            el style de un mapa ya montado sin reiniciarlo. */}
        <BaseMap isDark={isDark} />

        <FitToStations
          stations={visibleStations}
          userLocation={userLocation}
          route={route}
        />

        {route && <RouteLayer route={route} />}

        {userLocation && (
          <>
            <Circle
              center={[userLocation.lat, userLocation.lng]}
              radius={searchRadius * 1000}
              pathOptions={{
                color: "#4f46e5",
                fillColor: "#4f46e5",
                fillOpacity: 0.1,
                weight: 2,
                dashArray: "8, 8",
              }}
            />
            <Marker position={[userLocation.lat, userLocation.lng]}>
              <Popup>
                <div className="text-center font-bold text-indigo-600">
                  <span className="inline-flex items-center gap-1">
                    <MapPinIcon className="w-4 h-4 shrink-0" />
                    Estás aquí
                  </span>
                  <br />
                  <span className="text-xs text-slate-500 font-normal">
                    Radio: {searchRadius} km
                  </span>
                </div>
              </Popup>
            </Marker>
          </>
        )}

        {visibleStations.map((station) => {
          const stationPrice = getPriceForStation(station);
          const isCheapest = stationPrice > 0 && stationPrice === minPrice;

          return (
            <Marker
              key={station.id}
              position={[station.lat, station.lng]}
              icon={createPriceIcon(
                stationPrice,
                currentAverage,
                isCheapest,
                station.name,
              )}
              zIndexOffset={isCheapest ? 1000 : 0}
            >
              <Popup>
                <div className="text-center min-w-[120px]">
                  {isCheapest && (
                    <div className="flex items-center justify-center gap-1 text-xs font-bold text-yellow-600 mb-1">
                      <CrownIcon className="w-3.5 h-3.5 shrink-0" />
                      ¡LA MÁS BARATA!
                    </div>
                  )}
                  <h3 className="font-bold text-slate-800">{station.name}</h3>
                  <p className="text-xs text-slate-500">{station.address}</p>
                  <div className="mt-2 bg-indigo-600 text-white font-black py-1 px-2 rounded-lg text-lg">
                    {formatPrice(stationPrice)} €
                  </div>
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${station.lat},${station.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block mt-2 text-indigo-600 font-bold text-xs underline"
                  >
                    Cómo llegar
                  </a>
                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>
    </div>
  );
}
