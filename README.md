# LogStream 50K (Lite) — Zero-Jank Virtualized Terminal

A high-performance browser log inspector built strictly in **Vanilla HTML5, CSS3, and ES6+ JavaScript** that loads **50,000 initial server logs** and streams **25 live logs/second** smoothly while strictly capping `.log-row` DOM nodes at **60**.

## Features

- **Windowed Virtualization & Hard 60-Node DOM Pool (`js/app.js`, `styles.css`)**:
  - Pre-allocates a fixed pool of `MAX_DOM_NODES = 60` `.log-row` elements inside `#log-window` (`will-change: transform`) over a full-height `#log-spacer` (`filteredLogs.length * 28px`).
  - Batches scroll and stream renders with `requestAnimationFrame` (`scheduleRender()`).
  - Prevents XSS by rendering all log fields via `textContent` and `document.createTextNode` / `<mark>` (`renderSafeMessage()`), never `innerHTML`.
- **Sticky Auto-Scroll & Stream Controls**:
  - Automatically pins to the bottom as new logs arrive, pauses immediately when the user scrolls upward, and displays a floating **↓ Jump to Latest** button (`#btn-jump-latest`).
  - Includes a **Pause / Resume Stream** button (`#btn-stream-toggle`) and a live stats bar (**Total Logs**, **Filtered**, **DOM Nodes**, plus a **Canvas Error-Rate Sparkline**).
- **Live Filtering, Keyword/Regex Search & Jump-to-Match**:
  - Toggleable severity pills (`INFO`, `WARN`, `ERROR`, `DEBUG`) applied to both historical and incoming streaming logs.
  - Live keyword search with optional **Regex (`.*`)** mode, invalid-regex error handling, match counter, and **▲ Prev** / **▼ Next** (`Enter` / `Shift+Enter`) navigation.

## Demo Screenshots & Screen Recordings

https://github.com/user-attachments/assets/fa5533fd-fd0f-4251-aae1-2be8a1774acb

https://github.com/user-attachments/assets/f38f7d73-c570-4785-952d-43134f80b95c

https://github.com/user-attachments/assets/cdae5017-5897-45c7-b25e-7390d8030b7f

<img width="1792" height="1120" alt="CHALLENGE_4_SCREENSHOT" src="https://github.com/user-attachments/assets/50cf282b-28dd-49df-a856-96dc20e6f278" />

## Running Locally

Open `index.html` directly in your browser, or serve the repository root over HTTP:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000/`.

## Project Structure

```text
.
├── index.html          # Terminal layout, stats bar, filter/search toolbar, virtual viewport
├── styles.css          # Dark-mode monospace theme, fixed 28px row height, will-change: transform
├── README.md           # Documentation & architecture Q&A
└── js/
    ├── generator.js    # Generates 50,000 initial logs & streams 25 logs/sec (5 every 200ms)
    └── app.js          # 60-node DOM pool virtualizer, sticky auto-scroll, filtering, search
```

---

## Architecture Q&A

### Question 01
> *Show me how you update `.log-row` elements on scroll. Are you reusing a fixed pool of nodes or re-rendering the visible slice, and how do you guarantee it never goes above 60 nodes even if I zoom out?*

We **reuse a fixed pool of 60 `.log-row` DOM nodes** (`rowPool`), created once at startup in `initRowPool()` inside `js/app.js`:

1. **Fixed Pool Creation (`initRowPool`)**:
   - On initialization, `initRowPool()` creates `MAX_DOM_NODES = 60` `.log-row` elements (each containing cached references `{ row, idxSpan, tsSpan, lvlSpan, svcSpan, msgSpan }`) and appends them once to `#log-window`.
   - No `.log-row` elements are ever created or destroyed during scrolling or streaming.
2. **Updating on Scroll (`renderVirtualWindow`)**:
   - `getVisibleRange(viewportEl.scrollTop, viewportEl.clientHeight, ROW_HEIGHT, total, OVERSCAN)` computes `{ start, end, offsetY }`.
   - `#log-window` is positioned with `windowEl.style.transform = \`translateY(\${offsetY}px)\``.
   - The loop iterates `i = 0 .. 59` over `rowPool`: if `i >= end - start`, `slot.row.hidden = true`; otherwise `slot.row.hidden = false` and its `textContent` and `lvlSpan.className` are updated in-place for `filteredLogs[start + i]`.
3. **Guaranteeing `<= 60` Nodes Even When Zoomed Out**:
   - Inside `getVisibleRange(...)`:
     ```js
     const rawCount = Math.ceil(viewportHeight / rowHeight) + overscan * 2;
     const clampedCount = Math.min(MAX_DOM_NODES, Math.max(1, rawCount));
     ```
   - Even if the user zooms out to 25% (making `viewportHeight / rowHeight` exceed 60), `clampedCount` is clamped to `MAX_DOM_NODES` (`60`), and `rowPool` itself only ever contains 60 `.log-row` elements. Therefore, `document.querySelectorAll('.log-row').length` is strictly `<= 60` at all times.

---

### Question 02
> *While 25 new logs are coming in every second, how does your code know the difference between me scrolling up and your own auto-scroll? Also, how does "Next Match" figure out the exact `scrollTop` when a level filter is turned on?*

**1. Distinguishing User Scroll-Up from Programmatic Auto-Scroll:**
In `js/app.js`, `scrollToBottomProgrammatic()` sets two guard variables right before mutating `viewportEl.scrollTop`:
```js
isProgrammaticScroll = true;
expectedScrollTop = maxTop;
viewportEl.scrollTop = maxTop;
lastUserScrollTop = maxTop;
requestAnimationFrame(() => {
  isProgrammaticScroll = false;
});
```
In the `viewportEl` `'scroll'` listener:
- If `isProgrammaticScroll && Math.abs(viewportEl.scrollTop - expectedScrollTop) <= 4`, the event is recognized as our own auto-scroll and ignored.
- Otherwise, the scroll came from the user. If `viewportEl.scrollTop < lastUserScrollTop - 2` or `distanceFromBottom > 24`, `autoScroll` is immediately set to `false` and `#btn-jump-latest` is shown. Scrolling back within `8px` of the bottom (or clicking **Jump to Latest**) re-enables `autoScroll = true`.

**2. Computing Exact `scrollTop` for "Next Match" with Active Level Filters:**
When level filters or search queries change (`rebuildFilteredView()`), or when new logs stream in (`appendBatch()`), `filteredLogs` stores only the entries matching `activeLevels`, and `matchPositions` stores the **indices within `filteredLogs`** (not `allLogs`) that match `searchMatcher`.

In `jumpToMatch(delta)`:
```js
const targetFilteredIdx = matchPositions[activeMatchCursor];
const targetTop = Math.max(
  0,
  targetFilteredIdx * ROW_HEIGHT - viewportEl.clientHeight / 2 + ROW_HEIGHT / 2
);
```
Because the virtual spacer height and row offsets are calculated directly over `filteredLogs` (`filteredLogs.length * ROW_HEIGHT`), multiplying `targetFilteredIdx * ROW_HEIGHT` (centered in `viewportEl.clientHeight`) jumps directly to the exact filtered row regardless of how many rows were hidden by the level filter.
