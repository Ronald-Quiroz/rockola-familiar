import { db } from "./firebase-config.js";
import {
  ref,
  onValue,
  push,
  set,
  update,
  remove,
  get,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-database.js";
import {
  HOST_PIN,
  buildThumbnailUrl,
  sortQueueItems,
  showToast,
  formatTime
} from "./utils.js";

const queueRef = ref(db, "rockola/queue");
const currentRef = ref(db, "rockola/current");
const historyRef = ref(db, "rockola/history");
const connectedRef = ref(db, ".info/connected");

const statusEl = document.getElementById("connection-status");
const overlayEl = document.getElementById("player-overlay");
const overlayTitleEl = document.getElementById("overlay-title");
const overlayDescEl = document.getElementById("overlay-desc");
const startBtn = document.getElementById("start-btn");
const nowTitleEl = document.getElementById("now-title");
const nowMetaEl = document.getElementById("now-meta");
const toastEl = document.getElementById("toast");

const toggleLockBtn = document.getElementById("toggle-lock-btn");
const adminControlsEl = document.getElementById("admin-controls");
const playPauseBtn = document.getElementById("play-pause-btn");
const skipBtn = document.getElementById("skip-btn");
const clearQueueBtn = document.getElementById("clear-queue-btn");

const queueListEl = document.getElementById("queue-list");
const queueCountEl = document.getElementById("queue-count");

const qrImgEl = document.getElementById("qr-img");
const qrUrlTextEl = document.getElementById("qr-url-text");
const qrLocalWarningEl = document.getElementById("qr-local-warning");
const qrEditorEl = document.getElementById("qr-editor");
const qrUrlInputEl = document.getElementById("qr-url-input");
const saveQrBtn = document.getElementById("save-qr-btn");

// Enlace manual de respaldo
const openYtLink = document.createElement("a");
openYtLink.id = "open-yt-fallback";
openYtLink.target = "_blank";
openYtLink.rel = "noopener noreferrer";
openYtLink.textContent = "Abrir esta canción en YouTube ↗";
openYtLink.className = "hint hidden";
openYtLink.style.display = "inline-block";
openYtLink.style.color = "#2dd4bf";
openYtLink.style.textDecoration = "underline";
if (nowMetaEl && nowMetaEl.parentNode) {
  nowMetaEl.parentNode.appendChild(openYtLink);
}

let bridgeActive = document.documentElement.dataset.rockolaBridge === "1";
let player = null;
let playerReady = false;
let playerInitialVideoId = null;
let pendingVideoId = null;
let ytApiReady = Boolean(window.YT && window.YT.Player);
let started = false;
let currentLoaded = false;
let isAdvancing = false;
let isUnlocked = false;
let currentSong = null;
let queueItems = [];
let lastLoadedVideoId = null;
let errorSkipTimer = null;

/* ---------- Detección del puente de extensión Brave ---------- */
window.addEventListener("message", (event) => {
  if (
    event.source !== window ||
    event.origin !== window.location.origin ||
    !event.data ||
    typeof event.data.type !== "string"
  ) {
    return;
  }

  if (event.data.type === "ROCKOLA_BRIDGE_READY") {
    bridgeActive = true;
    return;
  }

  if (event.data.type === "ROCKOLA_ENDED" && bridgeActive && started) {
    advanceToNext({ saveHistory: true });
  }
});

window.postMessage({ type: "ROCKOLA_PING" }, "*");

/* ---------- QR para invitados ---------- */
function getGuestUrl() {
  const saved = localStorage.getItem("rockola_custom_qr_url");
  if (saved) return saved;
  return new URL("index.html", window.location.href).href;
}

function renderQR() {
  const targetUrl = getGuestUrl();
  qrUrlTextEl.textContent = targetUrl;
  qrUrlInputEl.value = targetUrl;
  qrImgEl.src = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(targetUrl)}`;

  const isLocal = /localhost|127\.0\.0\.1/.test(targetUrl);
  qrLocalWarningEl.classList.toggle("hidden", !isLocal);
}

qrImgEl.addEventListener("error", () => {
  showToast(toastEl, "No se pudo cargar la imagen QR. Comparte la URL escrita abajo.", "warn");
});

saveQrBtn.addEventListener("click", () => {
  const newUrl = qrUrlInputEl.value.trim();
  if (!newUrl) {
    localStorage.removeItem("rockola_custom_qr_url");
  } else {
    localStorage.setItem("rockola_custom_qr_url", newUrl);
  }
  renderQR();
  showToast(toastEl, "QR actualizado.", "success");
});

renderQR();

/* ---------- Conexión ---------- */
onValue(connectedRef, (snap) => {
  const online = snap.val() === true;
  statusEl.textContent = online ? "En línea" : "Sin conexión";
  statusEl.className = online ? "status-pill" : "status-pill offline";
});

/* ---------- Estado actual y cola ---------- */
onValue(currentRef, (snap) => {
  currentSong = snap.val();
  currentLoaded = true;
  renderNowPlaying(currentSong);

  if (!currentSong || !currentSong.videoId) {
    lastLoadedVideoId = null;
    if (started && queueItems.length > 0 && !isAdvancing) {
      advanceToNext({ saveHistory: false });
    } else if (started) {
      showWaitingOverlay();
    }
    return;
  }

  if (started && (bridgeActive || ytApiReady) && lastLoadedVideoId !== currentSong.videoId) {
    lastLoadedVideoId = currentSong.videoId;
    createOrLoadPlayer(currentSong.videoId);
  }
});

onValue(queueRef, (snap) => {
  queueItems = sortQueueItems(snap.val());
  renderQueue(queueItems);

  if (
    started &&
    currentLoaded &&
    (!currentSong || !currentSong.videoId) &&
    queueItems.length > 0 &&
    !isAdvancing
  ) {
    advanceToNext({ saveHistory: false });
  }
});

function renderNowPlaying(song) {
  if (!song || !song.videoId) {
    nowTitleEl.textContent = "En espera...";
    nowMetaEl.textContent = "Agrega canciones desde el QR";
    openYtLink.classList.add("hidden");
    return;
  }

  nowTitleEl.textContent = song.title || `Video (${song.videoId})`;
  nowMetaEl.textContent = `Pedida por ${song.requestedBy || "Invitado"}${song.author ? ` • ${song.author}` : ""}`;
  openYtLink.href = `https://www.youtube.com/watch?v=${song.videoId}`;
  openYtLink.classList.remove("hidden");
}

