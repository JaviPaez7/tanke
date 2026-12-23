import { useEffect, useState } from "react";
import { api } from "../api/client";

/** Si el servidor tiene credenciales de Google: `null` mientras no se sabe. */
export function useGoogleEnabled() {
  const [enabled, setEnabled] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api
      .meta()
      .then((meta) => !cancelled && setEnabled(Boolean(meta.google)))
      .catch(() => !cancelled && setEnabled(false));
    return () => {
      cancelled = true;
    };
  }, []);

  return enabled;
}
