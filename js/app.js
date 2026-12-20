const ROW_HEIGHT = 28;
const MAX_DOM_NODES = 60;
const OVERSCAN = 5;

function getVisibleRange(scrollTop, viewportHeight, rowHeight, totalCount, overscan = OVERSCAN) {
  if (totalCount <= 0) {
    return { start: 0, end: 0, offsetY: 0 };
  }
  const rawStart = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const rawCount = Math.ceil(viewportHeight / rowHeight) + overscan * 2;
  const clampedCount = Math.min(MAX_DOM_NODES, Math.max(1, rawCount));
  const start = Math.min(rawStart, Math.max(0, totalCount - clampedCount));
  const end = Math.min(totalCount, start + clampedCount);
  return { start, end, offsetY: start * rowHeight };
}

function compileSearchMatcher(query, useRegex) {
  if (!query) return { matcher: null, error: null };
  try {
    const pattern = useRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(pattern, 'gi');
    return { matcher: regex, error: null };
  } catch (err) {
    return { matcher: null, error: err.message };
  }
}

const generator = new LogGenerator();
const allLogs = [];
let filteredLogs = [];
let matchPositions = []; 
let activeMatchCursor = -1;

const activeLevels = new Set(['INFO', 'WARN', 'ERROR', 'DEBUG']);
let searchQuery = '';
let useRegex = false;
let searchMatcher = null;

let autoScroll = true;
let isProgrammaticScroll = false;
let expectedScrollTop = 0;
let lastUserScrollTop = 0;
let rafPending = false;

const errorBuckets = new Array(32).fill(0);
let currentSecondErrors = 0;

const viewportEl = document.getElementById('log-viewport');
const spacerEl = document.getElementById('log-spacer');
const windowEl = document.getElementById('log-window');
const btnJumpLatest = document.getElementById('btn-jump-latest');

const statTotalEl = document.getElementById('stat-total');
const statFilteredEl = document.getElementById('stat-filtered');
const statDomEl = document.getElementById('stat-dom');
const statErrRateEl = document.getElementById('stat-err-rate');
const sparklineCanvas = document.getElementById('error-sparkline');
const sparklineCtx = sparklineCanvas.getContext('2d');

const btnStreamToggle = document.getElementById('btn-stream-toggle');
const streamIconEl = document.getElementById('stream-icon');
const streamLabelEl = document.getElementById('stream-label');

const searchInputEl = document.getElementById('search-input');
const btnRegex = document.getElementById('btn-regex');
const regexErrorEl = document.getElementById('regex-error');
const matchCountEl = document.getElementById('match-count');
const btnPrevMatch = document.getElementById('btn-prev-match');
const btnNextMatch = document.getElementById('btn-next-match');

const rowPool = [];

function initRowPool() {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < MAX_DOM_NODES; i++) {
    const row = document.createElement('div');
    row.className = 'log-row';
    row.hidden = true;

    const idxSpan = document.createElement('span');
    idxSpan.className = 'log-idx';

    const tsSpan = document.createElement('span');
    tsSpan.className = 'log-ts';

    const lvlSpan = document.createElement('span');
    lvlSpan.className = 'log-lvl';

    const svcSpan = document.createElement('span');
    svcSpan.className = 'log-svc';

    const msgSpan = document.createElement('span');
    msgSpan.className = 'log-msg';

    row.append(idxSpan, tsSpan, lvlSpan, svcSpan, msgSpan);
    rowPool.push({ row, idxSpan, tsSpan, lvlSpan, svcSpan, msgSpan });
    frag.appendChild(row);
  }
  windowEl.appendChild(frag);
}

function renderSafeMessage(msgEl, text, matcher) {
  msgEl.textContent = '';
  if (!matcher) {
    msgEl.textContent = text;
    return;
  }

  matcher.lastIndex = 0;
  let lastEnd = 0;
  let match;
  let guard = 0;

  while ((match = matcher.exec(text)) !== null && guard++ < 50) {
    if (match[0].length === 0) {
      matcher.lastIndex += 1;
      continue;
    }
    if (match.index > lastEnd) {
      msgEl.appendChild(document.createTextNode(text.slice(lastEnd, match.index)));
    }
    const mark = document.createElement('mark');
    mark.className = 'hl';
    mark.textContent = match[0];
    msgEl.appendChild(mark);
    lastEnd = match.index + match[0].length;
  }

  if (lastEnd < text.length) {
    msgEl.appendChild(document.createTextNode(text.slice(lastEnd)));
  }
}

function scheduleRender() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    renderVirtualWindow();
  });
}

