# Cuboid & Ratio Validation Check+

Web tool kiểm tra chất lượng dữ liệu Cuboid 3D cho dự án **PJT64_Cuboid**, hỗ trợ **Dark/Light Mode**, **Load từ Server theo Task / Sequence / Package ID (Data Storage `.csv` / `.xlsx`)**, **Drag & Drop `.json`**, **Auto-Fix có kiểm soát**, và kết nối trực tiếp với **`https://ado.treed.ai/`** qua **Vivaldi Extension**.

> **Nguyên tắc an toàn Server / Bridge:** Ngoại trừ **Auto-Fix** (chỉ chạy khi người dùng bấm xác nhận và chỉ ghi đè tại chỗ file `ANNOTATION` đang tồn tại), toàn bộ luồng kiểm tra, tìm kiếm, kiểm tra tồn tại ID và Data Storage đều **chỉ dùng `GET`**, tuyệt đối không tự ý tạo/xoá thư mục hay sửa dữ liệu trên server. Mọi thao tác chỉnh sửa bảng Data Storage chỉ ghi trong thư mục cục bộ `DataStorage/` của project.

---

## ⚠️ Lưu ý QUAN TRỌNG trước khi chạy trên Windows 11 (máy mới)

Trên một số máy Windows 11, file `.bat` / môi trường `.venv` vừa tải về có thể bị hệ thống chặn thực thi. Trước khi chạy lần đầu, hãy kiểm tra 3 mục sau:

1. **Tắt Smart App Control (Windows 11)** *(nguyên nhân hay gặp nhất khi bị chặn chạy script/app local)*:
   - Mở **Start** → tìm **`Smart App Control`** (hoặc vào **Windows Security** → **App & browser control** → **Smart App Control settings**).
   - Chuyển từ **Evaluation / On** sang **Off**.
   - *Lưu ý:* Theo cơ chế của Windows 11, khi đã tắt Smart App Control sang **Off**, bạn sẽ không bật lại được nếu không reset Windows.
2. **Nếu hiện popup xanh "Windows protected your PC" (SmartScreen)** khi mở `run_server.bat`:
   - Bấm **`More info`** → **`Run anyway`**.
3. **Nếu tải source code dưới dạng file `.zip` trên trình duyệt:**
   - **Trước khi giải nén**, chuột phải vào file `.zip` → **`Properties`** → tick chọn **`Unblock`** → **OK**.
   - Nếu lỡ giải nén trước khi Unblock, mở PowerShell tại thư mục project và chạy:
     ```powershell
     Get-ChildItem -Recurse | Unblock-File
     ```

---

## 1. Hướng dẫn cài đặt & chạy Tool (Setup)

### Yêu cầu
- **Python 3.10+** (khi cài nhớ tick chọn **`Add python.exe to PATH`**).
- Trình duyệt **Vivaldi** (khuyến nghị để dùng Extension giả lập thao tác với `https://ado.treed.ai/`).

### Các bước chạy
1. Double-click **`run_server.bat`** (Windows) hoặc chạy **`./run_server.sh`** (Linux/macOS).
   - Lần đầu tiên chạy, `venv_python.bat` sẽ tự tạo môi trường ảo `.venv` và cài các thư viện trong `requirements.txt`.
   - Nếu chưa có thông tin đăng nhập trong `.env`, cửa sổ terminal sẽ hỏi **Bridge ID / PASSWORD** và lưu tự động vào `.env`.
2. Trình duyệt sẽ tự mở tại **<http://127.0.0.1:5050>**.
3. Nạp dữ liệu kiểm tra theo 1 trong 2 cách:
   - **Load from Server (`Task` / `Sequence`)**: Kéo thả hoặc bấm vào ô **`Drag & Drop or Upload .csv / .xlsx`** (góc trên bên phải, ví dụ file `INS_PJT64_Cuboid_Outsource.xlsx` / `.csv`) → tìm **Task** hoặc search ngược **Sequence** → chọn và bấm **Apply**.
   - **Drag & Drop `.json`**: Kéo thả trực tiếp 1 hoặc nhiều file raw `.json` vào vùng **Sequence Info** → tool tự động chạy kiểm tra.

---

## 2. Hướng dẫn cài đặt & cập nhật Vivaldi Extension

Extension nằm sẵn trong thư mục `extension/` của project giúp mở file tự động trên `https://ado.treed.ai/` và bấm `tracking_id` để nhảy thẳng sang đúng Frame + Object.

### Cài đặt lần đầu
1. Mở một tab mới trên Vivaldi, nhập địa chỉ: **`vivaldi://extensions`**
2. Bật công tắc **Developer mode** (góc trên bên phải).
3. Bấm **Load unpacked** → chọn đúng thư mục **`extension/`** bên trong thư mục `cuboid-valid-check-plus`.
4. Quay lại tab **`http://127.0.0.1:5050`** và bấm **`F5`** — badge trên góc phải sẽ chuyển màu xanh **`ADO Bridge: Connected`**.

### Khi cập nhật code mới
1. Vào **`vivaldi://extensions`** → bấm nút **Reload (`↻`)** trên thẻ **Cuboid Check+ ADO Bridge (Vivaldi)**.
2. Bấm **`F5`** tải lại trang **`http://127.0.0.1:5050`** và **`F5`** các tab **`https://ado.treed.ai/`** đang mở sẵn.

