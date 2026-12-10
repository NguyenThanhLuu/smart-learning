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

## Model AI dự phòng

Backend dùng `GEMINI_MODEL` làm model chính (`gemini-3.1-flash-lite` mặc định) và `GEMINI_FALLBACK_MODEL` làm model thứ hai (`gemini-3.5-flash-lite` mặc định). Các lượt gọi văn bản mới được chia 2:1 theo thứ tự chung trong MongoDB. Khi model được chọn trả 429, 503, lỗi máy chủ hoặc lỗi kết nối, backend thử model còn lại ngay; lỗi 429 được tạm tránh 60 giây, lỗi tạm thời khác 10 giây. Nếu cả hai lỗi tạm thời, mỗi model có thể được thử thêm một lần trong cùng thời hạn request. Câu trả lời JSON bị cắt hoặc thiếu trường bắt buộc được thử với model còn lại trước khi báo lỗi. Dịch từng đoạn dạng streaming có thể chuyển model trước khi bắt đầu gửi nội dung; sau khi đã gửi một phần bản dịch, backend không ghép tiếp bản dịch của model khác. Âm thanh TTS dùng cặp model và bộ chia tải riêng. Đặt `GEMINI_FALLBACK_MODEL=` để chỉ dùng model chính, hoặc đặt cùng giá trị với `GEMINI_MODEL`.

`BE/.env` dùng cho local. Trên Vercel, biến dự phòng là tùy chọn vì backend đã có giá trị mặc định; khi đổi biến môi trường, cần redeploy backend. Hạn mức và chi phí phụ thuộc model cùng usage tier của project Google AI Studio.

## Lấy phụ đề YouTube qua Supadata

Đặt `SUPADATA_API_KEY` trong `BE/.env` khi chạy local và trong **Environment Variables** của dự án backend trên Vercel, rồi redeploy backend. Chỉ đặt key ở backend; không đưa vào frontend hoặc commit vào repo. Xóa biến `YOUTUBE_PROXY_URL` cũ trên Vercel vì backend không còn dùng proxy.

Endpoint `POST /api/articles/youtube-transcript` giữ nguyên hợp đồng với frontend: nhận `{ "url": "..." }`, trả `{ "data": { "title": "...", "content": "..." } }`. Backend gọi Supadata với `lang=en` và `mode=native` để lấy phụ đề tiếng Anh có sẵn cùng timestamp, sau đó gọi API metadata để lấy title. Mỗi lần thành công thường dùng 2 credits (1 phụ đề, 1 metadata). Nếu video không có phụ đề tiếng Anh, API trả `422`; backend không tự tạo phụ đề AI để tránh phát sinh credits theo thời lượng video. Nếu metadata lỗi, title tạm là `YouTube video <id>` để người dùng chỉnh trước khi lưu.

## Âm AI cho từ vựng

Sau khi lưu hoặc sửa từ, backend tạo một công việc phát âm trong MongoDB. Frontend yêu cầu tạo âm ở nền, còn `GET /api/vocabulary/:id/speech` chỉ trả âm AI đã lưu; khi chưa có âm thì trả `204` để trình duyệt phát giọng thiết bị. Công việc thất bại được thử lại với thời gian chờ tăng dần. Âm của từ bị xóa được xóa khỏi MongoDB.

Vercel Cron gọi `GET /api/cron/vocabulary-speech` lúc 05:00 và `GET /api/cron/vocabulary-speech-noon` lúc 12:00 hằng ngày theo giờ Việt Nam để thêm công việc cho các từ cũ và xử lý công việc còn thiếu của mọi người dùng. Mỗi lần gọi xử lý tối đa 100 từ hoặc dừng trước 210 giây, tùy điều kiện nào đến trước; nếu AI báo hết hạn mức thì dừng sớm. Đặt `CRON_SECRET` là một chuỗi ngẫu nhiên dài trong Environment Variables của backend trên Vercel; Vercel sẽ gửi chuỗi đó dưới dạng Bearer token. Cron không hoạt động cho tới khi biến này được cấu hình và backend được deploy lại. Cần bật Fluid Compute để thời lượng chạy của Vercel Function phù hợp với lượt xử lý dài này.

Để xử lý toàn bộ từ cũ ngay khi triển khai, chạy `npm run backfill:speech` trong môi trường có `MONGODB_URI` và `GEMINI_API_KEY`. Script chạy nhiều lô liên tiếp, mặc định 100 từ mỗi lô; có thể đặt `VOCABULARY_SPEECH_BATCH_SIZE` từ 1 đến 100. Script dừng khi hết công việc đến hạn hoặc AI báo hết hạn mức. Công việc chưa hoàn thành vẫn nằm trong MongoDB cho cron hoặc lượt chạy sau.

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
- `GET /api/articles/:id/translation` dành cho admin và người dùng được cấp quyền dịch toàn bài; trả bản dịch đã lưu, vị trí cần dịch tiếp và tổng số phần. Khi `nextCursor` là `null`, bản dịch đã hoàn chỉnh và không cần gọi Gemini.
- `POST /api/articles/:id/translate-full` dành cho admin và người dùng được cấp quyền dịch toàn bài; dịch lần lượt các phần của bài viết sang tiếng Việt, nhận `{ "cursor": 0 }` và trả `{ "data": { "text": "...", "nextCursor": 1, "totalChunks": 3 } }`. Backend lưu từng phần vào `ArticleTranslationChunk`, trả lại phần đã lưu nếu gọi lại cùng vị trí, và dùng hash của title cùng content để không dùng bản dịch cũ khi bài thay đổi. `nextCursor` là `null` khi hoàn tất; BE bỏ timestamp trước khi gọi Gemini và chỉ đọc bài của người dùng hiện tại. Xóa bài sẽ xóa các phần dịch đã lưu.

