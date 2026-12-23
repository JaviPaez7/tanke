import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { useGoogleEnabled } from "../hooks/useGoogleEnabled";
import { GoogleButton } from "./GoogleSignIn";
import {
  AlertBox,
  Field,
  GhostButton,
  PasswordInput,
  PrimaryButton,
  TextInput,
} from "./ui";

const CONFIRM_WORD = "BORRAR";

function Panel({ title, description, children, tone = "normal" }) {
  const border =
    tone === "danger"
      ? "border-red-200 dark:border-red-900/60"
      : "border-slate-200 dark:border-slate-800";
  return (
    <section
      className={`rounded-3xl border ${border} bg-white dark:bg-slate-900 p-5`}
    >
      <h2
        className={`font-black ${
          tone === "danger" ? "text-red-700 dark:text-red-300" : ""
        }`}
      >
        {title}
      </h2>
      {description && (
        <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {description}
        </p>
      )}
      <div className="mt-4">{children}</div>
    </section>
  );
}

// Un aviso verde efimero por panel: si el resultado se pintara arriba del todo,
// quien acaba de guardar la contraseña no veria la confirmacion sin subir.
function Done({ children }) {
  if (!children) return null;
  return (
    <p className="mt-3 text-sm font-bold text-green-700 dark:text-green-300">
      {children}
    </p>
  );
}

// Sin contraseña que pedir, los pasos delicados exigen haber entrado hace poco:
// el servidor contesta `reauth` y aquí se ofrece volver a pasar por Google.
function FormError({ state, google }) {
  if (!state.error) return null;
  return (
    <div className="grid gap-3">
      <AlertBox>{state.error}</AlertBox>
      {state.reauth && google && (
        <GoogleButton next="/cuenta?tab=ajustes">Volver a entrar con Google</GoogleButton>
      )}
    </div>
  );
}

const failed = (err) => ({ error: err.message, reauth: err.code === "reauth" });

