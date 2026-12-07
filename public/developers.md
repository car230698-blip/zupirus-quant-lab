---
title: "API Zupirus Finance"
description: "Các endpoint thị trường, lịch kinh tế và trợ lý của Zupirus Finance."
---

# API Zupirus Finance

Các đường dẫn dưới đây phục vụ dashboard. Dùng cùng máy chủ với bản web.

| Endpoint | Vai trò |
|---|---|
| `GET /api/market-pulse` | Báo giá, lịch kinh tế, thời điểm quan sát và trạng thái nguồn |
| `POST /api/zupirus-ai-chat` | Trả lời câu hỏi có bối cảnh thị trường khi nhà cung cấp AI đã được cấu hình |

Với bản chạy cục bộ, có thể thử `curl http://localhost:3000/api/market-pulse`. Dữ liệu thực cần Redis đã được nạp. Khi đọc lịch, dùng trạng thái nguồn lịch để phân biệt lịch trống với lỗi dữ liệu.

Xem [README của kho mã](https://github.com/car230698-blip/zupirus-quant-lab#readme) để chạy ứng dụng và cấu hình nguồn dữ liệu.
