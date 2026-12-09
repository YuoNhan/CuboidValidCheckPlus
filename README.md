# Cuboid Validation Web Tool Plus

English-localized Cuboid inspection web tool featuring **Dark Mode** and **Drag & Drop Raw `.json` Sequence Checking** (while retaining optional Package ID input).

Drop one or more raw sequence `.json` files (such as `20260920_062917_00.json`) or enter Bridge Package ID(s) to validate annotations and export an **ADO-ready CSV** error report.

## Checks

| Page | Purpose |
|---|---|
| Cuboid Check | Empty frames (`empty_json`), unchanged consecutive frames (`set_not_changed`), missing `occlusion`/`truncation` (`oc_null`, `tc_null`), ego mask & category/subclass checks |
| Ratio/Class Check | Objects with `width`, `height`, or `length` outside `config/dimension_ranges.yaml` bounds |
| PO Dim Check | Parking obstacles of the same `sub_class` within a sequence having inconsistent dimensions (1 row per `sequence × sub_class`, `frame` = first offending frame, `tracking_id` empty for ADO PO dim batch grouping) |
| Occlusion | Objects with `occlusion` value set too low while heavily hidden by another solid object |

## Output CSV Format (for ADO Open)

```
package_id,package,sequence,frame,tracking_id,error_type,message,camera
76ec74e2-00cf-41be-837d-096ba060de19,Cuboid_D006,20260716_014749_01,7,,po_dim,[STOPPER] sizes are not the same in this sequence,
```

- **1 row = 1 object** (`package` · `sequence` · `frame` · `tracking_id`), deduplicated. (PO dim exception: 1 row per `sequence × sub_class`.)
  Multiple errors on the same object are merged into one row — `error_type` joined with `+`, `message` with ` · `, and `camera` with `,`.
- Frame-level errors without an object (`empty_json`, `set_not_changed`) leave `tracking_id` empty.
- `frame` is 1-based (annotation filename prefix + 1).
- `camera` is populated for camera-specific errors (`oc_null`, `tc_null`, `inside_ego_mask`, and occluded cameras in Occlusion check).

## Setup & Usage

1. Requires Python 3.10+ (with "Add python.exe to PATH" checked on Windows).
2. Double-click `run_server.bat` (or run `./run_server.sh` on Linux/macOS).
   - On first run, `venv_python.bat` uses an existing valid `.venv` (or creates a new `.venv` and installs `requirements.txt`).
   - If `.env` credentials are missing or invalid, the console prompts for **Bridge ID / PASSWORD** and saves them to `.env`.
3. Browser opens automatically at <http://127.0.0.1:5050>.
4. Drag & drop raw sequence `.json` file(s) to run validation automatically, switch between loaded sequences, and click **Download CSV** to open in ADO.