- `PATCH /api/users/:id/permissions` chỉ dành cho admin; cập nhật `writingTutor`, `fullArticleTranslation` và `articleReadAloud` của tài khoản thường. Admin luôn có ba quyền này. `GET /api/users/me` và danh sách tài khoản trả trường `permissions`.
- `POST /api/speech` tạo WAV bằng Gemini TTS và `GEMINI_API_KEY` hiện có. Backend phân phối lượt tạo mới giữa `gemini-3.8-flash-tts` và `gemini-3.8-flash-lite-tts` theo tỷ lệ 2:1, dùng MongoDB để chia sẻ thứ tự và trạng thái model tạm lỗi giữa các phiên server. Khi model được chọn lỗi tạm thời hoặc hết hạn mức, backend thử model còn lại ngay và có thể thử lại các model còn khả dụng trong giới hạn tổng 45 giây. Âm thanh bài viết đã lưu được trả về mà không gọi Gemini. Dùng `GEMINI_TTS_MODEL` và `GEMINI_TTS_FALLBACK_MODEL` để đổi hai model; để biến dự phòng trống hoặc trùng model chính để tắt phân phối. Cấu hình này độc lập với model dịch văn bản.
- `POST /api/articles/:id/read-aloud` nhận `{ "text": "..." }` (tối đa 1.200 ký tự), chỉ dành cho admin hoặc người học có quyền `articleReadAloud`. Backend xác nhận bài thuộc người dùng và đoạn văn nằm trong bài, rồi trả lại WAV đã lưu theo từng phần nếu có. Chỉ phần chưa có bản lưu mới gọi Gemini TTS. Gửi thêm `"cachedOnly": true` để chỉ tìm bản lưu; API trả `204` nếu chưa có. Bản lưu gắn với nội dung bài, bị xóa khi xóa bài; bộ nhớ âm thanh giới hạn 400 MB và bỏ phần cũ nhất khi đầy. Phần WAV lớn hơn 12 MB vẫn phát nhưng không được lưu. Frontend chia bài theo timeline và chuyển sang giọng thiết bị nếu AI tạm lỗi.
- `GET /api/articles/:id` trả thêm `narrationProgress` khi có vị trí nghe đã lưu và nội dung bài chưa đổi. `PATCH /api/articles/:id/narration-progress` lưu `{ "queueIndex": 2, "text": "...", "offsetSeconds": 4.5 }` cho chủ sở hữu có quyền `articleReadAloud`; backend xác nhận đoạn đọc thuộc bài và gắn vị trí với nội dung hiện tại. `DELETE /api/articles/:id/narration-progress` xóa vị trí sau khi đọc hết hoặc chọn đọc lại từ đầu.

Phần đọc toàn bài có thể nối một câu bị tách bởi hai hoặc nhiều timestamp thành một lượt TTS. Backend bỏ mốc thời gian khi kiểm tra đoạn đọc và vị trí nghe, đồng thời vẫn xác nhận câu đó nằm trong bài thuộc người dùng hiện tại.

Frontend gửi `X-Native-Language` (mặc định `vi`) để chọn ngôn ngữ giải nghĩa, dịch bài và phản hồi gia sư. Backend chỉ nhận các mã ngôn ngữ đã hỗ trợ; bản dịch toàn bài lưu riêng theo ngôn ngữ. Chức năng TTS dùng hai model lần lượt, nhưng lỗi 429 theo hạn mức project, 503 từ model, timeout hoặc response WAV quá lớn vẫn có thể khiến frontend chuyển sang giọng trình duyệt.

TTS đọc bài nhận diện tiếng Việt hoặc tiếng Anh từ nội dung bài và gửi hướng dẫn phát âm tương ứng cho model. Cache âm thanh bài tiếng Việt dùng khóa mới để không phát lại bản âm cũ từng được tạo với hướng dẫn tiếng Anh Mỹ. Giọng dự phòng của trình duyệt dùng `vi-VN` hoặc `en-US` theo ngôn ngữ bài.

Các endpoint Gemini ghi `Gemini token usage` trong log backend theo loại thao tác, model và số token đầu vào, đầu ra, suy luận, tổng cộng khi API trả `usageMetadata`. Log không chứa nội dung bài, prompt hoặc API key. Các thao tác AI hiện giới hạn 60 request/phút cho mỗi tài khoản; hạn mức Gemini thực tế được áp dụng cho toàn bộ project Google.
- `GET|POST /api/vocabulary`
- `GET /api/vocabulary/search?name=...`
- `PATCH|DELETE /api/vocabulary/:id`

Trừ endpoint login và health check, mọi request phải có header
`Authorization: Bearer <token>`.

Access token hết hạn sau 15 phút và được cấp lại bằng refresh token trong cookie HttpOnly có hiệu lực 5 ngày. Mỗi lần đăng nhập bằng code tăng `tokenVersion` của tài khoản, nên phiên trên thiết bị khác bị thu hồi. Endpoint refresh chỉ xóa cookie khi token thực sự hết hạn hoặc không còn hợp lệ; lỗi cơ sở dữ liệu tạm thời không làm mất cookie.
