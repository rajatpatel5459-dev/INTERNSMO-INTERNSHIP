// server.js
// Main entry point for WatchSpace AI Backend (Node.js, Express.js, MongoDB, Socket.io)
const express = require('express');
const http = require('http');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');
const { Server } = require('socket.io');

// 1. Load environment variables
dotenv.config();

// 2. Connect to MongoDB
const connectDB = require('./config/db');
connectDB();

// 3. Initialize Express app
const app = express();
const server = http.createServer(app);

// 4. Setup Middlewares
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173')
  .split(',').map(value => value.trim()).filter(Boolean);
const corsOptions = {
  origin(origin, callback) {
    // Non-browser clients (curl, health checks, server-to-server) have no Origin.
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error(`Origin ${origin} is not allowed by CORS`));
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  credentials: true
};
app.use(cors(corsOptions));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use('/uploads/subtitles', express.static(path.join(__dirname, 'uploads', 'subtitles'), {
  dotfiles: 'deny',
  fallthrough: false,
  setHeaders: (res) => res.setHeader('Content-Type', 'text/vtt; charset=utf-8')
}));
app.use('/uploads/movies', express.static(path.join(__dirname, 'uploads', 'movies'), {
  dotfiles: 'deny',
  fallthrough: false
}));
app.use('/acceptance-media', express.static(path.join(__dirname, 'fixtures', 'media'), {
  dotfiles: 'deny',
  fallthrough: false
}));

// 5. Setup Socket.io for Real-time Synchronization
const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
    credentials: true
  }
});

app.set('io', io);

const { initSocket } = require('./services/socketService');
initSocket(io);

// 6. Base & Health Check Route
app.get('/api/health', (req, res) => {
  const requestId = req.headers['x-request-id'] || `api-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  res.setHeader('x-request-id', String(requestId));
  res.json({
    status: 'online',
    project: 'WatchSpace AI Backend',
    uptime: process.uptime(),
    timestamp: new Date()
  });
});

app.get('/api/ready', (req, res) => {
  const mongoose = require('mongoose');
  const requestId = req.headers['x-request-id'] || `ready-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const databaseConnected = mongoose.connection.readyState === 1;
  const socketGatewayReady = io?.of('/')?.sockets &&
    typeof io.of('/').sockets?.size === 'number';
  res.setHeader('x-request-id', String(requestId));
  res.status(databaseConnected && socketGatewayReady ? 200 : 503).json({
    status: databaseConnected && socketGatewayReady ? 'ready' : 'not_ready',
    database: databaseConnected ? 'connected' : 'disconnected',
    socketGateway: socketGatewayReady ? 'ready' : 'not_ready',
    timestamp: new Date()
  });
});

// 7. Mount Application API Routes
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/movies', require('./routes/movieRoutes'));
app.use('/api/spaces', require('./routes/spaceRoutes'));
app.use('/api/timeline', require('./routes/timelineRoutes'));
app.use('/api/ai', require('./routes/aiRoutes'));
app.use('/api/analytics', require('./routes/analyticsRoutes'));
app.use('/api/interactions', require('./routes/interactionRoutes'));

// PRD Section 7.3 exact specification routes
app.use('/api/v1', require('./routes/v1Routes'));


// 8. Error Handling Middlewares
const { notFound, errorHandler } = require('./middleware/errorHandler');
app.use(notFound);
app.use(errorHandler);

// 9. Start Server
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log('====================================================');
  console.log(`🚀 WatchSpace AI Backend running on port ${PORT}`);
  console.log(`📡 REST API Base: http://localhost:${PORT}/api`);
  console.log(`🔌 WebSockets (Socket.io): Ready on port ${PORT}`);
  console.log(`🩺 Health Check: http://localhost:${PORT}/api/health`);
  console.log('====================================================');
});
