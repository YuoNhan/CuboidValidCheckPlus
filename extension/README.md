# Cuboid Check+ ADO Bridge (Vivaldi Extension `v1.0.6`)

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

## Directory Layout (`extension/`)

- **`manifest.json`**: MV3 manifest & permissions (`tabs`, `scripting`, `tabGroups`, `storage`).
- **`background.js`**: Tab discovery (Vivaldi stacks/windows), `chrome.storage.session` metadata persistence, and orchestration for `open_sequence` / `jump_to_object`.
- **`content-cvc.js`**: Allowlisted bridge (`ALLOWED_ACTIONS`) injected on `127.0.0.1:5050` / `localhost:5050`.
- **`ado-dom.js`**: Centralized `ado.treed.ai` DOM selectors, EN/KO text matchers, pacing, and state readers.
- **`ado-actions.js`**: Sequence opening, workspace setup, frame navigation, and object focus automation (caches `Follow selected object` state to avoid redundant tab switches).
- **`content-ado.js`**: Message handler and scoped `MutationObserver` attached only to the sub-toolbar for minimal CPU overhead.
