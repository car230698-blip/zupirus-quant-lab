# Zupirus Finance

Zupirus Finance là dashboard web để theo dõi ngoại hối, hàng hóa, lịch kinh tế và các diễn biến địa chính trị có thể ảnh hưởng đến thị trường. Bạn có thể mở dashboard và Cài đặt mà không cần tài khoản.

| Khu vực | Nội dung |
|---|---|
| Thị trường | Giá, biến động, nguồn và thời điểm quan sát của các tài sản được theo dõi |
| Lịch kinh tế | Các công bố sắp tới, thời gian dự kiến và trạng thái của nguồn lịch |
| Bản đồ | Sự kiện địa chính trị, tuyến vận tải và hạ tầng có liên quan đến thị trường |
| Trợ lý AI | Tóm tắt dữ liệu mà máy chủ đọc được khi đã cấu hình nhà cung cấp mô hình |

## Chạy trên máy cá nhân

Cài Node.js 24 theo [`.nvmrc`](.nvmrc), sau đó chạy trong thư mục dự án.

```sh
npm ci
npm run dev
```

Mở `http://localhost:3000/dashboard`. Giao diện có thể mở trước khi kết nối nguồn dữ liệu. Để đọc dữ liệu đã được nạp vào Redis, đặt `UPSTASH_REDIS_REST_URL` và `UPSTASH_REDIS_REST_TOKEN` trong `.env.local`. Để dùng trợ lý AI, đặt `GEMINI_API_KEY` hoặc cấu hình nhà cung cấp tương thích OpenAI bằng `LLM_API_URL`, `LLM_API_KEY` và `LLM_MODEL`. Các khóa này được cấu hình phía máy chủ. Danh sách biến nằm trong [`.env.example`](.env.example).

## Build và kiểm thử

```sh
npm run build:finance
npm run test:unit
npx playwright install chromium --only-shell
npm run test:e2e:finance
```

Build sinh thư mục `dist`. Bộ kiểm thử trình duyệt dùng dữ liệu giả lập. Xem [Kiến trúc](ARCHITECTURE.md) để biết luồng dữ liệu và [Tự triển khai](SELF_HOSTING.md) để chạy bằng Docker.

## Giấy phép và ghi nhận

Mã nguồn trong kho này dùng giấy phép AGPL-3.0-only. Các phần kế thừa từ [World Monitor](https://github.com/koala73/worldmonitor) giữ ghi nhận bản quyền của Elie Habib và những người đóng góp. Xem [LICENSE](LICENSE) và [TRADEMARK.md](TRADEMARK.md).
