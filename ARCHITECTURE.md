# Kiến trúc Zupirus Finance

Zupirus Finance phục vụ dashboard tài chính trên trình duyệt. Ba chế độ chính là Thị trường, Lịch kinh tế và Bản đồ. Trợ lý AI nhận dữ liệu đã được chọn ở máy chủ và gọi nhà cung cấp mô hình đã cấu hình.

## 1. Luồng dữ liệu

```mermaid
flowchart LR
  sources["Nguồn dữ liệu"] --> workers["Relay và tác vụ nạp dữ liệu"]
  workers --> redis["Redis"]
  redis --> api["API tài chính"]
  api --> web["Dashboard web"]
  api --> llm["Nhà cung cấp AI"]
  llm --> api
```

- Tác vụ nền thu thập và ghi dữ liệu vào Redis. API của dashboard đọc dữ liệu theo yêu cầu.
- [Danh mục nguồn dữ liệu](shared/source-attribution-manifest.json) ghi nhà cung cấp, ghi công và vị trí tham chiếu trong mã. `npm run sources:check` so sánh danh mục với mã hiện tại. Khi một nguồn đã bỏ được xác minh, dùng `npm run sources:generate -- --retire HOST` để cập nhật danh mục và giữ ghi công lịch sử.
- `GET /api/market-pulse` cung cấp bảng giá và lịch kinh tế. Từng báo giá có nguồn và thời điểm quan sát khi nguồn cung cấp. Trạng thái lịch riêng giúp phân biệt lỗi nguồn với một lịch đã tải nhưng trống.
- `POST /api/zupirus-ai-chat` ghép câu hỏi với dữ liệu thị trường mà máy chủ đọc được. Máy chủ giữ khóa nhà cung cấp và trả về trạng thái của dữ liệu đi kèm.

## 2. Mô hình triển khai

| Môi trường | Thành phần |
|---|---|
| Phát triển | Vite phục vụ dashboard và chuyển các đường dẫn API được hỗ trợ tới handler cục bộ |
| Web trên Vercel | `npm run build:finance` sinh `dist`. Vercel phục vụ giao diện và các handler API |
| Tự triển khai | Docker Compose chạy Nginx, máy chủ Node.js, Redis, Redis REST và relay |
| Tác vụ nền được quản lý | Railway có thể chạy relay và seeder. Workflow kiểm tra registry trong kho và chỉ đồng bộ từ xa khi đủ cấu hình kết nối |

Hướng dẫn Docker nằm trong [SELF_HOSTING.md](SELF_HOSTING.md). Node.js sidecar được đóng gói trong ảnh Docker và hiện nằm ở `src-tauri/sidecar/`.

## 3. Giao diện

`src/main.ts` khởi tạo ứng dụng. `src/App.ts` phối hợp các vùng giao diện. `src/components/MarketPulseBar.ts` hiển thị thị trường và lịch. `src/components/ZupirusAiChatWidget.ts` quản lý khu vực chat. Các bảng, lớp bản đồ, cài đặt và dữ liệu hiển thị được cấu hình trong `src/config/`. MapLibre GL và deck.gl phục vụ các lớp bản đồ.

## 4. API và hợp đồng dữ liệu

`api/` chứa handler HTTP; `server/` chứa logic máy chủ và các dịch vụ RPC. Mã RPC sinh từ `proto/` nằm trong `src/generated/`. Quy trình sửa hợp đồng và sinh lại mã nằm trong [CONTRIBUTING.md](CONTRIBUTING.md#working-with-sebuf-rpc-framework).

- `scripts/ais-relay.cjs` và các seeder trong `scripts/` phụ trách ghi dữ liệu nền.
- `/api/sidecar-health` xác nhận dịch vụ Node.js của bản Docker đang phản hồi. Mức độ sẵn sàng của dữ liệu phụ thuộc nguồn và cache.
- `middleware.ts` và `vercel.json` quản lý các đường dẫn và phản hồi trên bản Vercel. Cấu hình Nginx của ảnh tự triển khai nằm trong `docker/`.
- Docker Compose cập nhật lịch kinh tế và tỷ giá tham chiếu ECB sau khi Redis REST khởi động. Khi có `FRED_API_KEY`, tác vụ cũng nạp dữ liệu FRED, gồm US10Y và VIX. Tác vụ chạy mỗi 12 giờ và thử lại sau 15 phút nếu gặp lỗi.
- Vercel không khai báo cron cho bộ cập nhật lịch. Nếu dùng Redis trên cloud, cần kiểm tra lịch chạy và kết quả ghi của bộ cập nhật trên hạ tầng triển khai thực tế.
- `/build-hash.txt` trả mã commit của bản web khi mã đó được cung cấp lúc build. CI kiểm tra giá trị này trong bản Finance và trong ảnh Docker.
- Bản phát hành web gồm dashboard, trang nhúng và trang kiểm tra tin. Manifest và tài nguyên của plugin MCP cũ đã được gỡ khỏi bản phát hành.

## 5. Kiểm thử

| Lệnh | Phạm vi |
|---|---|
| `npm run typecheck` | TypeScript phía trình duyệt |
| `npm run typecheck:api` | TypeScript của API |
| `npm run test:unit` | Các bài kiểm thử Vitest đang được CI chạy |
| `npm run test:sidecar` | API, sidecar Docker và relay |
| `npm run test:e2e:finance` | Dashboard trong Chromium với dữ liệu giả lập |
| `npm run lint:md` | Tài liệu Markdown |
| `npm run sources:check` | Danh mục nguồn dữ liệu khớp với mã nguồn |

## 6. CI/CD

| Workflow | Việc kiểm tra |
|---|---|
| `finance-web.yml` | Typecheck, kiểm thử API trọng điểm, build Finance và Playwright |
| `test.yml` | Unit, sidecar, relay, consumer prices và bundle handler Docker |
| `lint-code.yml`, `typecheck.yml`, `security-audit.yml` | Lint, hợp đồng, kiểu dữ liệu, danh mục nguồn và kiểm tra phụ thuộc |
| `deploy-gate.yml` | Tổng hợp các kiểm tra bắt buộc theo commit |
| `docker-publish-self-hosted.yml` | Build các ảnh Docker và thử các đường dẫn web trong container |
| `open-data-chokepoints.yml` | Tạo và lưu bản chụp trạng thái các eo biển |
| `railway-registry-sync.yml` | Kiểm tra registry. Đồng bộ trực tiếp cần dự án Railway, quyền truy cập và danh sách dịch vụ trỏ về repo này |

## 7. Cấu trúc kho

| Đường dẫn | Vai trò |
|---|---|
| `src/` | Giao diện, dịch vụ trình duyệt, cấu hình và bản dịch |
| `api/`, `server/`, `shared/` | API, logic máy chủ và hợp đồng dùng chung |
| `scripts/`, `data/` | Relay, tác vụ nạp dữ liệu và dữ liệu tĩnh |
| `docker/`, `Dockerfile*`, `docker-compose.yml` | Bản tự triển khai |
| `e2e/` | Kiểm thử các luồng web |
