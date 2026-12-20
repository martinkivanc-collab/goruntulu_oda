
const $ = (id) => document.getElementById(id);

let peer = null;
let localStream = null;
let roomCode = null;
let isHost = false;
let connected = false;
let muted = false;
let cameraOn = false;
let cameraAvailable = false;

const calls = new Map();
const connections = new Map();
const participants = new Set();

function hostId(code) {
  return "sesliodam-" + code;
}

function showChat() {
  $("entry").classList.add("hidden");
  $("chat").classList.remove("hidden");
  $("roomCode").textContent = roomCode;
}

function updateStatus(message) {
  $("status").textContent = message;
}

function updateParticipants() {
  const count = participants.size + 1;
  $("participantCount").textContent =
    count + (count === 1 ? " kişi" : " kişi");
}

function createVideoTile(id, name, isLocal = false) {
  const grid = $("videoGrid");
  let tile = document.getElementById("tile-" + id);

  if (tile) return tile;

  tile = document.createElement("div");
  tile.className = "video-tile";
  tile.id = "tile-" + id;

  const video = document.createElement("video");
  video.autoplay = true;
  video.playsInline = true;
  video.muted = isLocal;
  video.id = "video-" + id;

  const avatar = document.createElement("div");
  avatar.className = "video-avatar";
  avatar.textContent = isLocal ? "👤" : "👤";
  avatar.id = "avatar-" + id;

  const nameLabel = document.createElement("div");
  nameLabel.className = "video-name";
  nameLabel.textContent = name;

  tile.appendChild(video);
  tile.appendChild(avatar);
  tile.appendChild(nameLabel);

  grid.appendChild(tile);

  return tile;
}

function setVideoVisibility(id, visible) {
  const video = $("video-" + id);
  const avatar = $("avatar-" + id);

  if (!video || !avatar) return;

  video.style.display = visible ? "block" : "none";
  avatar.style.display = visible ? "none" : "flex";
}

function setupLocalVideo() {
  const tile = createVideoTile("local", "Sen", true);
  const video = tile.querySelector("video");

  video.srcObject = localStream;

  cameraOn = false;

  localStream.getVideoTracks().forEach((track) => {
    track.enabled = false;
  });

  setVideoVisibility("local", false);
  updateCameraButton();
}

function attachRemoteStream(id, stream) {
  const tile = createVideoTile(
    id,
    "Katılımcı " + id.slice(-4)
  );

  const video = tile.querySelector("video");
  video.srcObject = stream;

  const videoTrack = stream.getVideoTracks()[0];

  function refresh() {
    if (!videoTrack) {
      setVideoVisibility(id, false);
      return;
    }

    setVideoVisibility(
      id,
      !videoTrack.muted && videoTrack.readyState === "live"
    );
  }

  if (videoTrack) {
    videoTrack.onmute = refresh;
    videoTrack.onunmute = refresh;
    videoTrack.onended = refresh;
  }

  refresh();

  video.play().catch(() => {
    updateStatus("Görüntü için ekrana dokun.");
  });
}

function removeCall(id) {
  const call = calls.get(id);

  if (call) {
    calls.delete(id);
    call.close();
  }

  const tile = $("tile-" + id);

  if (tile) tile.remove();

  participants.delete(id);
  updateParticipants();
}

function addCall(call) {
  if (calls.has(call.peer)) {
    call.close();
    return;
  }

  calls.set(call.peer, call);
  participants.add(call.peer);

  call.on("stream", (remoteStream) => {
    attachRemoteStream(call.peer, remoteStream);
    updateParticipants();
  });

  call.on("close", () => {
    removeCall(call.peer);
  });

  call.on("error", (error) => {
    console.error("Arama hatası:", error);
    removeCall(call.peer);
  });

  updateParticipants();
}

function receiveCalls() {
  peer.on("call", (call) => {
    if (calls.has(call.peer)) {
      call.close();
      return;
    }

    call.answer(localStream);
    addCall(call);
  });
}

// İki kişi arasında yalnızca tek taraf arama başlatır.
// Böylece aynı anda iki bağlantı kurulması önlenir.
function callPeer(id) {
  if (!peer || !localStream || id === peer.id) return;
  if (calls.has(id)) return;

  if (peer.id.localeCompare(id) > 0) return;

  const call = peer.call(id, localStream);

  if (!call) return;

  addCall(call);
}

function setupHostConnections() {
  peer.on("connection", (conn) => {
    connections.set(conn.peer, conn);

    conn.on("data", (message) => {
      if (message.type === "join") {
        participants.add(conn.peer);

        // Yeni katılımcıya mevcut herkesi bildir.
        conn.send({
          type: "roster",
          peers: [peer.id, ...participants]
        });

        // Eski katılımcılara yeni kişiyi bildir.
        connections.forEach((other, id) => {
          if (id !== conn.peer && other.open) {
            other.send({
              type: "new",
              id: conn.peer
            });
          }
        });

        // Host ile yeni katılımcıyı eşleştir.
        callPeer(conn.peer);

        updateParticipants();
        updateStatus("Katılımcı odaya katıldı.");
      }
    });

    conn.on("close", () => {
      connections.delete(conn.peer);
      removeCall(conn.peer);

      connections.forEach((other) => {
        if (other.open) {
          other.send({
            type: "left",
            id: conn.peer
          });
        }
      });
    });

    conn.on("error", (error) => {
      console.error("Bağlantı hatası:", error);
      removeCall(conn.peer);
    });
  });
}

