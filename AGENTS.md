# Hướng dẫn backend Smart Learning

Áp dụng cho `BE/`. Đọc [AGENTS.md chung](../AGENTS.md). Khi API phục vụ tính năng người dùng nhìn thấy, đối chiếu [hệ thống thiết kế](../FE/docs/design-system.md) để FE có dữ liệu cho các trạng thái tải, trống, lỗi và thành công.

- Theo cấu trúc hiện có trong [routes](src/routes), [controllers](src/controllers), [models](src/models) và [schemas](src/schemas). Dùng lại [middleware](src/middleware) để xác thực, phân quyền và kiểm tra dữ liệu đầu vào. Giữ kiểm tra chủ sở hữu cho dữ liệu cá nhân.
- Dùng [serializers](src/utils/serializers.js) và [xử lý lỗi chung](src/middleware/errors.js) để giữ định dạng phản hồi nhất quán. Khi thay đổi hình dạng dữ liệu, mã lỗi hoặc quyền truy cập, kiểm tra màn hình FE đang dùng API đó.
- Chạy `npm test` cho thay đổi chức năng backend.
