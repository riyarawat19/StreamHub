const socket = io();
let localStream, peerConnection, recorder;
let role, roomId = "streamRoom";
let isCameraOn = true;
let isMicOn = true;
let isSharing = false;

const videoGrid = document.getElementById("video-grid");
const controlsDiv = document.getElementById("controls");
const roleSelect = document.getElementById("roleSelect");
const mainUI = document.getElementById("mainUI");

document.getElementById("hostBtn").onclick = () => joinAs("host");
document.getElementById("guestBtn").onclick = () => joinAs("guest");

const servers = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

// ---------------- JOIN ----------------
async function joinAs(selectedRole) {
  role = selectedRole;
  roleSelect.style.display = "none";
  mainUI.style.display = "flex";

  socket.emit("join-room", { roomId, role });
  localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });

  const myVideo = document.createElement("video");
  myVideo.srcObject = localStream;
  myVideo.autoplay = true;
  myVideo.muted = true;
  myVideo.classList.add("rounded-2xl", "shadow-lg", "m-2", "border", "border-gray-700");
  myVideo.style.width = "45%";
  videoGrid.appendChild(myVideo);

  if (role === "host") setupHostControls();
  else setupGuestView();
}

// ---------------- HOST CONTROLS ----------------
function setupHostControls() {
  controlsDiv.innerHTML = `
    <input type="password" id="streamKey" placeholder="Enter YouTube Stream Key" />
    <button id="startStreamBtn" class="go-live-btn">🔴 Go Live</button>
    <button id="inviteButton" class="control-btn blue">Invite Guest</button>
    <button id="cameraToggle" class="control-btn gray">📷 Camera Off</button>
    <button id="micToggle" class="control-btn gray">🎙️ Mute</button>
    <button id="shareScreen" class="control-btn gray">🖥️ Share Screen</button>
  `;

  document.getElementById("startStreamBtn").onclick = startStreaming;
  document.getElementById("inviteButton").onclick = inviteGuest;
  document.getElementById("cameraToggle").onclick = toggleCamera;
  document.getElementById("micToggle").onclick = toggleMic;
  document.getElementById("shareScreen").onclick = shareScreen;
}

// ---------------- GUEST VIEW ----------------
function setupGuestView() {
  controlsDiv.innerHTML = `<p class="text-gray-300">Waiting for host approval...</p>`;
}

// ---------------- INVITE ----------------
function inviteGuest() {
  const inviteLink = `${window.location.origin}`;
  navigator.clipboard.writeText(inviteLink);
  alert("✅ Guest invite link copied!");
}

// ---------------- CAMERA / MIC ----------------
function toggleCamera() {
  const btn = document.getElementById("cameraToggle");
  isCameraOn = !isCameraOn;
  localStream.getVideoTracks().forEach(t => (t.enabled = isCameraOn));
  btn.textContent = isCameraOn ? "📷 Camera Off" : "📷 Camera On";
}

function toggleMic() {
  const btn = document.getElementById("micToggle");
  isMicOn = !isMicOn;
  localStream.getAudioTracks().forEach(t => (t.enabled = isMicOn));
  btn.textContent = isMicOn ? "🎙️ Mute" : "🔇 Unmute";
}

// ---------------- SCREEN SHARE ----------------
async function shareScreen() {
  if (isSharing) {
    window.location.reload();
    return;
  }
  try {
    const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    const sender = peerConnection?.getSenders().find(s => s.track?.kind === "video");
    if (sender) sender.replaceTrack(screenStream.getVideoTracks()[0]);
    isSharing = true;
    document.getElementById("shareScreen").textContent = "🛑 Stop Sharing";
  } catch (err) {
    console.error("Screen share failed:", err);
  }
}

// ---------------- START STREAM ----------------
function startStreaming() {
  const key = document.getElementById("streamKey").value.trim();
  if (!key) return alert("Please enter a YouTube Stream Key!");
  socket.emit("start-stream", key);

  recorder = new MediaRecorder(localStream, { mimeType: "video/webm; codecs=vp8,opus" });
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0)
      e.data.arrayBuffer().then(buf => socket.emit("stream-data", new Uint8Array(buf)));
  };
  recorder.start(1000);
}

