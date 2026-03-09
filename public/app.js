const socket = io();

const state = {
  me: null,
  board: null,
  online: [],
  maxMembers: 0,
  selectedCardId: null,
  filters: {
    search: '',
    priority: 'all',
    assignee: ''
  }
};

const boardEl = document.getElementById('board');
const activityEl = document.getElementById('activity-list');
const membersEl = document.getElementById('members');
const metaEl = document.getElementById('meta');
const capacityEl = document.getElementById('capacity');
const joinDialog = document.getElementById('join-dialog');
const joinForm = document.getElementById('join-form');
const cardDialog = document.getElementById('card-dialog');
const cardForm = document.getElementById('card-form');

const cardTitleEl = document.getElementById('card-title');
const cardDescriptionEl = document.getElementById('card-description');
const cardAssigneesEl = document.getElementById('card-assignees');
const cardPriorityEl = document.getElementById('card-priority');
const cardDueEl = document.getElementById('card-due');
const cardTagsEl = document.getElementById('card-tags');
const commentListEl = document.getElementById('comment-list');
const commentForm = document.getElementById('comment-form');
const commentInput = document.getElementById('comment-input');
const deleteCardBtn = document.getElementById('delete-card');

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function toList(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function priorityLabel(priority) {
  if (priority === 'high') return 'High';
  if (priority === 'low') return 'Low';
  return 'Medium';
}

function formatDate(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString();
}

function passFilters(card) {
  const search = state.filters.search.toLowerCase();
  const assignee = state.filters.assignee.toLowerCase();
  const content = `${card.title} ${card.description} ${(card.tags || []).join(' ')}`.toLowerCase();

  if (search && !content.includes(search)) return false;
  if (state.filters.priority !== 'all' && card.priority !== state.filters.priority) return false;
  if (assignee && !(card.assignees || []).some((name) => name.toLowerCase().includes(assignee))) return false;
  return true;
}

function renderMembers() {
  membersEl.innerHTML = state.online
    .map((member) => `<span class="member-pill">${escapeHtml(member.name)}</span>`)
    .join('');

  capacityEl.textContent = `${state.online.length}/${state.maxMembers} online`;
}

function renderActivity() {
  activityEl.innerHTML = (state.board.activity || []).slice(0, 40).map((item) => {
    return `<li><strong>${escapeHtml(item.user)}</strong> ${escapeHtml(item.text)}<br><small>${escapeHtml(formatDate(item.at))}</small></li>`;
  }).join('');
}

function cardTemplate(card) {
  const assignees = (card.assignees || []).join(', ') || 'Unassigned';
  const tags = (card.tags || []).map((tag) => `<span class="badge">#${escapeHtml(tag)}</span>`).join('');
  const due = card.dueDate ? `Due ${escapeHtml(card.dueDate)}` : 'No due date';

  return `
    <article class="card" draggable="true" data-card-id="${card.id}">
      <h4>${escapeHtml(card.title)}</h4>
      <div class="badges">
        <span class="badge ${card.priority}">${priorityLabel(card.priority)}</span>
        ${tags}
      </div>
      <small>${escapeHtml(assignees)}</small><br>
      <small>${due}</small>
    </article>
  `;
}

function renderBoard() {
  if (!state.board) return;

  const allCards = state.board.cards || [];
  const visibleCards = allCards.filter(passFilters);

  metaEl.textContent = `${allCards.length} cards across ${state.board.columns.length} columns`;

  boardEl.innerHTML = state.board.columns.map((column) => {
    const colCards = visibleCards.filter((card) => card.columnId === column.id);
    const totalInColumn = allCards.filter((card) => card.columnId === column.id).length;
    const overWip = column.wipLimit > 0 && totalInColumn > column.wipLimit;

    return `
      <section class="column" data-column-id="${column.id}">
        <div class="column-header">
          <div>
            <div class="column-title">${escapeHtml(column.title)}</div>
            <div class="column-sub">${totalInColumn} cards${column.wipLimit > 0 ? ` • WIP ${column.wipLimit}` : ''}${overWip ? ' • Over limit' : ''}</div>
          </div>
          <button class="column-edit" data-column-edit="${column.id}">Edit</button>
        </div>

        <form class="create-card" data-create-card="${column.id}">
          <input maxlength="120" required name="title" placeholder="Add a card" />
          <button type="submit">Create</button>
        </form>

        <div class="column-list" data-drop-column="${column.id}">
          ${colCards.map(cardTemplate).join('')}
        </div>
      </section>
    `;
  }).join('');

  bindColumnEvents();
  bindCardEvents();
}

function bindColumnEvents() {
  document.querySelectorAll('[data-create-card]').forEach((form) => {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const columnId = form.getAttribute('data-create-card');
      const input = form.querySelector('input[name="title"]');
      const title = input.value.trim();
      if (!title) return;
      socket.emit('create_card', { title, columnId });
      input.value = '';
    });
  });

  document.querySelectorAll('.column-edit').forEach((button) => {
    button.addEventListener('click', () => {
      const columnId = button.getAttribute('data-column-edit');
      const col = state.board.columns.find((c) => c.id === columnId);
      if (!col) return;

      const nextTitle = window.prompt('Column title', col.title);
      if (nextTitle === null) return;
      const nextWip = window.prompt('WIP limit (0 for none)', String(col.wipLimit || 0));
      if (nextWip === null) return;

      socket.emit('update_column', {
        id: columnId,
        title: nextTitle,
        wipLimit: Number(nextWip)
      });
    });
  });

  let draggedCardId = null;

  document.querySelectorAll('.card').forEach((card) => {
    card.addEventListener('dragstart', () => {
      draggedCardId = card.getAttribute('data-card-id');
    });
  });

  document.querySelectorAll('[data-drop-column]').forEach((zone) => {
    zone.addEventListener('dragover', (event) => {
      event.preventDefault();
      zone.classList.add('over');
    });

    zone.addEventListener('dragleave', () => {
      zone.classList.remove('over');
    });

    zone.addEventListener('drop', (event) => {
      event.preventDefault();
      zone.classList.remove('over');
      if (!draggedCardId) return;
      socket.emit('move_card', {
        id: draggedCardId,
        columnId: zone.getAttribute('data-drop-column')
      });
      draggedCardId = null;
    });
  });
}