function renderVirtualWindow() {
  const total = filteredLogs.length;
  spacerEl.style.height = `${total * ROW_HEIGHT}px`;

  const { start, end, offsetY } = getVisibleRange(
    viewportEl.scrollTop,
    viewportEl.clientHeight,
    ROW_HEIGHT,
    total,
    OVERSCAN
  );

  windowEl.style.transform = `translateY(${offsetY}px)`;

  const activeFilteredIdx =
    activeMatchCursor >= 0 && activeMatchCursor < matchPositions.length
      ? matchPositions[activeMatchCursor]
      : -1;

  const visibleCount = end - start;
  for (let i = 0; i < MAX_DOM_NODES; i++) {
    const slot = rowPool[i];
    if (i >= visibleCount) {
      slot.row.hidden = true;
      slot.row.classList.remove('active-match');
      continue;
    }

    const filteredIdx = start + i;
    const entry = filteredLogs[filteredIdx];

    slot.row.hidden = false;
    slot.row.classList.toggle('active-match', filteredIdx === activeFilteredIdx);
    slot.idxSpan.textContent = `#${entry.id}`;
    slot.tsSpan.textContent = entry.ts;
    slot.lvlSpan.textContent = entry.level;
    slot.lvlSpan.className = `log-lvl ${entry.level}`;
    slot.svcSpan.textContent = entry.service;
    renderSafeMessage(slot.msgSpan, entry.message, searchMatcher);
  }

  updateStats(visibleCount);
}

function updateStats(visibleCount = 0) {
  statTotalEl.textContent = allLogs.length.toLocaleString();
  statFilteredEl.textContent = filteredLogs.length.toLocaleString();
  statDomEl.textContent = `${visibleCount} / ${MAX_DOM_NODES}`;
}

function scrollToBottomProgrammatic() {
  const maxTop = Math.max(0, filteredLogs.length * ROW_HEIGHT - viewportEl.clientHeight);
  isProgrammaticScroll = true;
  expectedScrollTop = maxTop;
  viewportEl.scrollTop = maxTop;
  lastUserScrollTop = maxTop;
  requestAnimationFrame(() => {
    isProgrammaticScroll = false;
  });
}

function matchesSearch(entry) {
  if (!searchMatcher) return true;
  searchMatcher.lastIndex = 0;
  if (searchMatcher.test(entry.message)) return true;
  searchMatcher.lastIndex = 0;
  return searchMatcher.test(entry.service);
}

function rebuildFilteredView() {
  filteredLogs = [];
  matchPositions = [];
  activeMatchCursor = -1;

  for (let i = 0; i < allLogs.length; i++) {
    const entry = allLogs[i];
    if (!activeLevels.has(entry.level)) continue;
    const filteredIdx = filteredLogs.length;
    filteredLogs.push(entry);
    if (searchMatcher && matchesSearch(entry)) {
      matchPositions.push(filteredIdx);
    }
  }

  updateMatchLabel();
  if (autoScroll) {
    scrollToBottomProgrammatic();
  }
  scheduleRender();
}

function appendBatch(batch) {
  for (let i = 0; i < batch.length; i++) {
    const entry = batch[i];
    allLogs.push(entry);
    if (entry.level === 'ERROR') {
      currentSecondErrors += 1;
    }
    if (activeLevels.has(entry.level)) {
      const filteredIdx = filteredLogs.length;
      filteredLogs.push(entry);
      if (searchMatcher && matchesSearch(entry)) {
        matchPositions.push(filteredIdx);
      }
    }
  }

  if (searchMatcher) {
    updateMatchLabel();
  }

  if (autoScroll) {
    scrollToBottomProgrammatic();
  }
  scheduleRender();
}

function updateMatchLabel() {
  if (!searchQuery || !searchMatcher) {
    matchCountEl.textContent = '0 matches';
    return;
  }
  const total = matchPositions.length;
  if (activeMatchCursor >= 0 && total > 0) {
    matchCountEl.textContent = `${activeMatchCursor + 1} / ${total}`;
  } else {
    matchCountEl.textContent = `${total.toLocaleString()} matches`;
  }
}

function jumpToMatch(delta) {
  if (matchPositions.length === 0) return;

  if (activeMatchCursor === -1) {
    activeMatchCursor = delta >= 0 ? 0 : matchPositions.length - 1;
  } else {
    activeMatchCursor = (activeMatchCursor + delta + matchPositions.length) % matchPositions.length;
  }

  const targetFilteredIdx = matchPositions[activeMatchCursor];
  const targetTop = Math.max(
    0,
    targetFilteredIdx * ROW_HEIGHT - viewportEl.clientHeight / 2 + ROW_HEIGHT / 2
  );

  autoScroll = false;
  btnJumpLatest.hidden = false;

  isProgrammaticScroll = true;
  expectedScrollTop = targetTop;
  viewportEl.scrollTop = targetTop;
  lastUserScrollTop = targetTop;
  requestAnimationFrame(() => {
    isProgrammaticScroll = false;
  });

  updateMatchLabel();
  scheduleRender();
}

