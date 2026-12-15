// Copia persistente de la última respuesta buena del Ministerio, en Postgres.
// La usa `fetchStationsCached` (stations.js) cuando el origen cae y no queda
// nada reciente en memoria, por ejemplo tras un reinicio.
export function prismaStationsBackup(prisma) {
  return {
    load: (key) => prisma.stationsCache.findUnique({ where: { key } }),
    save: (key, fetchedAt, stations) =>
      prisma.stationsCache.upsert({
        where: { key },
        create: { key, fetchedAt, stations },
        update: { fetchedAt, stations },
      }),
  };
}
