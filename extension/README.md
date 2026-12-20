# Cuboid Check+ ADO Bridge (Vivaldi Extension `v1.0.43`)

Browser bridge connecting **Cuboid & Ratio Validation Check+** (`http://127.0.0.1:5050`) with **`https://ado.treed.ai/`** tabs inside **Vivaldi** (supports Tab Stacks, Workspaces, multiple windows, and MV3 service-worker sleep persistence via `chrome.storage.session`).

---

## Installation

1. Open a new tab in Vivaldi and go to **`vivaldi://extensions`**.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the **`extension/`** folder inside `cuboid-valid-check-plus`.
4. Return to **`http://127.0.0.1:5050`** and press **`F5`** — the header badge will turn green (**`ADO Bridge: Connected`**).

> **Updating:** Click **Reload (`↻`)** on this extension in `vivaldi://extensions`, then press **`F5`** on both `http://127.0.0.1:5050` and any already-open `https://ado.treed.ai/` tabs.

---

## Automated Workflows

1. **Open Sequence (`Open` / `Open File` in `SEQUENCE INFO`)**:
   - Lists existing `ado.treed.ai` tabs (including Vivaldi Tab Stacks) so you can focus/reload an open tab or choose **`+ Open in New Tab`**.
   - Enters `Package ID`, paginates to the exact `Sequence`, and opens the sequence at the target frame.
   - Configures the workspace automatically after load:
     - Opens **Settings** → applies ROI preset **`PJT64_Cuboid` (×2)** → sets **Follow selected object** to **Off**.
     - Maximizes the camera panel column.
     - Switches back to **Objects** and ensures **Worker Info** role is saved as **`Reviewer`**.
2. **Jump to Frame + ID (Click any `tracking_id` button)**:
   - Runs a live read-only Bridge pre-check (`GET /api/check_frame_object`) before switching tabs:
     - If the ID is missing at that frame, shows a local warning dialog with **`Stay Here`** or **`Jump to Fr<X> Only`**.
     - If present, reuses the first matching open tab (`package_id + sequence`, or manual tab by `sequence`) or opens a new tab, jumps to the target frame, exits single-camera focus view (`FRONT`/`REAR`/`LEFT`/`RIGHT`), turns **Follow selected object** **On**, and selects **`#<tracking_id>`** in the **Objects** list.

---

## Popup Controls (Grouped: `Editor & Creation`, `Camera & View`, `Workflow & HUD`, `Batch Preview (M)`, `360°`)

- **Editor & Creation** / **Camera & View** / **Workflow & HUD** / **Batch Preview (M)** *(enabled by default unless noted)*:
  - **One Mouse Cuboid Nudge Pad**: Active only while **Editor is ON** (`editUnlocked`) with 1 cuboid selected — 4 edge arrows + 2 front-corner yaw handles + slim micro-pad with `Z±`, `±90°`, **Pitch/Roll tilt (`T`/`G`/`Y`/`H`)**, angle step (`0.5°/1°/5°`), and move step.
  - **Smart Focus Selected Object**: One-shot zoom/focus without resetting camera & PCD views on toggle off, fixes native camera zoom/pan position drift, resolves live cuboid coordinates after moves (never snapping back to stale pre-move location), and resets held/zoomed state across frame changes.
  - **`B` + Left Click Create / 2D BBox / Review**: Hold `B` or Tap `B` + Left Click/Drag to create a 3D Cuboid (LiDAR), decoupled 2D BBox (camera in `2D BOX` mode, undoable with `Ctrl+Z`), or Review bbox (unlocks edit immediately).
  - **Floating Camera Magnifier**: Draggable floating icon — click to open the circular lens, drag over any camera tile to inspect, scroll to zoom (`1.5×–20×`), drag the rim edge to resize (`70–220px`), and click `×` on the upper-right rim to minimize.
  - **Double-Click Move / Resize + Reverse Delete**: Requires double-click at the same spot before moving/resizing a cuboid, 2D bbox, or review bbox; hides the native review box corner `×` and supports Left Click + `Shift`/`B` reverse delete across **Cuboid, 2D BBox, and Review BBox** when unlocked.
  - **Saved Height Filter**: Remembers and restores Height (`Z`) Range settings across frames.
  - **Smart Frame Selection**: Preserves selection across frames only when the same `tracking_id` exists.
  - **Keep Focus on Save**: Keeps the active cuboid focused after saving a frame.
  - **Simplify Edit HUD**: Compact floating overlay above the PCD viewport when the sidebar is collapsed (ID apply, missing-TO badges, Class/SubClass, Size, Camera TC/OC, merged top-right frame selector dropdown with filtered marks, mini Z-range slider, and opacity control).
  - **Show Object IDs on 3D PCD (Syncs with `I`)**: Displays crisp floating `tracking_id` badges above 3D LiDAR cuboids alongside Camera views, synced with ADO's `Show object ID (I)` and `Show selected box only (O)`.
  - **Compact 1-Line Scrollable Toast**: Constrains top-center notification toasts to 1 compact line with mouse-wheel vertical scrolling for overflow text.
  - **Smart Min Tracking ID**: Allocates the smallest unused `tracking_id` across the sequence on creation.
  - **Double Right-Click Preview (`M`)**: Double right-clicking opens Size Unify preview (`M`).
  - **Wheel & Arrow Size Adjuster (`L`/`W`/`H`)**: Hover & scroll or click `▲`/`▼` on `L`, `W`, `H` with configurable `Step` (default `0.01m`) in both the main right sidebar and Simplify Edit HUD.
  - **Box Select & Group Drag (LiDAR)**: Click the top-right `▭ Box` pill (or hold `Alt + Left Drag`) on 3D LiDAR to draw a marquee box, select multiple cuboids at once, and drag them together as a group.
  - **Size Unify (`M`) Undo** *(OFF by default)*: Opt-in batch rollback for multi-frame Size Unify (`M`) applies; captures snapshots strictly while active.
- **360° Camera Strip (Experimental)** *(OFF by default)*: Optional horizontal loop/strip camera layout toggleable from the popup.

---

## Directory Layout (`extension/`)

- **`manifest.json`**: MV3 manifest & permissions (`tabs`, `scripting`, `tabGroups`, `storage`).
- **`background.js`**: Sender-validated background orchestrator (Vivaldi stacks/windows, `chrome.storage.session` metadata, `open_sequence` / `jump_to_object`).
- **`popup.html` / `popup.js`**: Extension popup controls for **Make Features Better** and **360° Strip**.
- **`content-cvc.js`**: Allowlisted bridge (`ALLOWED_ACTIONS`) injected on `127.0.0.1:5050` / `localhost:5050`.
- **`ado-dom.js`**: Shared `ado.treed.ai` DOM selectors, EN/KO text matchers, refcounted jump locks, and UI helpers.
- **`ado-main-hook.js`**: MAIN-world React/Three/Bridge hook (with hot-reload cleanup via `AbortController`).
- **`ado-actions.js`**: Sequence opening, workspace setup, frame navigation, and object focus automation.
- **`ado-better.js` / `ado-simplify.js` / `ado-cam360.js`**: Interaction helpers, floating HUD, and optional 360° camera strip.
- **`content-ado.js`**: Message handler and scoped `MutationObserver` attached only to the sub-toolbar.