function setupGuest(host) {
  const conn = peer.connect(host);

  connections.set(host, conn);

  conn.on("open", () => {
    conn.send({ type: "join" });
    updateStatus("Odaya bağlanılıyor...");
  });

  conn.on("data", (message) => {
    if (message.type === "roster") {
      message.peers.forEach((id) => {
        if (id !== peer.id) {
          participants.add(id);
          callPeer(id);
        }
      });

      updateParticipants();
      updateStatus("Odaya bağlandın!");
    }

    if (message.type === "new") {
      if (message.id !== peer.id) {
        participants.add(message.id);
        callPeer(message.id);
        updateParticipants();
      }
    }

    if (message.type === "left") {
      removeCall(message.id);
    }
  });

  conn.on("close", () => {
    updateStatus("Oda bağlantısı kesildi.");
  });

  conn.on("error", (error) => {
    console.error(error);
    updateStatus("Oda bağlantısı kurulamadı.");
  });
}

function updateCameraButton() {
  const button = $("cameraBtn");

  if (!cameraAvailable) {
    button.textContent = "📷 Kamera bulunamadı";
    button.disabled = true;
    return;
  }

  button.disabled = false;

  button.textContent = cameraOn
    ? "📷 Kamerayı kapat"
    : "📷 Kamerayı aç";

  button.classList.toggle("camera-off", !cameraOn);
}

async function toggleCamera() {
  if (!localStream || !cameraAvailable) return;

  cameraOn = !cameraOn;

  localStream.getVideoTracks().forEach((track) => {
    track.enabled = cameraOn;
  });

  setVideoVisibility("local", cameraOn);
  updateCameraButton();
}

function toggleMic() {
  if (!localStream) return;

  muted = !muted;

  localStream.getAudioTracks().forEach((track) => {
    track.enabled = !muted;
  });

  $("micBtn").textContent = muted
    ? "🔇 Mikrofonu aç"
    : "🎙️ Mikrofonu kapat";

  $("micBtn").classList.toggle("muted", muted);
}

async function startRoom(code, host) {
  if (connected) return;

  roomCode = code;
  isHost = host;

  try {
    updateStatus("Mikrofon ve kamera hazırlanıyor...");

    // Önce ses ve görüntüyü birlikte almaya çalış.
    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        },
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 24, max: 30 }
        }
      });

    } catch (videoError) {
      console.warn(
        "Kamera alınamadı, sesli bağlantı deneniyor:",
        videoError
      );

      // Kamera izni yoksa sesli görüşme yine çalışsın.
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        },
        video: false
      });
    }

    cameraAvailable = localStream.getVideoTracks().length > 0;

    showChat();
    setupLocalVideo();
    updateParticipants();

    peer = isHost
      ? new Peer(hostId(roomCode))
      : new Peer();

    receiveCalls();

    peer.on("open", () => {
      connected = true;

      if (isHost) {
        setupHostConnections();
        updateStatus("Oda hazır! Arkadaşlarını davet et.");
      } else {
        setupGuest(hostId(roomCode));
        updateStatus("Odaya bağlanılıyor...");
      }
    });

    peer.on("error", (error) => {
      console.error(error);

      if (error.type === "unavailable-id") {
        updateStatus("Bu oda kodu zaten kullanımda.");
      } else {
        updateStatus("Bağlantı hatası: " + error.type);
      }
    });

    peer.on("disconnected", () => {
      updateStatus("Sunucu bağlantısı kesildi.");
    });

  } catch (error) {
    console.error(error);

    alert(
      "Mikrofon izni gerekli. Tarayıcı ayarlarından mikrofon iznini kontrol et."
    );

    cleanup();
  }
}

$("createBtn").onclick = () => {
  const code = crypto.randomUUID()
    .replaceAll("-", "")
    .slice(0, 12);

  history.replaceState(
    {},
    "",
    "?oda=" + code
  );

  startRoom(code, true);
};

$("joinBtn").onclick = () => {
  const code = $("roomInput").value.trim();

  if (!/^[a-f0-9]{12}$/i.test(code)) {
    alert("Geçerli bir oda kodu gir.");
    return;
  }

  history.replaceState(
    {},
    "",
    "?oda=" + code
  );

  startRoom(code, false);
};

$("copyBtn").onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    updateStatus("Davet bağlantısı kopyalandı!");
  } catch {
    updateStatus("Bağlantı kopyalanamadı.");
  }
};

$("micBtn").onclick = toggleMic;

$("cameraBtn").onclick = toggleCamera;

function cleanup() {
  calls.forEach((call) => call.close());
  connections.forEach((conn) => conn.close());

  calls.clear();
  connections.clear();
  participants.clear();

  if (localStream) {
    localStream.getTracks().forEach((track) => {
      track.stop();
    });
  }

  if (peer && !peer.destroyed) {
    peer.destroy();
  }

  peer = null;
  localStream = null;

  connected = false;
  muted = false;
  cameraOn = false;
  cameraAvailable = false;
}

$("leaveBtn").onclick = () => {
  cleanup();
  location.href = location.pathname;
};

// Paylaşılan oda bağlantısı ile otomatik kod doldurma.
const params = new URLSearchParams(location.search);
const existingRoom = params.get("oda");

if (existingRoom) {
  $("roomInput").value = existingRoom;
}
