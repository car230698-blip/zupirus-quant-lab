# Bảo mật Zupirus Finance

Các báo cáo nên xác định commit hoặc phiên bản đã thử và thành phần bị ảnh hưởng, chẳng hạn dashboard, API web, relay hoặc container tự triển khai.

## Báo cáo riêng tư

Nếu mục báo cáo riêng tư được bật, gửi báo cáo qua [GitHub Security Advisories của Zupirus Finance](https://github.com/car230698-blip/zupirus-quant-lab/security/advisories/new). Nếu mục đó không khả dụng, hãy liên hệ riêng với người duy trì kho qua [tài khoản GitHub của chủ kho](https://github.com/car230698-blip).

Nêu tác động, môi trường đã thử và cách tái hiện tối thiểu. Che giá trị khóa, token, thông tin người dùng và dữ liệu nhạy cảm trước khi đính kèm log. Giữ chi tiết lỗ hổng trong kênh riêng tư.

## Phạm vi

- Phần web, API và relay do kho này cung cấp.
- Cách mã nguồn xử lý dữ liệu bên ngoài, thông tin xác thực và các thiết lập triển khai.
- Tích hợp dịch vụ bên ngoài trong phạm vi xử lý của Zupirus Finance. Với lỗi nằm ở dịch vụ bên ngoài, sử dụng kênh bảo mật của nhà cung cấp đó.

Xem [SELF_HOSTING.md](SELF_HOSTING.md) để cấu hình Redis, khóa dịch vụ và Docker.