// ---------------- GUEST WAITING ----------------
socket.on("guest-waiting", (guestId) => {
  if (role !== "host") return;

  const overlay = document.createElement("div");
  overlay.style = `
    position: fixed; inset: 0; background: rgba(0,0,0,0.6);
    display: flex; justify-content: center; align-items: center; z-index: 9999;
  `;
  overlay.innerHTML = `
    <div style="background: white; color: black; padding: 25px; border-radius: 10px; text-align: center;">
      <h2>Guest is requesting to join</h2>
      <button id="approveBtn" style="background:#16a34a;color:white;padding:10px 20px;margin:5px;border:none;border-radius:6px;">Approve</button>
      <button id="rejectBtn" style="background:#dc2626;color:white;padding:10px 20px;margin:5px;border:none;border-radius:6px;">Reject</button>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector("#approveBtn").onclick = () => {
    socket.emit("approve-guest", guestId);
    overlay.remove();
  };
  overlay.querySelector("#rejectBtn").onclick = () => overlay.remove();
});

// ---------------- GUEST APPROVED ----------------
socket.on("guest-approved", async () => {
   // Clear waiting message and show main video area
  controlsDiv.innerHTML = `
    <button id="cameraToggle" class="control-btn">📷 Camera Off</button>
    <button id="micToggle" class="control-btn">🎙️ Mute</button>
    <button id="shareScreen" class="control-btn">🖥️ Share Screen</button>
  `;

  document.getElementById("cameraToggle").onclick = toggleCamera;
  document.getElementById("micToggle").onclick = toggleMic;
  document.getElementById("shareScreen").onclick = shareScreen;

  await startGuestConnection();
});

// ---------------- PEER CONNECTION ----------------
async function startGuestConnection() {
  peerConnection = new RTCPeerConnection(servers);

  // Local tracks
  localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));

  // Remote video
 peerConnection.ontrack = (event) => {
  // prevent duplicate video from same stream
  const existing = Array.from(videoGrid.querySelectorAll("video"))
    .find(v => v.srcObject === event.streams[0]);
  if (existing) return;

  const remoteVideo = document.createElement("video");
  remoteVideo.srcObject = event.streams[0];
  remoteVideo.autoplay = true;
  remoteVideo.classList.add("rounded-2xl", "shadow-lg", "m-2", "border", "border-gray-700");
  remoteVideo.style.width = "45%";
  videoGrid.appendChild(remoteVideo);
};


  // ICE
  peerConnection.onicecandidate = (event) => {
    if (event.candidate) socket.emit("candidate", { candidate: event.candidate, target: role === "host" ? "guest" : "host" });
  };

  if (role === "guest") {
    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);
    socket.emit("offer", { offer, target: "host" });
  }
}

// ---------------- SIGNALING ----------------
socket.on("offer", async ({ offer, from }) => {
  if (role !== "host") return;
  peerConnection = new RTCPeerConnection(servers);
  localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));

  ppeerConnection.ontrack = (event) => {
  const incomingStream = event.streams[0];

  // ✅ avoid duplicate or self-stream
  const alreadyExists = Array.from(videoGrid.querySelectorAll("video")).some(
    v => v.srcObject === incomingStream
  );
  if (alreadyExists || incomingStream.id === localStream.id) return;

  const remoteVideo = document.createElement("video");
  remoteVideo.srcObject = incomingStream;
  remoteVideo.autoplay = true;
  remoteVideo.classList.add("rounded-2xl", "shadow-lg", "m-2", "border", "border-gray-700");
  remoteVideo.style.width = "45%";
  videoGrid.appendChild(remoteVideo);
};


  await peerConnection.setRemoteDescription(new RTCSessionDescription(offer));
  const answer = await peerConnection.createAnswer();
  await peerConnection.setLocalDescription(answer);
  socket.emit("answer", { answer, target: from });

  peerConnection.onicecandidate = (event) => {
    if (event.candidate) socket.emit("candidate", { candidate: event.candidate, target: from });
  };
});

socket.on("answer", async ({ answer }) => {
  await peerConnection.setRemoteDescription(new RTCSessionDescription(answer));
});

socket.on("candidate", async ({ candidate }) => {
  if (candidate) await peerConnection.addIceCandidate(new RTCIceCandidate(candidate));
});