function renderQueue(items) {
  queueCountEl.textContent = String(items.length);
  queueListEl.textContent = "";

  if (items.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-state";
    empty.textContent = "No hay canciones en espera todavía.";
    queueListEl.appendChild(empty);
    return;
  }

  items.forEach((item, index) => {
    const li = document.createElement("li");
    li.className = "queue-item";

    const pos = document.createElement("div");
    pos.className = "queue-pos";
    pos.textContent = `#${index + 1}`;

    const img = document.createElement("img");
    img.className = "queue-thumb";
    img.src = item.thumbnail || buildThumbnailUrl(item.videoId);
    img.alt = "Miniatura";
    img.loading = "lazy";

    const info = document.createElement("div");
    info.className = "queue-info";

    const title = document.createElement("div");
    title.className = "queue-title";
    title.textContent = item.title || `Video (${item.videoId})`;

    const meta = document.createElement("div");
    meta.className = "queue-meta";
    const hora = formatTime(item.createdAt);
    meta.textContent = `${item.requestedBy || "Invitado"}${hora ? ` • ${hora}` : ""}`;

    info.appendChild(title);
    info.appendChild(meta);
    li.appendChild(pos);
    li.appendChild(img);
    li.appendChild(info);

    if (isUnlocked) {
      const delBtn = document.createElement("button");
      delBtn.className = "btn btn-danger btn-sm";
      delBtn.textContent = "✕";
      delBtn.title = "Eliminar de la cola";
      delBtn.addEventListener("click", async () => {
        await remove(ref(db, `rockola/queue/${item.key}`));
        showToast(toastEl, "Canción eliminada de la cola.", "warn", 2500);
      });
      li.appendChild(delBtn);
    }

    queueListEl.appendChild(li);
  });
}

/* ---------- Overlays ---------- */
function showWaitingOverlay() {
  overlayTitleEl.textContent = "Esperando la próxima canción...";
  overlayDescEl.textContent =
    "Escanea el código QR con tu celular para agregar música. Sonará automáticamente en orden de llegada.";
  startBtn.classList.add("hidden");
  overlayEl.classList.remove("hidden");
}

function showBridgeOverlay(song) {
  overlayTitleEl.textContent = "Reproduciendo en pestaña de YouTube";
  overlayDescEl.textContent = song
    ? `"${song.title}" suena directo en youtube.com (sin error 150). Al terminar pasará automáticamente a la siguiente.`
    : "Modo puente directo en YouTube activo.";
  startBtn.classList.add("hidden");
  overlayEl.classList.remove("hidden");
}

