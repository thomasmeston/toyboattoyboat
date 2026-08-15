import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { existsSync } from 'fs';
import { createFountainSim } from '../shared/fountainSim.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const clientDist = join(__dirname, '../client/dist');

const app = express();
app.use(cors());

app.get('/health', (req, res) => {
  res.send({ status: 'ok' });
});

if (existsSync(clientDist)) {
  // Production: serve the built client from the same origin/port as the
  // Socket.IO server so the client's same-origin fallback just works.
  app.use(express.static(clientDist));
  app.get('*', (req, res) => {
    res.sendFile(join(clientDist, 'index.html'));
  });
} else {
  // Dev: Game UI runs on Vite (:5181). Socket server alone has no page at /.
  app.get('/', (req, res) => {
    res.redirect(302, 'http://localhost:5181/');
  });
}

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

const sim = createFountainSim({
  onEmit(event, data, toPlayerId) {
    if (toPlayerId) io.to(toPlayerId).emit(event, data);
    else io.emit(event, data);
  },
});

const clientEvents = [
  'joinGame',
  'changeMap',
  'movePlayer',
  'pokeBoat',
  'lassoBoat',
  'steerBoat',
  'respawnBoat',
  'startCourse',
  'acceptCourseInvite',
  'declineCourseInvite',
  'tagCourseTarget',
  'abandonCourse',
  'chatMessage',
  'leaveGame',
  'devGetSettings',
  'devSetSettings',
  'devResetSettings',
];

io.on('connection', (socket) => {
  console.log(`Player connected: ${socket.id}`);
  sim.connect(socket.id);

  for (const event of clientEvents) {
    socket.on(event, (data) => sim.handle(socket.id, event, data));
  }

  socket.on('disconnect', () => {
    console.log(`Player disconnected: ${socket.id}`);
    sim.disconnect(socket.id);
  });
});

sim.start();

const PORT = process.env.PORT || 3005;
httpServer.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
