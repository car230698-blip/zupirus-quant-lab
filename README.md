# Zupirus · Đài quan sát thị trường

Ứng dụng Flask/SQLite, tiếng Việt. Mỗi hồ sơ đi qua sáu vai trò theo quy tắc, lưu luận điểm, phản biện, nguồn, chuỗi giá, ngưỡng và nhật ký quan sát. Giao diện công khai ở chế độ chỉ đọc. Người vận hành nhập dữ liệu qua CLI.

## Chạy

    python -m venv .venv
    . .venv/bin/activate
    pip install -r requirements.txt
    flask --app app demo
    flask --app app run

Mở http://localhost:5000. Dữ liệu demo là chuỗi giả lập và nguồn minh họa. Chạy python -m unittest để kiểm tra. Chạy gunicorn app:app hoặc build Dockerfile để phục vụ. Gắn volume vào /data khi chạy container; dùng HTTPS ở reverse proxy.

## Hồ sơ và quan sát

Tệp examples/0.json mô tả hợp đồng nhập liệu. Dùng mã sự kiện duy nhất, URL HTTPS, thời điểm ISO có múi giờ, chuỗi giá đóng cửa cùng tần suất, luận điểm và giả thuyết cạnh tranh. Trường demo đánh dấu mô phỏng. Kiểm chứng nội dung và tính độc lập của nguồn thuộc về người cung cấp.

    flask --app app ingest path/to/event.json
    flask --app app tick gold 2025-05-19T16:00:00Z 2680

Đặt ZUPIRUS_DB để chọn đường dẫn lưu trữ. Tick phải cùng đơn vị và tần suất với chuỗi gốc. Theo dõi vượt biên 20 phiên; ngưỡng dừng và mục tiêu dùng độ biến động quan sát được. Quan sát sau khi hết hạn đóng hồ sơ. Trang kiểm tra cập nhật mỗi 30 giây. Hệ thống sử dụng luật xác định và dữ liệu nhập; chưa có bộ thu thập tin tức, mô hình ngôn ngữ, tài khoản riêng hay kênh thông báo bên ngoài.
