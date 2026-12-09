# Cuboid Check+ ADO Bridge (Vivaldi Extension `v1.0.6`)

Extension trung gian giúp **Cuboid & Ratio Validation Check+** (`http://127.0.0.1:5050`) kết nối 2 chiều với các tab **`https://ado.treed.ai/`** trên **Vivaldi** (hỗ trợ cả **Tab Stacks / Workspaces / đa cửa sổ** và giữ trạng thái `package_id` khi MV3 service worker ngủ qua `chrome.storage.session`).

---

## Cài đặt lần đầu trên Vivaldi

1. Mở tab mới trên Vivaldi, truy cập: **`vivaldi://extensions`**
2. Bật **Developer mode** (góc trên bên phải).
3. Bấm **Load unpacked**, chọn đúng thư mục **`extension/`** nằm trong project `cuboid-valid-check-plus`.
4. Quay lại tab **`http://127.0.0.1:5050`** và bấm **`F5`** — góc trên sẽ hiện badge xanh **`ADO Bridge: Connected`**.

> **Khi có bản cập nhật mới:** Vào `vivaldi://extensions` bấm **Reload (`↻`)** trên thẻ extension này, sau đó bấm **`F5`** lại trang `http://127.0.0.1:5050` và các tab `https://ado.treed.ai/` đang mở sẵn.

---

## Các tính năng tự động

1. **Mở Sequence từ `SEQUENCE INFO` (`Open` / `Open File`)**:
   - Nếu **đã có** tab `ado.treed.ai` đang mở → liệt kê danh sách tab để chọn **mở đè / focus tab đó** (có cảnh báo + tuỳ chọn reload lại file hay không), hoặc chọn **`+ Open in New Tab`**.
   - Nếu **chưa có** tab nào → tự tạo tab mới, điền `Package ID`, tìm đúng `Sequence` (qua cả phân trang) và mở file.
   - Sau khi mở xong, tự động cấu hình workspace:
     - Mở **Settings** → bấm chọn ROI preset **`PJT64_Cuboid` (2 lần)**.
     - Tắt **`Follow selected object`**, kéo **cột Camera rộng tối đa**.
     - Chuyển qua tab **Objects** và đảm bảo vai trò **Worker Info** là **`Reviewer`** rồi **Save**.
2. **Bấm vào số trong cột `tracking_id` để nhảy tới Frame + ID**:
   - Tool tự kiểm tra live trên Bridge trước (`GET /api/check_frame_object`) xem ID còn tồn tại ở frame đó hay đã bị xoá:
     - Nếu **không tồn tại**: báo cảnh báo ngay tại tool kèm tuỳ chọn **`Jump to Fr<X> Only`** (chỉ nhảy tới đúng frame đó, không focus ID).
     - Nếu **tồn tại**: tự động lấy tab đầu tiên trùng `sequence + package_id` (hoặc tab mở tay trùng `sequence`), nếu chưa có thì mở tab mới → nhảy tới đúng Frame → thoát góc camera đơn lẻ (`FRONT`/`REAR`/`LEFT`/`RIGHT`) nếu đang bật → bật **`Follow selected object`** → chọn đúng **`#<tracking_id>`** ở tab **Objects**.

---

## Cấu trúc thư mục `extension/`

- **`manifest.json`**: Cấu hình MV3, quyền (`tabs`, `scripting`, `tabGroups`, `storage`).
- **`background.js`**: Service worker quản lý danh sách tab Vivaldi/Stack, lưu `openedMetaByTab` vào `chrome.storage.session`, điều phối mở sequence & nhảy frame/ID.
- **`content-cvc.js`**: Cầu nối có allowlist (`ALLOWED_ACTIONS`) chạy trên `http://127.0.0.1:5050` / `localhost:5050`.
- **`ado-dom.js`**: Tập trung toàn bộ DOM selectors, text EN/KO và helpers đọc trạng thái trên `https://ado.treed.ai/`.
- **`ado-actions.js`**: Logic mở sequence, setup ROI/Camera/Reviewer, nhảy frame & chọn object (có cache trạng thái Follow để tránh đổi tab Settings↔Objects dư thừa).
- **`content-ado.js`**: Lắng nghe message từ background và gắn `MutationObserver` chỉ theo dõi riêng thanh sub-toolbar để tiết kiệm CPU.
