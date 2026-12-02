# Smart Language Learning API

Backend Express + Mongoose cho frontend `D:\Smart-language-learning`.

## Chức năng

- Đăng nhập bằng code và trả JWT.
- CRUD article theo đúng user đang đăng nhập.
- CRUD vocabulary, tìm từ trùng và cập nhật lịch review.
- Mọi thao tác đọc/sửa/xóa đều được giới hạn theo chủ sở hữu.
- Import lại dữ liệu cũ từ ba file JSON.

## Cấu hình MongoDB Atlas Free

1. Tạo cluster M0 miễn phí trên MongoDB Atlas.
2. Trong **Database Access**, tạo database user.
3. Trong **Network Access**, thêm IP của máy/deployment chạy backend.
4. Sao chép `.env.example` thành `.env`, rồi điền `MONGODB_URI`.
5. Thay `JWT_SECRET` và `CODE_PEPPER` bằng hai chuỗi ngẫu nhiên khác nhau,
   mỗi chuỗi dài tối thiểu 32 ký tự. Không commit `.env`.

Ví dụ URI (phải URL-encode username/password nếu có ký tự đặc biệt):

```text
mongodb+srv://USERNAME:PASSWORD@CLUSTER_HOST/smart-language-learning?retryWrites=true&w=majority
```

## Chạy local

```bash
npm install
npm run seed:user
npm run dev
```

`seed:user` dùng `SEED_USER_NAME` và `SEED_USER_CODE` trong `.env`. Lệnh này
có thể chạy lại để thay code cho user cùng tên; code chỉ được lưu dưới dạng
HMAC, không lưu dạng plain text.

API mặc định chạy tại `http://localhost:5000`. Kiểm tra bằng
`GET http://localhost:5000/api/health`.

Frontend dev kết nối trực tiếp tới URL trong `FE/.env`. Bản build production dùng URL trong `FE/.env.production` theo mặc định. [Cấu hình frontend](../FE/README.md#build-production)

## Proxy lấy phụ đề YouTube trên Vercel

Đặt `YOUTUBE_PROXY_URL` trong **Environment Variables** của dự án backend trên Vercel, rồi redeploy backend. Ví dụ định dạng: `http://USERNAME:PASSWORD@PROXY_HOST:PORT` hoặc `https://USERNAME:PASSWORD@PROXY_HOST:PORT`. URL phải là HTTP(S) proxy hỗ trợ HTTPS CONNECT; mã hóa URL các ký tự đặc biệt trong tên đăng nhập và mật khẩu. Không đặt biến này ở frontend, không commit URL thật vào repo và không ghi thông tin đăng nhập proxy vào log.

Backend chỉ dùng proxy cho các request YouTube khi lấy phụ đề và tiêu đề video. Nếu không đặt biến, luồng local tiếp tục kết nối trực tiếp. Dùng proxy residential có khả năng đổi IP nếu nhà cung cấp hỗ trợ; proxy datacenter cũng có thể bị YouTube giới hạn. Sau khi redeploy, thử lại cùng video trên frontend và kiểm tra request `POST /api/articles/youtube-transcript` trong Network. Nếu proxy không kết nối được hoặc bị từ chối, API trả lỗi `503` thay vì thông báo thiếu phụ đề.

## Import dữ liệu cũ

Đặt `users.json`, `articles.json`, `vocabulary.json` vào `data/import` rồi chạy:

```bash
npm run import:data
```

Chi tiết định dạng nằm trong `data/import/README.md`. Importer giữ lại quan hệ
user, ngày tạo, lịch review, số lần review và vị trí highlight; có thể chạy lại
an toàn nếu dữ liệu nguồn có trường `id`.

## API

- `POST /api/auth/code`
- `GET|POST /api/articles`
- Khi tạo bài, API chia văn bản thường thành các đoạn có timestamp, tối đa 100 từ mỗi đoạn. Transcript đã có mốc thời gian dùng các mốc gốc.
- `GET /api/articles?view=summary` trả thông tin danh sách và tối đa 1.200 ký tự xem trước mỗi bài.
- `GET|PATCH|DELETE /api/articles/:id`
- `GET|POST /api/vocabulary`
- `GET /api/vocabulary/search?name=...`
- `PATCH|DELETE /api/vocabulary/:id`

Trừ endpoint login và health check, mọi request phải có header
`Authorization: Bearer <token>`.
