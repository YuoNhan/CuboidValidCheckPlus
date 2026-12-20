# Cuboid & Ratio Validation Check+

A local 3D cuboid validation web tool for **PJT64_Cuboid**, featuring a unified **New Interface**, **Data Storage** (`.csv` / `.xlsx` Task & Package ID management), **Drag & Drop `.json`** checking, controlled **Auto-Fix**, an unmodified **Old Interface**, and direct **Vivaldi Extension** integration with **`https://ado.treed.ai/`**.

> **Bridge Safety Invariant:** Except for user-confirmed **Auto-Fix** actions (`POST /api/fix_heading` and `POST /api/fix_tc_null`, which only update existing `ANNOTATION` JSON payloads in place) and the optional **`Size Unify (M) Undo`** extension feature (**OFF** by default), every validation check, search, live object lookup, and Data Storage operation uses **read-only `GET` requests**. Local Data Storage edits write strictly inside `DataStorage/`.

---

## Windows 11 Pre-Flight Notes (Important on New Machines)

Windows 11 security features may block freshly downloaded scripts, `.venv` binaries, or `.zip` archives on first launch. Complete these checks before running the tool on a new PC:

1. **Disable Smart App Control (Windows 11)** *(most common cause of blocked local scripts/binaries)*:
   - Open **Start** → search **`Smart App Control`** (or go to **Windows Security** → **App & browser control** → **Smart App Control settings**).
   - Switch from **Evaluation** / **On** to **Off**.
   - *Note:* Per Windows 11 policy, turning Smart App Control **Off** is permanent unless Windows is reset.
2. **Bypass Windows SmartScreen** *(if `"Windows protected your PC"` appears on `run_server.bat`)*:
   - Click **`More info`** → **`Run anyway`**.
3. **Unblock Downloaded `.zip` Archives** *(Mark-of-the-Web)*:
   - Before extracting a `.zip` download, right-click the archive → **`Properties`** → check **`Unblock`** → **OK**.
   - If already extracted, open PowerShell in the project root and run:
     ```powershell
     Get-ChildItem -Recurse | Unblock-File
     ```

---

## Setup & Usage

### Prerequisites
- **Python 3.10+** (ensure **`Add python.exe to PATH`** is checked during installation on Windows).
- **Vivaldi Browser** (required for the bundled ADO Bridge extension).

### Running the Server
1. Double-click **`run_server.bat`** on Windows (or run **`./run_server.sh`** on Linux/macOS).
   - On first launch, `venv_python.bat` creates `.venv` and installs `requirements.txt`.
   - If Bridge credentials are missing or invalid in `.env`, the console prompts for **Bridge ID / PASSWORD** and stores them in `.env`.
2. Your browser opens automatically at **<http://127.0.0.1:5050>**.
3. Load sequences via either method:
   - **Load from Server (`Task` / `Sequence`)**: Drag and drop (or click) **`Drag & Drop or Upload .csv / .xlsx`** (top right, e.g. `INS_PJT64_Cuboid_Outsource.xlsx` / `.csv`), search by **Task** or reverse-search by **Sequence**, then click **Apply**.
   - **Drag & Drop `.json`**: Drop raw sequence `.json` file(s) directly onto **Sequence Info** to run validation automatically.

---

## Vivaldi Extension Setup (`extension/`)

The bundled extension automates opening sequences on `https://ado.treed.ai/` and jumping directly to offending frames and tracking IDs.

### First-Time Installation
1. Open a new Vivaldi tab and navigate to **`vivaldi://extensions`**.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the **`extension/`** directory inside `cuboid-valid-check-plus`.
4. Return to **`http://127.0.0.1:5050`** and press **`F5`** — the header badge will show **`ADO Bridge: Connected`**.

### Updating After Code Changes
1. Go to **`vivaldi://extensions`** and click **Reload (`↻`)** on **Cuboid Check+ ADO Bridge (Vivaldi)**.
2. Press **`F5`** on **`http://127.0.0.1:5050`** and any open **`https://ado.treed.ai/`** tabs.

---

## Key Features

- **New Interface** *(default view, per-sequence workspace & filters)*:
  1. **Cuboid & Occlusion Check Errors**: `empty_json`, `set_not_changed`, `oc_null`, `tc_null`, `inside_ego_mask`, `outside_roi`, `invalid_category/subclass`, and raycast occlusion errors (with **Auto-Fix `tc_null`**).
  2. **Ratio / Class Check Errors**: Out-of-bounds dimensions (`config/dimension_ranges.yaml`) and cross-frame dimension mismatches (`size_sync`); automatically merged into `ratio_class+size_sync` when the same tracking ID has both errors.
  3. **Tracking / Attribute Check Errors**: Mid-sequence class changes (`class_change`), intermittent ID gaps (`id_missing`), and abnormal per-frame ID drops (`id_drop`).
  4. **Heading Rule Check Errors**: `Alt+1/2/3` & Hybrid Square heading rules for `Parking Obstacle` / `Pillar` (`heading_rule`, `pillar_heading`) plus sudden ~180° vehicle flips (`vehicle_yaw_flip`), with **Auto-Fix Heading**.
  5. **PO Dim Check Errors**: Cross-sequence dimension consistency checks for parking obstacles (`po_dim`).
