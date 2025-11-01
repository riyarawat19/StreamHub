import express from "express";
import http from "http";
import { Server } from "socket.io";
import cors from "cors";
import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import dotenv from "dotenv";

dotenv.config(); // load .env variables

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static("public"));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" },
});

// -------------------- Global State --------------------
let hostSocket = null;
const guests = new Map(); // guestId -> socket

// -------------------- Socket.IO Events --------------------
io.on("connection", (socket) => {
  console.log("🟢 User connected:", socket.id);

  socket.on("join-room", ({ roomId, role }) => {
    socket.join(roomId);
    socket.role = role;

    console.log(`${role} joined room ${roomId}`);

    if (role === "host") {
      hostSocket = socket;
      console.log("🎥 Host ready");
    } else if (role === "guest") {
      if (hostSocket) {
        // Ask host for approval
        io.to(hostSocket.id).emit("guest-waiting", socket.id);
      } else {
        socket.emit("no-host");
      }
      guests.set(socket.id, socket);
    }
  });

  // --- Host approves guest ---
  socket.on("approve-guest", (guestId) => {
    const guestSocket = guests.get(guestId);
    if (guestSocket) {
      console.log(`✅ Guest ${guestId} approved`);
      guestSocket.emit("guest-approved");
    }
  });

  // --- Host rejects guest ---
  socket.on("reject-guest", (guestId) => {
    const guestSocket = guests.get(guestId);
    if (guestSocket) {
      guestSocket.emit("guest-rejected");
      guestSocket.disconnect();
    }
  });

  // --- WebRTC Offer/Answer/Candidate relay ---
  socket.on("offer", ({ offer, target }) => {
    io.to(hostSocket.id).emit("offer", { offer, from: socket.id });
  });

  socket.on("answer", ({ answer, target }) => {
    io.to(target).emit("answer", { answer });
  });

  socket.on("candidate", ({ candidate, target }) => {
    io.to(target).emit("candidate", { candidate });
  });

  // --- YouTube Live Streaming via FFmpeg ---
  let ffmpeg;
  socket.on("start-stream", () => {
    const YOUTUBE_KEY = process.env.YOUTUBE_KEY;
    if (!YOUTUBE_KEY) {
      console.error("❌ Missing YouTube stream key in .env");
      socket.emit("error", "Missing YOUTUBE_KEY");
      return;
    }

    console.log("🎬 Starting YouTube stream...");
    const rtmpUrl = `rtmp://a.rtmp.youtube.com/live2/${YOUTUBE_KEY}`;

  ffmpeg = spawn("ffmpeg", [
  "-re",
  "-f", "webm",          // 👈 tell FFmpeg the input format
  "-i", "pipe:0",        // 👈 read from stdin properly
  "-c:v", "libx264",
  "-preset", "veryfast",
  "-b:v", "2500k",
  "-maxrate", "2500k",
  "-bufsize", "5000k",
  "-c:a", "aac",
  "-ar", "44100",
  "-b:a", "128k",
  "-f", "flv",
  `rtmp://a.rtmp.youtube.com/live2/${YOUTUBE_KEY}`,
]);


    ffmpeg.stdin.on("error", (e) => console.error("FFmpeg stdin error:", e));
    ffmpeg.stderr.on("data", (d) => console.log("FFmpeg:", d.toString()));
    ffmpeg.on("close", (code) => console.log("FFmpeg exited with code:", code));

    socket.emit("stream-started");
  });

  socket.on("stream-data", (data) => {
    if (ffmpeg && ffmpeg.stdin.writable) {
      ffmpeg.stdin.write(Buffer.from(data));
    }
  });

  socket.on("stop-stream", () => {
    if (ffmpeg) {
      ffmpeg.stdin.end();
      ffmpeg.kill("SIGINT");
      console.log("🛑 YouTube stream stopped");
      socket.emit("stream-stopped");
    }
  });

  // --- Handle disconnects ---
  socket.on("disconnect", () => {
    console.log("🔴 Disconnected:", socket.id);
    if (socket.role === "host") {
      hostSocket = null;
      guests.forEach((g) => g.emit("no-host"));
    }
    guests.delete(socket.id);
  });
});

// -------------------- Start Server --------------------
const PORT = process.env.PORT || 5000;
server.listen(PORT, () =>
  console.log(`🚀 Server running on http://localhost:${PORT}`)
);
