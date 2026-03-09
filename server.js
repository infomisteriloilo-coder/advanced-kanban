const express = require('express');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const MAX_MEMBERS = Number(process.env.MAX_MEMBERS || 30);
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'board.json');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(express.static(path.join(__dirname, 'public')));

function createDefaultBoard() {
  const now = new Date().toISOString();
  return {
    boardId: 'main',
    title: 'Advanced Team Kanban',
    columns: [
      { id: 'todo', title: 'To Do', wipLimit: 0 },
      { id: 'doing', title: 'In Progress', wipLimit: 8 },
      { id: 'review', title: 'Review', wipLimit: 6 },
      { id: 'done', title: 'Done', wipLimit: 0 }
    ],
    cards: [],
    activity: [
      {
        id: `act_${Date.now()}`,
        text: 'Board initialized',
        at: now,
        user: 'system'
      }
    ]
  };
}

function ensureDataFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(createDefaultBoard(), null, 2));
  }
}

function loadBoard() {
  ensureDataFile();
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed.columns || !parsed.cards || !parsed.activity) {
      return createDefaultBoard();
    }
    return parsed;
  } catch {
    return createDefaultBoard();
  }
}

let persistTimer;
function persistBoard() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    fs.writeFile(DATA_FILE, JSON.stringify(board, null, 2), (err) => {
      if (err) {
        console.error('Failed to persist board:', err.message);
      }
    });
  }, 150);
}

