import { isEmail } from "./auth.js";
import { isUniqueViolation } from "./content.js";

/** Google dice quién es, pero no puede entrar. `code` viaja a /login. */
export class GoogleAccountError extends Error {
  constructor(code) {
    super(`Google: ${code}`);
    this.name = "GoogleAccountError";
    this.code = code;
  }
}

function displayName(profile) {
  const name = profile.name.replace(/\s+/g, " ").slice(0, 60).trim();
  if (name.length >= 2) return name;
  const local = profile.email.split("@")[0].slice(0, 60);
  return local.length >= 2 ? local : "Sin nombre";
}

async function resolve(client, profile, now) {
  return client.$transaction(async (tx) => {
    // 1. Ya entró antes con esta cuenta de Google. Manda el identificador, no
    //    el email: cualquiera de los dos puede haber cambiado desde entonces.
    const linked = await tx.user.findUnique({ where: { googleId: profile.googleId } });
    if (linked) {
      if (!linked.active) throw new GoogleAccountError("desactivada");
      return { user: linked, outcome: "login" };
    }

    // 2. Nadie tiene ese email: cuenta nueva, sin contraseña y verificada.
    const existing = await tx.user.findUnique({ where: { email: profile.email } });
    if (!existing) {
      const user = await tx.user.create({
        data: {
          email: profile.email,
          name: displayName(profile),
          googleId: profile.googleId,
          passwordHash: null,
          emailVerifiedAt: now,
        },
      });
      return { user, outcome: "created" };
    }

    if (!existing.active) throw new GoogleAccountError("desactivada");
    // Enlazada con otra cuenta de Google: una dirección reciclada no debe
    // heredar los datos de quien la tuvo antes.
    if (existing.googleId) throw new GoogleAccountError("otra-cuenta");

    // 3. El email ya estaba confirmado: es la misma persona. Se enlaza y su
    //    contraseña sigue valiendo.
    if (existing.emailVerifiedAt) {
      const user = await tx.user.update({
        where: { id: existing.id },
        data: { googleId: profile.googleId },
      });
      return { user, outcome: "linked" };
    }

    // 4. Nunca se confirmó: esa cuenta pudo crearla otra persona con un email
    //    ajeno, a la espera de que su dueño la usara. Google sí demuestra de
    //    quién es, así que se la queda y se cierra cualquier otra entrada:
    //    contraseña, sesiones, enlaces de recuperación y cambios de email a
    //    medias. Favoritas y alertas se conservan: lo normal es que sean suyas.
    const user = await tx.user.update({
      where: { id: existing.id },
      data: { googleId: profile.googleId, emailVerifiedAt: now, passwordHash: null },
    });
    await tx.session.deleteMany({ where: { userId: existing.id } });
    await tx.passwordReset.deleteMany({ where: { userId: existing.id } });
    await tx.emailVerification.deleteMany({ where: { userId: existing.id } });
    return { user, outcome: "claimed" };
  });
}

/**
 * Cuenta de Tanke para una identidad de Google: la enlazada, la del mismo
 * email o una nueva. Nunca crea una segunda cuenta con el mismo email.
 */
export async function userForGoogleProfile(client, profile, { now = new Date() } = {}) {
  if (!profile.emailVerified || !isEmail(profile.email)) {
    throw new GoogleAccountError("sin-verificar");
  }
  try {
    return await resolve(client, profile, now);
  } catch (error) {
    // Dos altas a la vez (doble clic, dos pestañas): la segunda choca con el
    // índice único y, al repetir, encuentra la cuenta que creó la primera.
    if (!isUniqueViolation(error)) throw error;
    return resolve(client, profile, now);
  }
}