- **Click-to-Jump `tracking_id` Buttons**:
  - Clicking any ID button runs a live read-only Bridge check (`GET /api/check_frame_object`) before switching tabs.
  - If the ID no longer exists at that frame, a local warning dialog offers **`Stay Here`** or **`Jump to Fr<X> Only`**.
  - Otherwise, focuses the first matching open tab (by `package_id + sequence`, or manual tab by `sequence`) or opens a new tab, jumps to the target frame, exits single-camera lock (`FRONT`/`REAR`/`LEFT`/`RIGHT`), enables **Follow selected object**, and selects `#<tracking_id>`.
- **Automated `Open` / Workspace Setup**: Opens Package ID + Sequence on `ado.treed.ai`, applies ROI preset **`PJT64_Cuboid` (×2)**, turns Follow Off, maximizes the camera column, switches to **Objects**, and ensures **Worker Info** is saved as **Reviewer**.
- **Make Features Better & Simplify Edit (`extension/` `v1.0.43`)**:
  - **Smart Focus Selected Object** (plus native zoom drift, same-object re-click zoom reset guard, & live post-move Focus target fix across frames), **Show Object IDs on 3D PCD (Syncs with `I`)**, **Smart Frame Selection**, **Keep Focus on Save**, and **Compact 1-Line Scrollable Toast**.
  - **`B` + Left Click Create / 2D BBox / Review**, **Floating Camera Magnifier** (draggable icon + expandable rim-resizable lens with wheel zoom), **Double-Click Move/Resize + Reverse Delete**, **Smart Min Tracking ID**, **Double Right-Click Preview (`M`)**, **Wheel & Arrow Size Adjuster (`L/W/H` + Step)**, and **3D LiDAR Box Select & Group Drag**.
  - **Saved Height Filter** (`Z` range persistence across frames) and compact **Simplify Edit** floating HUD (ID/Class/Size/TC-OC, merged top-right native frame selector dropdown with filtered-frame badges, mini Z-range slider, opacity slider).
  - Optional **`Size Unify (M) Undo`** (disabled by default) and **`360° Camera Strip`** (experimental, disabled by default) inside the extension popup.
- **Old Interface**: Preserves the original `ProjectCuboidOrg` tables, messages, statistics, and CSV filenames alongside a raw `.json` drop zone.
- **Data Storage**: Stores uploaded `.csv`/`.xlsx` sheets in `DataStorage/`, keeps only one active sheet at a time, and supports adding/editing/deleting tasks with local audit logging.

---

## Project Structure & Self-Check

```text
cuboid-valid-check-plus/
├─ cuboidcheck/
│  ├─ server.py           # Flask server, localhost Host/CSP guards, TTL cache & API routes
│  ├─ bridge.py           # Bridge API client (timeouts, retries, payload validation)
│  ├─ pipeline.py         # In-memory validation orchestrator
│  ├─ ado_rows.py         # ADO row formatting & ratio_class+size_sync merging
│  ├─ datastorage.py      # CSV/XLSX parsing, sequence indexing & local audit logs
│  ├─ self_check.py       # Full-stack static AST, E2E pipeline, security & contract test suite
│  └─ checks/
│     ├─ common.py        # Shared helpers (resolve_class, qrot, format_compact_float)
│     ├─ validation.py    # Cuboid & 2D projection checks
│     ├─ ratio.py         # Dimension bounds & cross-frame size_sync
│     ├─ same_object.py   # PO dim consistency checks
│     ├─ occlusion.py     # Camera raycast occlusion checks
│     ├─ roi.py           # PJT64_Cuboid 2D LiDAR ROI wall metrics
│     ├─ tracking.py      # class_change, id_missing & abnormal id_drop
│     ├─ heading.py       # Parking Obstacle, Pillar & Vehicle yaw-flip rules
│     ├─ tracking_attr.py # Backward-compatible facade
│     └─ autofix.py       # Sole module authorized to write user-confirmed Auto-Fix updates
├─ web/
│  ├─ index.html, style.css
│  └─ js/                 # Modular frontend: boot.js + 01-state.js .. 07-init.js
├─ extension/             # Vivaldi Extension (v1.0.43): background, ado-dom, ado-actions, ...
├─ config/                # dimension_ranges.yaml & package_uuid_map.csv
└─ DataStorage/           # Local storage for uploaded CSV/XLSX files & edit logs
```

Run the built-in full-stack verification suite anytime after code edits:

```powershell
.\.venv\Scripts\python.exe -m cuboidcheck.self_check
```
