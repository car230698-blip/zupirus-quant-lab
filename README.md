# ZUPIRUS · Nghiên cứu theo đơn

Khách tạo tài khoản, chọn nghiên cứu kỹ thuật hoặc vĩ mô, gửi câu hỏi và thời hạn. Nhân viên báo giá VND trong Django Admin. Khách chấp thuận tại trang đơn trước khi nhận báo cáo riêng có thể in hoặc lưu PDF.

## Chạy cục bộ

Python 3.12. Trong môi trường ảo:

    pip install -r requirements.txt
    export DEBUG=1
    python manage.py migrate
    python manage.py createsuperuser
    python manage.py runserver

Mở / để đặt đơn, /admin/ để báo giá và xử lý. Để kiểm tra chạy python manage.py test với DEBUG=1.

## Nghiệp vụ và dữ liệu

Nhân viên nhập URL nguồn và CSV gồm date,close theo thứ tự tăng, một hàng mỗi phiên và cùng đơn vị báo giá. Hệ thống tính lợi suất, biến động và vùng giá từ chuỗi này. Nhân viên diễn giải và ghi điều kiện bác bỏ. Đơn vĩ mô cần thêm sự kiện, ngày, nguồn và các biến giải thích khác. Với câu hỏi vàng sau một nhiệm kỳ, xem xét lợi suất thực, USD và thay đổi chính sách; phân biệt thời điểm công bố và thời điểm có hiệu lực. Mốc chính trị tự nó chưa chứng minh quan hệ nhân quả.

Chấp thuận báo giá chỉ ghi nhận đồng ý về chi phí. Thu tiền, mua nguồn giá và cấp quyền dữ liệu là các tích hợp riêng. Báo cáo sử dụng dữ liệu do người phân tích cung cấp.

## Vận hành

Cấu hình SECRET_KEY, ALLOWED_HOSTS và HTTPS trước khi phục vụ khách; bỏ DEBUG. Chạy migrate, collectstatic rồi gunicorn desk.wsgi. Đặt reverse proxy phục vụ /static/ từ staticfiles/. Bản này dùng SQLite trên ổ đĩa bền vững cho một instance; sao lưu và thử khôi phục trước khi nhận đơn thật. Cơ sở dữ liệu mới độc lập với hệ thống cũ.