function renderSparkline() {
  const w = sparklineCanvas.width;
  const h = sparklineCanvas.height;
  sparklineCtx.clearRect(0, 0, w, h);

  sparklineCtx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  sparklineCtx.lineWidth = 1;
  sparklineCtx.beginPath();
  sparklineCtx.moveTo(0, h - 2);
  sparklineCtx.lineTo(w, h - 2);
  sparklineCtx.moveTo(0, Math.round(h / 2));
  sparklineCtx.lineTo(w, Math.round(h / 2));
  sparklineCtx.stroke();

  const maxVal = Math.max(4, ...errorBuckets);
  const stepX = w / (errorBuckets.length - 1);

  sparklineCtx.beginPath();
  for (let i = 0; i < errorBuckets.length; i++) {
    const x = i * stepX;
    const y = h - 3 - (errorBuckets[i] / maxVal) * (h - 7);
    if (i === 0) sparklineCtx.moveTo(x, y);
    else sparklineCtx.lineTo(x, y);
  }
  sparklineCtx.lineTo(w, h - 2);
  sparklineCtx.lineTo(0, h - 2);
  sparklineCtx.closePath();
  sparklineCtx.fillStyle = 'rgba(248, 113, 113, 0.18)';
  sparklineCtx.fill();

  sparklineCtx.strokeStyle = '#f87171';
  sparklineCtx.lineWidth = 2;
  sparklineCtx.beginPath();
  for (let i = 0; i < errorBuckets.length; i++) {
    const x = i * stepX;
    const y = h - 3 - (errorBuckets[i] / maxVal) * (h - 7);
    if (i === 0) sparklineCtx.moveTo(x, y);
    else sparklineCtx.lineTo(x, y);
  }
  sparklineCtx.stroke();

  const latest = errorBuckets[errorBuckets.length - 1] ?? 0;
  if (statErrRateEl) {
    statErrRateEl.textContent = `${latest}/s`;
  }
}

setInterval(() => {
  errorBuckets.shift();
  errorBuckets.push(currentSecondErrors);
  currentSecondErrors = 0;
  renderSparkline();
}, 1000);

viewportEl.addEventListener('scroll', () => {
  if (isProgrammaticScroll && Math.abs(viewportEl.scrollTop - expectedScrollTop) <= 4) {
    return;
  }

  const totalHeight = filteredLogs.length * ROW_HEIGHT;
  const distanceFromBottom = totalHeight - (viewportEl.scrollTop + viewportEl.clientHeight);

  if (viewportEl.scrollTop < lastUserScrollTop - 2 || distanceFromBottom > 24) {
    autoScroll = false;
    btnJumpLatest.hidden = false;
  } else if (distanceFromBottom <= 8) {
    autoScroll = true;
    btnJumpLatest.hidden = true;
  }

  lastUserScrollTop = viewportEl.scrollTop;
  scheduleRender();
});

window.addEventListener('resize', () => {
  scheduleRender();
});

btnJumpLatest.addEventListener('click', () => {
  autoScroll = true;
  btnJumpLatest.hidden = true;
  scrollToBottomProgrammatic();
  scheduleRender();
});

btnStreamToggle.addEventListener('click', () => {
  if (generator.streaming) {
    generator.pauseStream();
    btnStreamToggle.classList.add('paused');
    streamIconEl.textContent = '▶';
    streamLabelEl.textContent = 'Resume Stream';
  } else {
    generator.startStream(appendBatch);
    btnStreamToggle.classList.remove('paused');
    streamIconEl.textContent = '⏸';
    streamLabelEl.textContent = 'Pause Stream';
  }
});

for (const pill of document.querySelectorAll('.level-pill')) {
  pill.addEventListener('click', () => {
    const lvl = pill.dataset.level;
    if (activeLevels.has(lvl)) {
      if (activeLevels.size === 1) return; 
      activeLevels.delete(lvl);
      pill.classList.remove('active');
    } else {
      activeLevels.add(lvl);
      pill.classList.add('active');
    }
    rebuildFilteredView();
  });
}

function handleSearchUpdate() {
  searchQuery = searchInputEl.value;
  const { matcher, error } = compileSearchMatcher(searchQuery, useRegex);
  searchMatcher = matcher;
  if (error) {
    regexErrorEl.hidden = false;
    regexErrorEl.title = error;
  } else {
    regexErrorEl.hidden = true;
    regexErrorEl.title = '';
  }
  rebuildFilteredView();
}

searchInputEl.addEventListener('input', handleSearchUpdate);

searchInputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    jumpToMatch(e.shiftKey ? -1 : 1);
  }
});

btnRegex.addEventListener('click', () => {
  useRegex = !useRegex;
  btnRegex.classList.toggle('active', useRegex);
  handleSearchUpdate();
});

btnNextMatch.addEventListener('click', () => jumpToMatch(1));
btnPrevMatch.addEventListener('click', () => jumpToMatch(-1));

function init() {
  initRowPool();
  const initial = generator.generateInitialLogs(50000);
  appendBatch(initial);
  renderSparkline();
  generator.startStream(appendBatch);
}

init();