function uid(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function summarizePriority(priority) {
  if (priority === 'high') return '[HIGH]';
  if (priority === 'medium') return '[MEDIUM]';
  return '[LOW]';
}

function addActivity(user, text) {
  board.activity.unshift({
    id: uid('act'),
    user,
    text,
    at: new Date().toISOString()
  });
  board.activity = board.activity.slice(0, 200);
}

let board = loadBoard();
const members = new Map();

function onlineMembers() {
  return Array.from(members.entries()).map(([socketId, info]) => ({ socketId, ...info }));
}

function emitState() {
  io.emit('board_state', {
    board,
    online: onlineMembers(),
    maxMembers: MAX_MEMBERS
  });
}

io.on('connection', (socket) => {
  socket.on('join', (payload = {}) => {
    const name = typeof payload.name === 'string' ? payload.name.trim() : '';
    const sanitizedName = name.slice(0, 40);

    if (!sanitizedName) {
      socket.emit('join_denied', { reason: 'A display name is required.' });
      socket.disconnect();
      return;
    }

    if (members.size >= MAX_MEMBERS) {
      socket.emit('join_denied', {
        reason: `This board is at capacity (${MAX_MEMBERS} online users).`
      });
      socket.disconnect();
      return;
    }

    members.set(socket.id, {
      userId: uid('user'),
      name: sanitizedName,
      joinedAt: new Date().toISOString()
    });

    addActivity('system', `${sanitizedName} joined the board`);
    emitState();
  });

  socket.on('create_card', (payload = {}) => {
    const member = members.get(socket.id);
    if (!member) return;

    const title = String(payload.title || '').trim().slice(0, 120);
    const columnId = String(payload.columnId || '').trim();

    if (!title || !board.columns.some((c) => c.id === columnId)) return;

    const now = new Date().toISOString();
    const card = {
      id: uid('card'),
      title,
      description: String(payload.description || '').trim().slice(0, 1000),
      columnId,
      assignees: [],
      priority: 'medium',
      dueDate: '',
      tags: [],
      comments: [],
      createdAt: now,
      updatedAt: now,
      createdBy: member.name
    };

    board.cards.push(card);
    addActivity(member.name, `Created card ${summarizePriority(card.priority)} ${title}`);
    persistBoard();
    emitState();
  });

  socket.on('update_card', (payload = {}) => {
    const member = members.get(socket.id);
    if (!member) return;

    const card = board.cards.find((c) => c.id === payload.id);
    if (!card) return;

    const updates = payload.updates || {};
    if (typeof updates.title === 'string') {
      card.title = updates.title.trim().slice(0, 120) || card.title;
    }
    if (typeof updates.description === 'string') {
      card.description = updates.description.trim().slice(0, 1000);
    }
    if (Array.isArray(updates.assignees)) {
      card.assignees = updates.assignees
        .map((name) => String(name).trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 10);
    }
    if (['low', 'medium', 'high'].includes(updates.priority)) {
      card.priority = updates.priority;
    }
    if (typeof updates.dueDate === 'string') {
      card.dueDate = updates.dueDate.slice(0, 10);
    }
    if (Array.isArray(updates.tags)) {
      card.tags = updates.tags
        .map((t) => String(t).trim().toLowerCase().slice(0, 24))
        .filter(Boolean)
        .slice(0, 8);
    }

    card.updatedAt = new Date().toISOString();
    addActivity(member.name, `Updated card ${summarizePriority(card.priority)} ${card.title}`);
    persistBoard();
    emitState();
  });

  socket.on('move_card', (payload = {}) => {
    const member = members.get(socket.id);
    if (!member) return;

    const card = board.cards.find((c) => c.id === payload.id);
    if (!card) return;

    const columnId = String(payload.columnId || '').trim();
    if (!board.columns.some((c) => c.id === columnId)) return;

    card.columnId = columnId;
    card.updatedAt = new Date().toISOString();

    const col = board.columns.find((c) => c.id === columnId);
    addActivity(member.name, `Moved ${card.title} to ${col ? col.title : columnId}`);
    persistBoard();
    emitState();
  });

  socket.on('delete_card', (payload = {}) => {
    const member = members.get(socket.id);
    if (!member) return;

    const idx = board.cards.findIndex((c) => c.id === payload.id);
    if (idx === -1) return;

    const [removed] = board.cards.splice(idx, 1);
    addActivity(member.name, `Deleted card ${removed.title}`);
    persistBoard();
    emitState();
  });

  socket.on('add_comment', (payload = {}) => {
    const member = members.get(socket.id);
    if (!member) return;

    const card = board.cards.find((c) => c.id === payload.id);
    if (!card) return;

    const text = String(payload.text || '').trim().slice(0, 300);
    if (!text) return;

    card.comments.push({
      id: uid('com'),
      author: member.name,
      text,
      at: new Date().toISOString()
    });
    card.updatedAt = new Date().toISOString();

    addActivity(member.name, `Commented on ${card.title}`);
    persistBoard();
    emitState();
  });

  socket.on('create_column', (payload = {}) => {
    const member = members.get(socket.id);
    if (!member) return;

    if (board.columns.length >= 10) return;

    const title = String(payload.title || '').trim().slice(0, 40);
    if (!title) return;

    const column = {
      id: uid('col'),
      title,
      wipLimit: Math.max(0, Math.min(20, Number(payload.wipLimit || 0)))
    };
    board.columns.push(column);

    addActivity(member.name, `Added column ${title}`);
    persistBoard();
    emitState();
  });

  socket.on('update_column', (payload = {}) => {
    const member = members.get(socket.id);
    if (!member) return;

    const col = board.columns.find((c) => c.id === payload.id);
    if (!col) return;

    if (typeof payload.title === 'string') {
      const title = payload.title.trim().slice(0, 40);
      if (title) col.title = title;
    }
    if (payload.wipLimit !== undefined) {
      col.wipLimit = Math.max(0, Math.min(20, Number(payload.wipLimit || 0)));
    }

    addActivity(member.name, `Updated column ${col.title}`);
    persistBoard();
    emitState();
  });

  socket.on('disconnect', () => {
    const member = members.get(socket.id);
    if (!member) return;

    members.delete(socket.id);
    addActivity('system', `${member.name} left the board`);
    emitState();
  });

  socket.emit('connected', { ok: true });
});

app.get('/health', (req, res) => {
  res.json({ ok: true, onlineUsers: members.size, maxMembers: MAX_MEMBERS });
});

server.listen(PORT, () => {
  console.log(`Advanced Kanban running on http://localhost:${PORT}`);
  console.log(`Max online members configured: ${MAX_MEMBERS}`);
});