export function AccountSettings() {
  const { user, pendingEmail, updateUser, clearSession } = useAuth();
  const [params] = useSearchParams();
  const google = useGoogleEnabled();
  const { hasPassword } = user;
  const passwordRevoked = params.get("aviso") === "clave-anulada" && !hasPassword;

  const [profile, setProfile] = useState({
    name: user.name,
    email: user.email,
    password: "",
  });
  const [profileState, setProfileState] = useState({ busy: false, error: "", done: "" });

  const [pass, setPass] = useState({ current: "", next: "", repeat: "" });
  const [passState, setPassState] = useState({ busy: false, error: "", done: "" });

  const [danger, setDanger] = useState({ password: "", confirm: "" });
  const [dangerState, setDangerState] = useState({ busy: false, error: "", open: false });

  const emailChanged = profile.email.trim().toLowerCase() !== user.email;

  async function saveProfile(event) {
    event.preventDefault();
    setProfileState({ busy: true, error: "", done: "" });
    try {
      const data = await api.updateMe({
        name: profile.name,
        email: profile.email,
        password: profile.password,
      });
      updateUser(data.user, data.pendingEmail || null);
      // El email no cambia hasta confirmarlo: el campo vuelve al actual y el
      // aviso de arriba explica que hay un cambio pendiente.
      setProfile((p) => ({ ...p, email: data.user.email, password: "" }));
      setProfileState({
        busy: false,
        error: "",
        done: data.pendingEmail
          ? `Te hemos escrito a ${data.pendingEmail} para confirmar el cambio.`
          : "Datos guardados.",
      });
    } catch (err) {
      setProfileState({ busy: false, done: "", ...failed(err) });
    }
  }

  async function savePassword(event) {
    event.preventDefault();
    if (pass.next !== pass.repeat) {
      setPassState({ busy: false, error: "Las dos contraseñas no coinciden.", done: "" });
      return;
    }
    setPassState({ busy: true, error: "", done: "" });
    try {
      const data = await api.changePassword({
        currentPassword: pass.current,
        newPassword: pass.next,
      });
      setPass({ current: "", next: "", repeat: "" });
      updateUser(data.user, null);
      const saved = hasPassword ? "Contraseña cambiada." : "Contraseña creada.";
      setPassState({
        busy: false,
        error: "",
        done: data.closedSessions
          ? `${saved} Hemos cerrado ${data.closedSessions} ${
              data.closedSessions === 1 ? "sesión" : "sesiones"
            } más en otros dispositivos.`
          : saved,
      });
    } catch (err) {
      setPassState({ busy: false, done: "", ...failed(err) });
    }
  }

  async function removeAccount(event) {
    event.preventDefault();
    setDangerState((s) => ({ ...s, busy: true, error: "" }));
    try {
      await api.deleteAccount({ password: danger.password });
      clearSession();
      // Recarga completa: la sesion ya no existe y no queda nada que repintar.
      window.location.href = "/";
    } catch (err) {
      setDangerState((s) => ({ ...s, busy: false, ...failed(err) }));
    }
  }

  return (
    <div className="grid gap-5">
      {passwordRevoked && (
        <p
          role="status"
          className="rounded-3xl border border-amber-300 bg-amber-50 p-5 text-sm font-medium leading-relaxed text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100"
        >
          <strong>Hemos quitado la contraseña anterior de esta cuenta.</strong>{" "}
          Tu email estaba sin confirmar y cualquiera podría haber creado la
          cuenta con él. Google ya ha confirmado que es tuyo, así que por
          seguridad también hemos cerrado las demás sesiones. Desde ahora entras
          con Google; si quieres, crea abajo una contraseña nueva.
        </p>
      )}
      <Panel
        title="Tus datos"
        description={
          pendingEmail
            ? `Cambio de email pendiente: confírmalo desde el correo enviado a ${pendingEmail}. Hasta entonces sigues con ${user.email}.`
            : "El nombre es el que ves al entrar. El email es a donde llega el enlace si olvidas la contraseña; cambiarlo se confirma desde la dirección nueva."
        }
      >
        <form onSubmit={saveProfile} className="grid gap-4 md:max-w-md" noValidate>
          <FormError state={profileState} google={google} />
          <Field label="Nombre">
            <TextInput
              required
              minLength={2}
              maxLength={60}
              value={profile.name}
              onChange={(e) => setProfile((p) => ({ ...p, name: e.target.value }))}
            />
          </Field>
          <Field label="Email">
            <TextInput
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              value={profile.email}
              onChange={(e) => setProfile((p) => ({ ...p, email: e.target.value }))}
            />
          </Field>
          {emailChanged && hasPassword && (
            <Field
              label="Tu contraseña"
              hint="Cambiar el email pide la contraseña: es la dirección que recupera la cuenta."
            >
              <PasswordInput
                autoComplete="current-password"
                required
                value={profile.password}
                onChange={(e) =>
                  setProfile((p) => ({ ...p, password: e.target.value }))
                }
              />
            </Field>
          )}
          <div>
            <PrimaryButton type="submit" disabled={profileState.busy}>
              {profileState.busy ? "Guardando…" : "Guardar cambios"}
            </PrimaryButton>
            <Done>{profileState.done}</Done>
          </div>
        </form>
      </Panel>

      <Panel
        title="Contraseña"
        description={
          hasPassword
            ? "Al cambiarla cerramos las sesiones abiertas en otros dispositivos, pero no esta."
            : "Entras con Google y tu cuenta no tiene contraseña. Crea una si quieres poder entrar también con tu email."
        }
      >
        <form onSubmit={savePassword} className="grid gap-4 md:max-w-md" noValidate>
          <FormError state={passState} google={google} />
          {hasPassword && (
            <Field label="Contraseña actual">
              <PasswordInput
                autoComplete="current-password"
                required
                value={pass.current}
                onChange={(e) => setPass((p) => ({ ...p, current: e.target.value }))}
              />
            </Field>
          )}
          <Field label="Contraseña nueva" hint="Mínimo 8 caracteres.">
            <PasswordInput
              autoComplete="new-password"
              required
              minLength={8}
              value={pass.next}
              onChange={(e) => setPass((p) => ({ ...p, next: e.target.value }))}
            />
          </Field>
          <Field label="Repítela">
            <PasswordInput
              autoComplete="new-password"
              required
              minLength={8}
              value={pass.repeat}
              onChange={(e) => setPass((p) => ({ ...p, repeat: e.target.value }))}
            />
          </Field>
          <div>
            <PrimaryButton type="submit" disabled={passState.busy}>
              {passState.busy
                ? "Guardando…"
                : hasPassword
                  ? "Cambiar contraseña"
                  : "Crear contraseña"}
            </PrimaryButton>
            <Done>{passState.done}</Done>
          </div>
        </form>
      </Panel>

      <Panel
        title="Descargar mis datos"
        description="Un archivo JSON con tu cuenta, tus gasolineras guardadas, tus alertas y los avisos que has enviado."
      >
        <a
          href={api.exportUrl()}
          download
          className="inline-flex h-10 items-center justify-center rounded-xl bg-slate-100 px-4 text-sm font-bold transition-colors hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700"
        >
          Descargar JSON
        </a>
      </Panel>

      <Panel
        title="Borrar mi cuenta"
        description="Se van tus favoritas, tus alertas y tus avisos. No hay vuelta atrás ni copia que podamos restaurar."
        tone="danger"
      >
        {!dangerState.open ? (
          <GhostButton
            type="button"
            onClick={() => setDangerState((s) => ({ ...s, open: true }))}
            className="!bg-red-50 !text-red-700 hover:!bg-red-100 dark:!bg-red-950/40 dark:!text-red-300 dark:hover:!bg-red-900/40"
          >
            Quiero borrar mi cuenta
          </GhostButton>
        ) : (
          <form onSubmit={removeAccount} className="grid gap-4 md:max-w-md" noValidate>
            <FormError state={dangerState} google={google} />
            {hasPassword && (
              <Field label="Tu contraseña">
                <PasswordInput
                  autoComplete="current-password"
                  required
                  value={danger.password}
                  onChange={(e) =>
                    setDanger((d) => ({ ...d, password: e.target.value }))
                  }
                />
              </Field>
            )}
            <Field label={`Escribe ${CONFIRM_WORD} para confirmar`}>
              <TextInput
                required
                autoComplete="off"
                placeholder={CONFIRM_WORD}
                value={danger.confirm}
                onChange={(e) =>
                  setDanger((d) => ({ ...d, confirm: e.target.value }))
                }
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={dangerState.busy || danger.confirm !== CONFIRM_WORD}
                className="inline-flex h-12 items-center justify-center rounded-xl bg-red-600 px-5 font-bold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
              >
                {dangerState.busy ? "Borrando…" : "Borrar mi cuenta para siempre"}
              </button>
              <GhostButton
                type="button"
                onClick={() => {
                  setDanger({ password: "", confirm: "" });
                  setDangerState({ busy: false, error: "", open: false });
                }}
              >
                Cancelar
              </GhostButton>
            </div>
          </form>
        )}
      </Panel>
    </div>
  );
}
