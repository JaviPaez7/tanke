import { fetchStationsCached, utcDateOnly, warmLocateIndex } from "./lib/stations.js";
import { purgeExpiredSessions } from "./lib/auth.js";
import { runAlerts } from "./lib/alerts.js";
import { checkGovAlert } from "./lib/opsAlert.js";

export function snapshotProvinceIds() {
  const raw = process.env.SNAPSHOT_PROVINCES || "35,38";
  return raw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

/**
 * Guarda (o corrige) el precio de cada estación para un día. Lo usan el job
 * diario y el script que rellena huecos del histórico.
 */
export async function saveSnapshot(prisma, provinceId, list, capturedDate) {
  let saved = 0;
  for (const station of list) {
    const prices = {
      price95: station.price95 || null,
      price98: station.price98 || null,
      priceDiesel: station.priceDiesel || null,
      priceDieselPlus: station.priceDieselPlus || null,
      priceGLP: station.priceGLP || null,
      priceCNG: station.priceCNG || null,
    };
    await prisma.priceSnapshot.upsert({
      where: {
        stationId_capturedDate: {
          stationId: station.id,
          capturedDate,
        },
      },
      create: {
        stationId: station.id,
        stationName: station.name,
        provinceId,
        province: station.province,
        municipality: station.municipality,
        ...prices,
        capturedDate,
      },
      update: {
        stationName: station.name,
        municipality: station.municipality,
        ...prices,
      },
    });
    saved += 1;
  }
  return saved;
}

export async function runSnapshot(prisma, { force = false } = {}) {
  const provinceIds = snapshotProvinceIds();
  const capturedDate = utcDateOnly();

  if (!force) {
    const today = await prisma.ingestionRun.findFirst({
      where: {
        ok: true,
        startedAt: { gte: capturedDate },
      },
    });
    if (today) return today;
  }

  const run = await prisma.ingestionRun.create({
    data: { provinceIds: provinceIds.join(","), ok: false },
  });

  try {
    let stations = 0;
    for (const provinceId of provinceIds) {
      const result = await fetchStationsCached(provinceId);
      if (result.stale) {
        throw new Error(`Provincia ${provinceId}: solo hay datos de respaldo`);
      }
      stations += await saveSnapshot(prisma, provinceId, result.stations, capturedDate);
    }

    return prisma.ingestionRun.update({
      where: { id: run.id },
      data: {
        ok: true,
        stations,
        finishedAt: new Date(),
      },
    });
  } catch (error) {
    console.error("Snapshot error:", error.message);
    return prisma.ingestionRun.update({
      where: { id: run.id },
      data: {
        ok: false,
        error: error.message.slice(0, 300),
        finishedAt: new Date(),
      },
    });
  }
}

// Sesiones caducadas y enlaces de recuperacion ya gastados no le sirven a
// nadie: sin esto las dos tablas solo crecen.
async function purge(prisma) {
  const sessions = await purgeExpiredSessions();
  const caducados = {
    OR: [
      { expiresAt: { lt: new Date() } },
      { usedAt: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
    ],
  };
  const { count: resets } = await prisma.passwordReset.deleteMany({ where: caducados });
  const { count: verifications } = await prisma.emailVerification.deleteMany({
    where: caducados,
  });
  if (sessions || resets || verifications) {
    console.log(
      `Tanke: purgadas ${sessions} sesiones y ${resets + verifications} enlaces caducados`,
    );
  }
}

export function startBackgroundJobs(prisma) {
  const tick = () => {
    runSnapshot(prisma).catch((error) => {
      console.error("Snapshot job:", error.message);
    });
    warmLocateIndex().catch((error) => {
      console.error("Locate index:", error.message);
    });
    purge(prisma).catch((error) => {
      console.error("Purga:", error.message);
    });
    // Una consulta por hora aunque no entre nadie: así el estado del Ministerio
    // (y el aviso por correo) no depende de que haya visitas. El fallo ya
    // queda anotado en govHealth, aquí no hace falta tratarlo.
    fetchStationsCached(snapshotProvinceIds()[0] || "35")
      .catch(() => {})
      .then(() => checkGovAlert())
      .then((sent) => {
        if (sent) console.log(`Tanke: aviso de Ministerio (${sent}) enviado`);
      })
      .catch((error) => {
        console.error("Aviso Ministerio:", error.message);
      });
    runAlerts(prisma)
      .then(({ checked, notified, users }) => {
        if (notified) {
          console.log(`Tanke: ${notified} alertas avisadas a ${users} usuarios (de ${checked})`);
        }
      })
      .catch((error) => {
        console.error("Alertas:", error.message);
      });
  };

  setTimeout(tick, 12_000);
  setInterval(tick, 60 * 60 * 1000);
}
