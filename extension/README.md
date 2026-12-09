# Cuboid Check+ ADO Bridge (Vivaldi Extension)

Extension trung gian giúp **Cuboid & Ratio Validation Check+** (`http://127.0.0.1:5050`) kết nối 2 chiều với các tab **`https://ado.treed.ai/`** trên **Vivaldi** (bao gồm cả **Tab Stacks / Workspaces / tab ngủ đông**).

## Cài đặt 1 lần trên Vivaldi

1. Mở tab mới trên Vivaldi, truy cập: `vivaldi://extensions`
2. Bật **Developer mode** (góc trên bên phải).
3. Bấm **Load unpacked**, chọn đúng thư mục `extension/` nằm trong project `cuboid-valid-check-plus`.
4. Quay lại tab `http://127.0.0.1:5050` và bấm **`F5`** — góc trên sẽ hiện **`ADO Bridge: Connected`**.

## Cách hoạt động
- Bấm nút **`Open`** trên một dòng trong **`SEQUENCE INFO`**:
  - Nếu **đã có** tab `ado.treed.ai` đang mở (kể cả trong Vivaldi Tab Stack hoặc cửa sổ khác) → hiện danh sách các tab đang mở để bạn chọn **mở đè / focus tab đó**, hoặc chọn **`+ Open in New Tab`**.
  - Nếu **chưa có** tab `ado.treed.ai` nào → tự tạo tab mới và điền `Pack_ID` + chọn đúng `sequence` + mở luôn.
- Cột **`STATUS`** sẽ tự động gắn badge **`Open`** cho sequence đang mở bên `ado.treed.ai`.