---

## 3. Các nhóm tính năng chính

- **New Interface (mặc định)**:
  1. **Cuboid & Occlusion Check Errors**: `empty_json`, `set_not_changed`, `oc_null`, `tc_null`, `inside_ego_mask`, `outside_roi`, `invalid_category/subclass` + lỗi occlusion ẩn vật thể (kèm **Auto-Fix `tc_null`**).
  2. **Ratio / Class Check Errors**: Kiểm tra sai ngưỡng kích thước (`config/dimension_ranges.yaml`) và không đồng bộ kích thước cùng ID qua các frame (`size_sync`); tự gộp thành `ratio_class+size_sync` khi cùng 1 ID dính cả 2 lỗi.
  3. **Tracking / Attribute Check Errors**: Phát hiện đổi class giữa chừng (`class_change`), mất ID gián đoạn (`id_missing`), và tụt ID bất thường trên frame (`id_drop`).
  4. **Heading Rule Check Errors**: Kiểm tra quy ước hướng `Alt+1/2/3` & `Hybrid Square` cho `Parking Obstacle` / `Pillar` (`heading_rule`, `pillar_heading`) và xe quay đầu ~180° bất thường (`vehicle_yaw_flip`) + **Auto-Fix Heading**.
  5. **PO Dim Check Errors**: Kiểm tra đồng bộ kích thước vật cản bãi đỗ xe (`po_dim`).
- **Click nút `tracking_id` để nhảy sang `ado.treed.ai`**:
  - Tự kiểm tra live trước trên Bridge xem ID còn tồn tại ở frame đó không (`GET /api/check_frame_object`); nếu đã bị xoá/lệch sẽ cảnh báo ngay tại tool kèm tuỳ chọn **Jump to Fr<X> Only**.
  - Tự chọn tab đang mở trùng `sequence` + `package_id` (hoặc tạo tab mới nếu chưa có), nhảy tới đúng Frame, tắt phóng to góc đơn (`FRONT`/`REAR`/`LEFT`/`RIGHT`), bật **Follow selected object**, và chọn đúng `#ID` trong tab Objects.
- **Open File tự động Setup Workspace**:
  - Tự điền `Package ID` + mở `Sequence` → chọn ROI preset **`PJT64_Cuboid` (x2)** → tắt Follow selected object → kéo cột Camera rộng tối đa → chuyển qua tab **Objects** → đặt Worker Info là **Reviewer** và **Save**.
- **Old Interface**: Giữ nguyên cấu trúc và thông báo chuẩn của `ProjectCuboidOrg` (kèm vùng load `.json` và nút quay lại New Interface).
- **Data Storage**: Lưu lịch sử file `.csv`/`.xlsx` trong `DataStorage/`, chỉ kích hoạt 1 file mới nhất, hỗ trợ chuyển lại file cũ và thêm/sửa/xoá Task kèm Audit Log cục bộ.

---

## 4. Cấu trúc Project & Self-Check

```text
cuboid-valid-check-plus/
├─ cuboidcheck/
│  ├─ server.py           # Flask app, security headers/CSP, TTL cache & API routes
│  ├─ bridge.py           # Bridge API client (timeout, retry, payload guard)
│  ├─ pipeline.py         # Orchestrator chạy kiểm tra in-memory
│  ├─ ado_rows.py         # Chuẩn hoá dòng & gộp ratio_class+size_sync
│  ├─ datastorage.py      # Parse .csv/.xlsx, index sequence, audit log cục bộ
│  └─ checks/
│     ├─ common.py        # Helpers dùng chung (resolve_class, qrot, format_compact_float...)
│     ├─ validation.py    # Cuboid & 2D projection checks
│     ├─ ratio.py         # Dimension range & cross-frame size_sync
│     ├─ same_object.py   # PO dim consistency
│     ├─ occlusion.py     # Camera raycast occlusion check
│     ├─ roi.py           # PJT64_Cuboid 2D LiDAR ROI wall metrics
│     ├─ tracking.py      # class_change, id_missing, abnormal id_drop
│     ├─ heading.py       # Parking Obstacle, Pillar & Vehicle yaw-flip rules
│     ├─ tracking_attr.py # Facade tương thích ngược
│     └─ autofix.py       # Module duy nhất được ghi đè annotation khi confirm Auto-Fix
├─ web/
│  ├─ index.html, style.css
│  └─ js/                 # Tách module gọn: boot.js + 01-state .. 07-init
├─ extension/             # Vivaldi Extension (v1.0.6): background, ado-dom, ado-actions...
├─ config/                # dimension_ranges.yaml & package_uuid_map.csv
└─ DataStorage/           # Lưu trữ cục bộ các file CSV/XLSX & logs người dùng upload
```

Để kiểm tra nhanh toàn bộ hệ thống (AST audit, import, pipeline E2E mock, bảo mật Flask và contract Extension/Web) sau khi chỉnh sửa code:

```powershell
.\.venv\Scripts\python.exe -m cuboidcheck.self_check
```