function hideOverlay() {
  overlayEl.classList.add("hidden");
}

/* ---------- Reproductor (Puente Brave o respaldo IFrame) ---------- */
function createOrLoadPlayer(videoId) {
  if (!videoId) return;

  if (bridgeActive) {
    const activeSong =
      currentSong && currentSong.videoId === videoId ? currentSong : null;
    showBridgeOverlay(activeSong);
    window.postMessage({ type: "ROCKOLA_PLAY", videoId }, "*");
    return;
  }

  if (!ytApiReady) {
    pendingVideoId = videoId;
    overlayTitleEl.textContent = "Cargando reproductor de YouTube...";
    overlayDescEl.textContent = "Un segundo, por favor.";
    return;
  }

  if (player && playerReady && typeof player.loadVideoById === "function") {
    hideOverlay();
    player.loadVideoById(videoId);
    return;
  }

  if (player && !playerReady) {
    pendingVideoId = videoId;
    return;
  }

  const wrapper = document.querySelector(".player-wrapper");
  if (!document.getElementById("player") && wrapper) {
    const div = document.createElement("div");
    div.id = "player";
    wrapper.insertBefore(div, overlayEl);
  }

  const playerVars = {
    autoplay: 1,
    controls: 1,
    rel: 0,
    playsinline: 1
  };
  if (window.location.protocol === "https:") {
    playerVars.origin = window.location.origin;
  }

  playerInitialVideoId = videoId;
  pendingVideoId = null;
  hideOverlay();

  player = new window.YT.Player("player", {
    height: "100%",
    width: "100%",
    videoId,
    playerVars,
    events: {
      onReady: (event) => {
        const iframe = event.target.getIframe ? event.target.getIframe() : null;
        if (iframe) {
          iframe.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
        }
        playerReady = true;

        if (pendingVideoId && pendingVideoId !== playerInitialVideoId) {
          const targetId = pendingVideoId;
          pendingVideoId = null;
          event.target.loadVideoById(targetId);
        } else {
          pendingVideoId = null;
          if (typeof event.target.playVideo === "function") {
            event.target.playVideo();
          }
        }
      },
      onStateChange: (event) => {
        if (event.data === window.YT.PlayerState.ENDED) {
          advanceToNext({ saveHistory: true });
        }

        if (event.data === window.YT.PlayerState.PLAYING) {
          clearTimeout(errorSkipTimer);
          const data = player.getVideoData ? player.getVideoData() : null;
          if (
            data &&
            data.title &&
            currentSong &&
            currentSong.videoId === data.video_id &&
            (currentSong.title || "").startsWith("Video de YouTube (")
          ) {
            update(currentRef, {
              title: data.title.slice(0, 120),
              author: (data.author || "YouTube").slice(0, 80)
            }).catch(() => {});
          }
        }
      },
      onError: (event) => {
        const code = event.data;
        const failedVideoId = currentSong ? currentSong.videoId : null;
        const errorMessages = {
          2: "Enlace o ID inválido (código 2).",
          5: "Error del reproductor HTML5 (código 5).",
          100: "Video eliminado o privado (código 100).",
          101: "La disquera bloqueó el iframe (código 101). Activa la extensión Rockola Bridge.",
          150: "La disquera bloqueó el iframe (código 150). Activa la extensión Rockola Bridge.",
          152: "Este video no permite reproducirse fuera de YouTube (código 152).",
          153: "Error de origen/Referer (código 153)."
        };

        const msg = errorMessages[code] || `No se pudo reproducir (código ${code}).`;
        console.warn("YouTube Player error code:", code, "video:", failedVideoId);
        clearTimeout(errorSkipTimer);

        showToast(toastEl, `${msg} Saltando al siguiente...`, "warn", 5000);
        errorSkipTimer = setTimeout(() => {
          if (currentSong && currentSong.videoId === failedVideoId) {
            advanceToNext({ saveHistory: false });
          }
        }, 4000);
      }
    }
  });
}

window.onYouTubeIframeAPIReady = () => {
  ytApiReady = true;
  if (bridgeActive) return;
  if (started && pendingVideoId) {
    const id = pendingVideoId;
    pendingVideoId = null;
    createOrLoadPlayer(id);
  } else if (started) {
    startOrResumePlayback();
  }
};

