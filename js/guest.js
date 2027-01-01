import { db } from "./firebase-config.js";
import {
  ref,
  push,
  onValue,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-database.js";
import {
  MAX_SONGS_PER_PERSON,
  extractYouTubeId,
  buildThumbnailUrl,
  fetchVideoMetadata,
  sortQueueItems,
  showToast,
  formatTime
} from "./utils.js";

const queueRef = ref(db, "rockola/queue");
const currentRef = ref(db, "rockola/current");
const connectedRef = ref(db, ".info/connected");

const form = document.getElementById("song-form");
const nameInput = document.getElementById("guest-name");
const urlInput = document.getElementById("youtube-url");
const submitBtn = document.getElementById("submit-btn");
const toastEl = document.getElementById("toast");
const queueListEl = document.getElementById("queue-list");
const queueCountEl = document.getElementById("queue-count");
const statusEl = document.getElementById("connection-status");

const nowThumbEl = document.getElementById("now-thumb");
const nowTitleEl = document.getElementById("now-title");
const nowMetaEl = document.getElementById("now-meta");

let currentSong = null;
let queueItems = [];

// Recordar el nombre del invitado en su celular
const savedName = localStorage.getItem("rockola_guest_name");
if (savedName) {
  nameInput.value = savedName;
}

// Indicador de conexión en vivo
onValue(connectedRef, (snap) => {
  const online = snap.val() === true;
  statusEl.textContent = online ? "En línea" : "Sin conexión";
  statusEl.className = online ? "status-pill" : "status-pill offline";
});

// Escuchar canción actual
onValue(currentRef, (snap) => {
  currentSong = snap.val();
  renderNowPlaying(currentSong);
});

// Escuchar cola FIFO en vivo
onValue(queueRef, (snap) => {
  queueItems = sortQueueItems(snap.val());
  renderQueue(queueItems);
});

function renderNowPlaying(song) {
  if (!song || !song.videoId) {
    nowThumbEl.classList.add("hidden");
    nowTitleEl.textContent = "Esperando música...";
    nowMetaEl.textContent = "Agrega la primera canción abajo";
    return;
  }

  nowThumbEl.src = song.thumbnail || buildThumbnailUrl(song.videoId);
  nowThumbEl.classList.remove("hidden");
  nowTitleEl.textContent = song.title || `Video (${song.videoId})`;
  nowMetaEl.textContent = `Pedida por ${song.requestedBy || "Invitado"}`;
}

function renderQueue(items) {
  queueCountEl.textContent = String(items.length);
  queueListEl.textContent = "";

  if (items.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-state";
    empty.textContent = "La cola está vacía. ¡Sé el primero en pedir una!";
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
    queueListEl.appendChild(li);
  });
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();

  const requestedBy = nameInput.value.trim().slice(0, 30);
  if (requestedBy.length < 2) {
    showToast(toastEl, "Escribe tu nombre (mínimo 2 letras).", "warn");
    nameInput.focus();
    return;
  }

  const videoId = extractYouTubeId(urlInput.value);
  if (!videoId) {
    showToast(
      toastEl,
      "Ese enlace no parece ser válido de YouTube. Cópialo desde el botón Compartir.",
      "error"
    );
    return;
  }

  // Evitar repetir la canción que está sonando o ya en espera
  if (currentSong && currentSong.videoId === videoId) {
    showToast(toastEl, "Esa canción ya está sonando en este momento.", "warn");
    return;
  }

  if (queueItems.some((item) => item.videoId === videoId)) {
    showToast(toastEl, "Esa canción ya está en la cola de espera.", "warn");
    return;
  }

  // Control básico anti-spam por persona
  if (Number.isFinite(MAX_SONGS_PER_PERSON) && MAX_SONGS_PER_PERSON > 0) {
    const mine = queueItems.filter(
      (item) => (item.requestedBy || "").toLowerCase() === requestedBy.toLowerCase()
    ).length;
    if (mine >= MAX_SONGS_PER_PERSON) {
      showToast(
        toastEl,
        `Ya tienes ${MAX_SONGS_PER_PERSON} canciones en espera. Deja que suene una primero.`,
        "warn"
      );
      return;
    }
  }

  localStorage.setItem("rockola_guest_name", requestedBy);
  submitBtn.disabled = true;
  submitBtn.textContent = "Agregando...";

  try {
    const meta = await fetchVideoMetadata(videoId);
    await push(queueRef, {
      videoId,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      title: meta.title,
      author: meta.author,
      thumbnail: buildThumbnailUrl(videoId),
      requestedBy,
      createdAt: serverTimestamp()
    });

    urlInput.value = "";
    showToast(
      toastEl,
      `¡Listo, ${requestedBy}! Se agregó "${meta.title}" a la cola.`,
      "success"
    );
  } catch (err) {
    console.error("Error al agregar canción:", err);
    showToast(
      toastEl,
      "No se pudo guardar en la base de datos. Revisa tu conexión.",
      "error"
    );
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Agregar a la cola";
  }
});