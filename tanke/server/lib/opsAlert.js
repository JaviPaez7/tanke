import { govHealth } from "./stations.js";
import { appUrl, escapeHtml, sendEmail } from "./mailer.js";

// Aviso por correo a quien mantiene Tanke cuando el Ministerio lleva horas sin
// responder, y otro cuando vuelve. Sin OPS_ALERT_EMAIL no se envía nada.
//
// El estado vive en memoria: un reinicio en plena caída puede repetir el aviso
// una vez, que es mejor que no avisar.
const DEFAULT_ALERT_AFTER_MINUTES = 180;

let alerted = false;
let warnedNoRecipient = false;

function alertAfterMs() {
  const minutes = Number(process.env.OPS_ALERT_AFTER_MINUTES);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_ALERT_AFTER_MINUTES) * 60 * 1000;
}

function when(ms) {
  if (!ms) return "nunca desde el último arranque";
  return new Intl.DateTimeFormat("es-ES", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Atlantic/Canary",
  }).format(new Date(ms));
}

function message(lines) {
  const text = lines.join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;line-height:1.5">${lines
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("")}</div>`;
  return { text, html };
}

/** Solo para pruebas. */
export function resetOpsAlert() {
  alerted = false;
  warnedNoRecipient = false;
}

/**
 * Comprueba el estado del Ministerio y avisa si toca. Devuelve qué hizo, para
 * el log y las pruebas: "caida", "recuperado" o null.
 */
export async function checkGovAlert({
  now = Date.now(),
  health = govHealth(now),
  send = sendEmail,
  to = process.env.OPS_ALERT_EMAIL,
} = {}) {
  if (!to) {
    if (!warnedNoRecipient) {
      warnedNoRecipient = true;
      console.warn("Tanke: OPS_ALERT_EMAIL ausente — no se avisará por correo si cae el Ministerio.");
    }
    return null;
  }

  const down = health.failingSince !== null && now - health.failingSince >= alertAfterMs();

  if (down && !alerted) {
    const { text, html } = message([
      `Tanke no recibe datos del Ministerio desde el ${when(health.failingSince)} (hora de Canarias).`,
      `Último error: ${health.lastError || "desconocido"}.`,
      `Última respuesta buena: ${when(health.lastOkAt)}.`,
      "Mientras tanto la web enseña la última copia guardada, avisando de su fecha.",
      "Lo primero que hay que mirar es si el Ministerio ha vuelto a cambiar la dirección de su API (variable GOV_API_BASE).",
      appUrl(),
    ]);
    await send({ to, subject: "Tanke: el Ministerio no responde", text, html });
    alerted = true;
    return "caida";
  }

  if (!down && alerted && health.failingSince === null) {
    const { text, html } = message([
      `Tanke vuelve a recibir datos del Ministerio (${when(health.lastOkAt)}, hora de Canarias).`,
      appUrl(),
    ]);
    await send({ to, subject: "Tanke: el Ministerio vuelve a responder", text, html });
    alerted = false;
    return "recuperado";
  }

  return null;
}
