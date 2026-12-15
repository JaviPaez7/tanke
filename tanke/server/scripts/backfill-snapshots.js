// Rellena el histórico de precios (PriceSnapshot) de días pasados con el
// endpoint histórico del Ministerio. Pensado para tapar huecos como el del 3
// al 14 de diciembre de 2026, cuando el Ministerio cambió de host.
//
// Uso (en el contenedor): node server/scripts/backfill-snapshots.js 2026-12-03 2026-12-14
// Provincias: las de SNAPSHOT_PROVINCES, igual que el job diario.
import { prisma } from "../db.js";
import { fetchRawGasHist, normalizeStations } from "../lib/stations.js";
import { saveSnapshot, snapshotProvinceIds } from "../jobs.js";

function parseDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
  if (!match) throw new Error(`Fecha no válida: ${value} (usa AAAA-MM-DD)`);
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

async function main() {
  if (!prisma) throw new Error("Falta DATABASE_URL");
  const from = parseDay(process.argv[2]);
  const to = parseDay(process.argv[3] || process.argv[2]);
  if (to < from) throw new Error("La fecha final es anterior a la inicial");

  for (let day = from; day <= to; day = new Date(day.getTime() + 86_400_000)) {
    for (const provinceId of snapshotProvinceIds()) {
      const stations = normalizeStations(await fetchRawGasHist(provinceId, day));
      if (stations.length === 0) {
        console.warn(`${day.toISOString().slice(0, 10)} ${provinceId}: sin estaciones, se salta`);
        continue;
      }
      const saved = await saveSnapshot(prisma, provinceId, stations, day);
      console.log(`${day.toISOString().slice(0, 10)} ${provinceId}: ${saved} estaciones`);
    }
  }
}

main()
  .then(() => prisma?.$disconnect())
  .catch(async (error) => {
    console.error(error.message);
    await prisma?.$disconnect();
    process.exit(1);
  });