function startOrResumePlayback() {
  if (!currentLoaded) {
    setTimeout(startOrResumePlayback, 250);
    return;
  }

  bridgeActive = bridgeActive || document.documentElement.dataset.rockolaBridge === "1";

  if (currentSong && currentSong.videoId) {
    lastLoadedVideoId = currentSong.videoId;
    createOrLoadPlayer(currentSong.videoId);
  } else if (queueItems.length > 0) {
    advanceToNext({ saveHistory: false });
  } else {
    showWaitingOverlay();
  }
}

startBtn.addEventListener("click", () => {
  started = true;
  startBtn.disabled = true;
  startBtn.textContent = "Iniciando...";
  startOrResumePlayback();
});

/* ---------- Avance estricto FIFO ---------- */
async function advanceToNext({ saveHistory = true } = {}) {
  if (isAdvancing) return;
  isAdvancing = true;
  clearTimeout(errorSkipTimer);

  try {
    const previousSong = currentSong;
    if (saveHistory && previousSong && previousSong.videoId) {
      await push(historyRef, {
        videoId: previousSong.videoId,
        title: previousSong.title || "Video de YouTube",
        author: previousSong.author || "YouTube",
        requestedBy: previousSong.requestedBy || "Invitado",
        playedAt: serverTimestamp()
      });
    }

    const snapshot = await get(queueRef);
    const latestQueue = sortQueueItems(snapshot.val());

    if (latestQueue.length === 0) {
      lastLoadedVideoId = null;
      await set(currentRef, null);
      if (!bridgeActive && playerReady && player && typeof player.stopVideo === "function") {
        player.stopVideo();
      }
      showWaitingOverlay();
      return;
    }

    const next = latestQueue[0];
    lastLoadedVideoId = next.videoId;

    await set(currentRef, {
      key: next.key,
      videoId: next.videoId,
      url: next.url || `https://www.youtube.com/watch?v=${next.videoId}`,
      title: next.title || `Video de YouTube (${next.videoId})`,
      author: next.author || "YouTube",
      thumbnail: next.thumbnail || buildThumbnailUrl(next.videoId),
      requestedBy: next.requestedBy || "Invitado",
      startedAt: serverTimestamp()
    });

    await remove(ref(db, `rockola/queue/${next.key}`));
    createOrLoadPlayer(next.videoId);
  } catch (err) {
    lastLoadedVideoId = null;
    console.error("Error avanzando canción:", err);
    showToast(
      toastEl,
      "Error sincronizando con Firebase. Revisa tu conexión.",
      "error"
    );
  } finally {
    isAdvancing = false;
  }
}

/* ---------- Controles protegidos con PIN ---------- */
toggleLockBtn.addEventListener("click", () => {
  if (isUnlocked) {
    isUnlocked = false;
    adminControlsEl.classList.add("hidden");
    qrEditorEl.classList.add("hidden");
    toggleLockBtn.textContent = "Desbloquear controles";
    renderQueue(queueItems);
    return;
  }

  const entered = window.prompt("Ingresa el PIN de anfitrión:");
  if (entered === null) return;

  if (entered.trim() === HOST_PIN) {
    isUnlocked = true;
    adminControlsEl.classList.remove("hidden");
    qrEditorEl.classList.remove("hidden");
    toggleLockBtn.textContent = "Bloquear controles";
    renderQueue(queueItems);
    showToast(toastEl, "Controles desbloqueados.", "success", 2500);
  } else {
    showToast(toastEl, "PIN incorrecto.", "error", 2500);
  }
});

playPauseBtn.addEventListener("click", () => {
  if (bridgeActive) {
    window.postMessage({ type: "ROCKOLA_TOGGLE_PAUSE" }, "*");
    return;
  }
  if (!playerReady || !player) return;
  const state = player.getPlayerState();
  if (state === window.YT.PlayerState.PLAYING) {
    player.pauseVideo();
  } else {
    player.playVideo();
  }
});

skipBtn.addEventListener("click", () => {
  if (!started) {
    showToast(toastEl, "Primero pulsa Iniciar Rockola.", "warn", 2500);
    return;
  }
  advanceToNext({ saveHistory: false });
});

clearQueueBtn.addEventListener("click", async () => {
  const ok = window.confirm("¿Seguro que deseas vaciar todas las canciones en espera?");
  if (!ok) return;
  await remove(queueRef);
  showToast(toastEl, "Cola vaciada.", "warn", 2500);
});