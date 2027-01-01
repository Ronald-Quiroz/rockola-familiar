// Configuraciones rápidas del evento
export const HOST_PIN = "2027";          // Cámbialo si quieres otro PIN para controles
export const MAX_SONGS_PER_PERSON = 5;   // Máx. canciones en espera por nombre (Infinity = sin límite)

/**
 * Extrae el ID de 11 caracteres de cualquier enlace de YouTube.
 */
export function extractYouTubeId(rawInput) {
  if (!rawInput || typeof rawInput !== "string") return null;
  const cleaned = rawInput.trim();

  if (/^[a-zA-Z0-9_-]{11}$/.test(cleaned)) {
    return cleaned;
  }

  const urlMatch = cleaned.match(/https?:\/\/\S+/i);
  const candidate = urlMatch ? urlMatch[0] : cleaned;

  try {
    const normalized = /^https?:\/\//i.test(candidate)
      ? candidate
      : `https://${candidate}`;
    const url = new URL(normalized);
    const host = url.hostname.replace(/^www\.|^m\./i, "").toLowerCase();

    if (host === "youtu.be") {
      const id = url.pathname.split("/").filter(Boolean)[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id || "") ? id : null;
    }

    if (
      host === "youtube.com" ||
      host === "music.youtube.com" ||
      host === "youtube-nocookie.com"
    ) {
      const vParam = url.searchParams.get("v");
      if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) {
        return vParam;
      }

      const parts = url.pathname.split("/").filter(Boolean);
      if (
        parts.length >= 2 &&
        ["shorts", "embed", "live", "v"].includes(parts[0])
      ) {
        const id = parts[1];
        return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
      }
    }
  } catch {
    // Pasa al respaldo con expresión regular
  }

  if (/youtube|youtu\.be/i.test(candidate)) {
    const fallbackMatch = candidate.match(
      /(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([a-zA-Z0-9_-]{11})/
    );
    return fallbackMatch ? fallbackMatch[1] : null;
  }

  return null;
}

export function buildThumbnailUrl(videoId) {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

async function fetchJsonWithTimeout(url, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Obtiene título y canal usando oEmbed sin necesitar API Key.
 * Si falla por CORS o red, devuelve un título provisional que el host corrige al reproducir.
 */
export async function fetchVideoMetadata(videoId) {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const endpoints = [
    `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
    `https://noembed.com/embed?url=${encodeURIComponent(watchUrl)}`
  ];

  for (const endpoint of endpoints) {
    try {
      const data = await fetchJsonWithTimeout(endpoint, 4000);
      if (data && data.title) {
        return {
          title: String(data.title).trim().slice(0, 120),
          author: String(data.author_name || "YouTube").trim().slice(0, 80)
        };
      }
    } catch {
      // Intenta el siguiente endpoint
    }
  }

  return {
    title: `Video de YouTube (${videoId})`,
    author: "YouTube"
  };
}

/**
 * Ordena estrictamente por llegada (FIFO): timestamp del servidor y luego key de Firebase.
 */
export function sortQueueItems(snapshotObj) {
  if (!snapshotObj) return [];
  return Object.entries(snapshotObj)
    .map(([key, item]) => ({ key, ...item }))
    .sort((a, b) => {
      const timeA =
        typeof a.createdAt === "number" ? a.createdAt : Number.MAX_SAFE_INTEGER;
      const timeB =
        typeof b.createdAt === "number" ? b.createdAt : Number.MAX_SAFE_INTEGER;
      if (timeA !== timeB) return timeA - timeB;
      return a.key.localeCompare(b.key);
    });
}

let toastTimer;
export function showToast(element, message, type = "success", duration = 4500) {
  if (!element) return;
  clearTimeout(toastTimer);
  element.textContent = message;
  element.className = `toast show ${type}`;
  if (duration > 0) {
    toastTimer = setTimeout(() => {
      element.className = "toast";
    }, duration);
  }
}

export function formatTime(timestamp) {
  if (typeof timestamp !== "number") return "";
  return new Date(timestamp).toLocaleTimeString("es-BO", {
    hour: "2-digit",
    minute: "2-digit"
  });
}