function bindCardEvents() {
  document.querySelectorAll('.card').forEach((cardEl) => {
    cardEl.addEventListener('click', () => {
      const cardId = cardEl.getAttribute('data-card-id');
      state.selectedCardId = cardId;
      renderCardDialog();
      cardDialog.showModal();
    });
  });
}

function currentCard() {
  return state.board.cards.find((card) => card.id === state.selectedCardId);
}

function renderCardDialog() {
  const card = currentCard();
  if (!card) return;

  cardTitleEl.value = card.title;
  cardDescriptionEl.value = card.description || '';
  cardAssigneesEl.value = (card.assignees || []).join(', ');
  cardPriorityEl.value = card.priority || 'medium';
  cardDueEl.value = card.dueDate || '';
  cardTagsEl.value = (card.tags || []).join(', ');

  commentListEl.innerHTML = (card.comments || []).map((comment) => {
    return `<li><strong>${escapeHtml(comment.author)}</strong>: ${escapeHtml(comment.text)}<br><small>${escapeHtml(formatDate(comment.at))}</small></li>`;
  }).join('');
}

joinForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = document.getElementById('display-name').value.trim();
  if (!name) return;

  state.me = name;
  localStorage.setItem('kanban_display_name', name);
  socket.emit('join', { name });
  joinDialog.close();
});

document.getElementById('column-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const titleInput = document.getElementById('new-column-title');
  const wipInput = document.getElementById('new-column-wip');

  socket.emit('create_column', {
    title: titleInput.value.trim(),
    wipLimit: Number(wipInput.value || 0)
  });

  titleInput.value = '';
  wipInput.value = '0';
});

cardForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const card = currentCard();
  if (!card) return;

  socket.emit('update_card', {
    id: card.id,
    updates: {
      title: cardTitleEl.value,
      description: cardDescriptionEl.value,
      assignees: toList(cardAssigneesEl.value),
      priority: cardPriorityEl.value,
      dueDate: cardDueEl.value,
      tags: toList(cardTagsEl.value)
    }
  });

  cardDialog.close();
});

commentForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const card = currentCard();
  if (!card) return;

  socket.emit('add_comment', {
    id: card.id,
    text: commentInput.value.trim()
  });

  commentInput.value = '';
});

deleteCardBtn.addEventListener('click', () => {
  const card = currentCard();
  if (!card) return;
  socket.emit('delete_card', { id: card.id });
  cardDialog.close();
});

['search', 'priority-filter', 'assignee-filter'].forEach((id) => {
  document.getElementById(id).addEventListener('input', (event) => {
    if (id === 'search') state.filters.search = event.target.value;
    if (id === 'priority-filter') state.filters.priority = event.target.value;
    if (id === 'assignee-filter') state.filters.assignee = event.target.value;
    renderBoard();
  });
});

socket.on('connected', () => {
  const name = localStorage.getItem('kanban_display_name');
  if (name) {
    state.me = name;
    socket.emit('join', { name });
    return;
  }
  joinDialog.showModal();
});

socket.on('join_denied', ({ reason }) => {
  window.alert(reason || 'Unable to join board.');
  localStorage.removeItem('kanban_display_name');
  joinDialog.showModal();
});

socket.on('board_state', (payload) => {
  state.board = payload.board;
  state.online = payload.online;
  state.maxMembers = payload.maxMembers;

  renderMembers();
  renderActivity();
  renderBoard();

  if (cardDialog.open && state.selectedCardId) {
    renderCardDialog();
  }
});
