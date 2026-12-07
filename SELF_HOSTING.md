# Tự triển khai Zupirus Finance

Docker Compose chạy bản web, API nội bộ, Redis, lớp Redis REST và relay dữ liệu. Các lệnh dưới đây build từ chính checkout Zupirus Finance.

## Chạy bằng Docker Compose

Yêu cầu Docker với Compose v2 và OpenSSL. Tạo `.env` một lần. Nếu đã có môi trường đang chạy, bổ sung các biến còn thiếu và giữ nguyên giá trị đang sử dụng.

```sh
umask 077
test ! -e .env && {
  printf 'RELAY_SHARED_SECRET=%s\n' "$(openssl rand -hex 32)"
  printf 'REDIS_PASSWORD=%s\n' "$(openssl rand -hex 32)"
  printf 'REDIS_TOKEN=%s\n' "$(openssl rand -hex 32)"
  printf 'WM_SESSION_SECRET=%s\n' "$(openssl rand -hex 32)"
} > .env
```

Chạy các lệnh sau từ checkout sạch tại thư mục gốc của kho. Gắn mã commit vào ảnh web để có thể đối chiếu bản đang phục vụ.

```sh
docker compose config --quiet
ZUPIRUS_BUILD_COMMIT="$(git rev-parse HEAD)" docker compose build worldmonitor ais-relay redis-rest
docker compose up -d --pull never
```

Nếu chưa có ảnh Redis trên máy, chạy `docker compose pull redis` trước khi khởi động. Mở `http://localhost:3000/dashboard`. Đổi cổng máy chủ bằng `WM_PORT` trong `.env`.

`worldmonitor`, `ais-relay`, `redis` và `redis-rest` là tên dịch vụ trong [Docker Compose](docker-compose.yml). Nginx phục vụ giao diện và chuyển tiếp API đến máy chủ Node.js trong container web. Redis lưu dữ liệu do các tác vụ nền ghi. Redis REST cung cấp lớp truy cập cho các tiến trình đọc và ghi.

## Dữ liệu thị trường và AI

- Relay cập nhật các nguồn dữ liệu theo cấu hình đang có. Một số nguồn cần khóa riêng, được khai báo trong [Docker Compose](docker-compose.yml) và [`.env.example`](.env.example). Dashboard hiển thị trạng thái thiếu dữ liệu khi cache chưa có bản ghi.
- Khi chạy bằng Compose, đặt `LLM_API_URL`, `LLM_API_KEY` và `LLM_MODEL` trong `.env` để dùng một endpoint tương thích OpenAI. Compose chuyển các biến này vào container web.
- Giữ khóa Redis, relay và nhà cung cấp AI ở phía máy chủ. Với triển khai công khai, kết thúc TLS tại reverse proxy và thiết lập quyền truy cập phù hợp với hạ tầng của bạn.

## Kiểm tra và cập nhật

```sh
docker compose ps
curl -fsS http://localhost:3000/api/sidecar-health
curl -fsS http://localhost:3000/build-hash.txt
docker compose logs --tail=100 worldmonitor ais-relay
```

`/api/sidecar-health` kiểm tra máy chủ API trong container. Dashboard và các API dữ liệu cần được kiểm tra riêng để xác nhận dữ liệu đã được nạp.
So sánh `/build-hash.txt` với `git rev-parse HEAD` để xác định bản web. Giá trị `dev` nghĩa là lần build thiếu mã commit. Khi Vercel hoặc Railway cung cấp mã commit Git, bản build đọc biến của nền tảng nếu không đặt `ZUPIRUS_BUILD_COMMIT`.

Sau khi lấy phiên bản mã nguồn mới, chạy lại bước build và khởi động. Dùng `docker compose down` khi cần dừng. Volume Redis được giữ để phục vụ lần khởi động tiếp theo.

Xem [Kiến trúc](ARCHITECTURE.md) để phân biệt bản tự triển khai với mô hình Vercel, Redis và Railway.
