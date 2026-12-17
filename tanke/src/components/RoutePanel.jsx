import { useState } from "react";
import { MapPinIcon, RouteIcon, TagIcon, XIcon } from "../icons";
import { formatKm } from "../lib/format";
import {
  ROUTE_KM_MAX,
  ROUTE_KM_MIN,
  ROUTE_KM_STEP,
  formatDuration,
  formatRouteKm,
} from "../lib/routeResults";

/**
 * Búsqueda por ruta: de dónde sales (vacío = tu ubicación) y adónde vas. Lo
 * rellena a mano la persona o el asistente; buscar lugares y calcular la ruta
 * lo hace el servidor (`/api/route/search`).
 *
 * El formulario guarda su propio texto: App lo vuelve a montar (con otra
 * `key`) cuando el asistente propone otro trayecto. El error de la búsqueda
 * (`error`) lo guarda App, porque la ruta la puede pedir también el asistente
 * y el aviso tiene que salir aquí, junto a los campos que hay que corregir.
 */
export function RoutePanel({
  query,
  result,
  error,
  loading,
  maxKm,
  onMaxKmChange,
  sort,
  onSortChange,
  onSearch,
  onClose,
}) {
  const [from, setFrom] = useState(query?.fromMe ? "" : query?.from || "");
  const [to, setTo] = useState(query?.to || "");
  const [formError, setFormError] = useState("");
  const shownError = formError || error;

  const submit = (e) => {
    e.preventDefault();
    const destination = to.trim();
    if (destination.length < 2) {
      setFormError("Escribe adónde vas.");
      return;
    }
    setFormError("");
    const origin = from.trim();
    onSearch({ fromMe: !origin, from: origin, to: destination });
  };

  const inputClass =
    "w-full h-11 px-3 bg-white dark:bg-slate-800 border border-indigo-100 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-700 dark:text-slate-200 placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-indigo-500";

  return (
    <section
      aria-label="Búsqueda por ruta"
      className="mt-4 p-4 bg-indigo-50/50 dark:bg-indigo-900/20 border border-indigo-100 dark:border-indigo-800/50 rounded-2xl"
    >
      <div className="flex items-start justify-between gap-3 mb-3">
        <h2 className="flex items-center gap-2 text-sm font-black text-indigo-900 dark:text-indigo-100">
          <RouteIcon className="w-4 h-4 shrink-0" />
          Gasolineras en tu ruta
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar la búsqueda por ruta"
          title="Cerrar la búsqueda por ruta"
          className="shrink-0 w-7 h-7 bg-white dark:bg-slate-800 rounded-full flex items-center justify-center shadow hover:bg-red-50 dark:hover:bg-red-900/50 transition-colors"
        >
          <XIcon className="w-3.5 h-3.5 shrink-0" />
        </button>
      </div>

      <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-2 items-end">
        <label className="block">
          <span className="block text-[10px] font-black uppercase text-indigo-400 dark:text-indigo-300 mb-1">
            Desde
          </span>
          <input
            type="text"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            maxLength={100}
            placeholder="Mi ubicación"
            className={inputClass}
          />
        </label>
        <label className="block">
          <span className="block text-[10px] font-black uppercase text-indigo-400 dark:text-indigo-300 mb-1">
            Hasta
          </span>
          <input
            type="text"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            maxLength={100}
            placeholder="Santa Catalina, Las Palmas de Gran Canaria"
            className={inputClass}
          />
        </label>
        <button
          type="submit"
          disabled={loading}
          className="h-11 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-bold transition-colors cursor-pointer disabled:cursor-default whitespace-nowrap"
        >
          {loading ? "Calculando…" : "Buscar en la ruta"}
        </button>
      </form>

      {shownError && !loading && (
        <p
          role="alert"
          className="mt-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-sm text-red-800 dark:text-red-200"
        >
          {shownError}
        </p>
      )}

      {result && (
        <>
          <p className="mt-3 text-sm text-indigo-900 dark:text-indigo-100" role="status">
            De <strong>{result.from.label}</strong> a <strong>{result.to.label}</strong>:{" "}
            <span className="tabular-nums whitespace-nowrap">
              {formatKm(result.distanceKm)} km · {formatDuration(result.durationMin)}
            </span>
          </p>

          <div className="mt-4 flex flex-col md:flex-row gap-6">
            <div className="flex-1">
              <span className="text-[10px] font-black uppercase text-indigo-400 dark:text-indigo-300 block mb-2">
                Ordenar por
              </span>
              <div className="flex bg-white dark:bg-slate-800 p-1 rounded-xl shadow-sm border border-indigo-50 dark:border-slate-700 w-full max-w-sm">
                {[
                  { id: "price", label: "Más baratas", Icon: TagIcon, active: "bg-indigo-600" },
                  { id: "distance", label: "Menos desvío", Icon: MapPinIcon, active: "bg-red-500" },
                ].map(({ id, label, Icon, active }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={sort === id}
                    onClick={() => onSortChange(id)}
                    className={`flex-1 px-4 py-2 text-xs md:text-sm font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
                      sort === id
                        ? `${active} text-white shadow-md`
                        : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 md:max-w-xs">
              <div className="flex justify-between items-center mb-2">
                <label
                  htmlFor="route-max-km"
                  className="text-[10px] font-black uppercase text-indigo-400 dark:text-indigo-300"
                >
                  Distancia máxima a la ruta
                </label>
                <span className="text-xs font-bold text-white bg-indigo-500 px-2 py-0.5 rounded-md shadow-sm tabular-nums">
                  {formatRouteKm(maxKm)} km
                </span>
              </div>
              <input
                id="route-max-km"
                type="range"
                min={ROUTE_KM_MIN}
                max={ROUTE_KM_MAX}
                step={ROUTE_KM_STEP}
                value={maxKm}
                onChange={(e) => onMaxKmChange(Number(e.target.value))}
                className="w-full h-2 bg-white dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-indigo-600 border border-indigo-100 dark:border-slate-600"
              />
            </div>
          </div>
        </>
      )}

      <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
        La distancia a la ruta es en línea recta. Ruta calculada con{" "}
        <a
          href="https://openrouteservice.org"
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          openrouteservice
        </a>{" "}
        (HeiGIT) y datos de{" "}
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          OpenStreetMap
        </a>
        .
      </p>
    </section>
  );
}
