/**
 * La posición del navegador como promesa: {lat, lng}. Si falla, el error
 * lleva el `code` de la API (1 sin permiso, 2 sin señal, 3 tiempo agotado) o 0
 * si el navegador no tiene geolocalización.
 */
export function getPosition({ timeout = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      const error = new Error("Geolocalización no disponible");
      error.code = 0;
      reject(error);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
      reject,
      // Un minuto de margen: quien acaba de pulsar "cerca de mí" no tiene que
      // esperar otra lectura del GPS.
      { timeout, maximumAge: 60_000 },
    );
  });
}

/** Qué decir cuando el trayecto sale "de donde estás" y no hay posición. */
export function routeLocationError(error) {
  const byCode = {
    0: "Tu navegador no da la ubicación. Escribe de dónde sales en «Desde».",
    1: "Sin permiso de ubicación no sé de dónde sales. Escribe el origen en «Desde» o activa la ubicación.",
    2: "No hemos podido saber dónde estás. Escribe el origen en «Desde».",
    3: "La ubicación ha tardado demasiado. Inténtalo de nuevo o escribe el origen en «Desde».",
  };
  return byCode[error?.code] || byCode[2];
}
