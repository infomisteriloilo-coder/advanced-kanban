# Advanced Kanban (Real-Time)

A collaborative online Kanban board built for teams with at least 15 concurrent members.

## Features

- Real-time updates with Socket.IO
- Online member presence and capacity tracking
- Configurable max online members (`MAX_MEMBERS`, default `30`)
- Drag-and-drop card movement across columns
- Card details: description, assignees, priority, due date, tags
- Per-card comments
- Search and filters (text, assignee, priority)
- Activity log of board events
- Column management with WIP limits
- Persistent board state in `data/board.json`

## Run locally

1. Install dependencies:

```bash
npm install
```

2. Start server:

```bash
npm start
```

3. Open:

- `http://localhost:3000`

## Configuration

- `PORT`: server port (default: `3000`)
- `MAX_MEMBERS`: online member cap (default: `30`)

Example:

```bash
MAX_MEMBERS=50 PORT=4000 npm start
```

## Multi-user usage (15+ members)

- Host this app on a shared machine or cloud VM.
- Share the server URL with your team.
- Keep `MAX_MEMBERS` at `15` or above.
- Use a process manager (like `pm2`) in production for uptime.
