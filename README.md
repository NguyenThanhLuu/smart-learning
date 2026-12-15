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

Luồng TTS có thể chờ tối đa khoảng 19 giây cho từ ngắn và 50 giây cho một đoạn bài viết khi Edge được thử năm lần, mỗi lần tối đa 10 giây. Khi triển khai trên Vercel, đặt Function Max Duration ít nhất 60 giây để request có đủ thời gian hoàn tất. Xem [giới hạn thời gian của Vercel Functions](https://vercel.com/docs/functions/configuring-functions/duration).

## Lấy phụ đề YouTube qua Supadata

Đặt `SUPADATA_API_KEY` trong `BE/.env` khi chạy local và trong **Environment Variables** của dự án backend trên Vercel, rồi redeploy backend. Chỉ đặt key ở backend; không đưa vào frontend hoặc commit vào repo. Xóa biến `YOUTUBE_PROXY_URL` cũ trên Vercel vì backend không còn dùng proxy.

Endpoint `POST /api/articles/youtube-transcript` nhận `{ "url": "..." }`, trả title, content có timestamp và `needsPunctuation`. Backend gọi Supadata với `lang=en` và `mode=native` để lấy phụ đề tiếng Anh có sẵn, sau đó gọi API metadata để lấy title. Mỗi lần thành công thường dùng 2 credits (1 phụ đề, 1 metadata). Nếu phụ đề đã có dấu câu, frontend điền nội dung ngay. Nếu thiếu dấu câu, frontend bỏ timestamp, ghép phụ đề thành văn bản liền mạch, chia thành các đoạn khoảng 6.000 ký tự và gửi từng đoạn cùng ngữ cảnh liền kề đến `POST /api/articles/youtube-transcript/punctuate`. Gemini trả về đoạn văn đã thêm dấu câu; frontend ghép các đoạn theo thứ tự và điền vào Article text. Khi lưu, backend tạo timestamp mới cho văn bản thường theo nhóm tối đa 65 từ. Nếu video không có phụ đề tiếng Anh, API trả `422`; backend không tự tạo phụ đề AI theo thời lượng video. Nếu metadata lỗi, title tạm là `YouTube video <id>` để người dùng chỉnh trước khi lưu.

Mỗi lượt thêm dấu câu nhận thêm tối đa 500 ký tự ngữ cảnh từ phần trước và phần sau. AI chỉ trả danh sách vị trí dấu câu theo chỉ số dòng và từ; backend bỏ qua vị trí không hợp lệ, giữ nguyên từ gốc và timestamp. Nếu AI không xác định được dấu nào, frontend điền phụ đề gốc kèm lời nhắc xem lại. Vị trí dấu câu vẫn là kết quả suy luận ngôn ngữ, nên người dùng cần xem lại nội dung trước khi lưu.

## Âm AI cho từ vựng

Sau khi lưu từ mới hoặc đổi tên từ, frontend gọi `POST /api/vocabulary/:id/speech` cho đúng từ của người dùng hiện tại. Backend thử model Gemini TTS chính, model dự phòng, rồi Edge TTS; âm WAV hoặc MP3 hợp lệ được lưu vào MongoDB theo `vocabulary` và `user`. Nếu tạo âm lỗi, từ vẫn được lưu và nút loa có thể thử lại sau. Không có cron hoặc tác vụ quét toàn bộ kho từ.

Khi nhấn loa, frontend kiểm tra cache âm trên thiết bị, rồi gọi `GET /api/vocabulary/:id/speech` để lấy bản lưu trong MongoDB. Nếu chưa có hoặc lần đọc gặp lỗi mạng, frontend gọi `POST /api/vocabulary/:id/speech`; backend kiểm tra bản lưu một lần nữa trước khi tạo âm. Âm nhận từ GET hoặc POST được phát ngay và lưu vào cache thiết bị với đúng MIME type. Chỉ dùng giọng trình duyệt khi không lấy hoặc tạo được âm từ cả ba nguồn; giọng trình duyệt không được lưu. BE kiểm tra quyền sở hữu từ trước khi đọc, tạo hoặc lưu âm; từ bị xóa thì âm tương ứng cũng bị xóa.

Edge TTS xuất MP3 mono 24 kHz, 96 kbps. Âm Edge cũ chưa ghi định dạng 96 kbps không được trả từ MongoDB; khi người dùng nhấn loa, backend tạo lại và lưu bản mới nếu có nguồn âm hợp lệ. Người dùng chọn giọng Edge tiếng Anh hoặc tiếng Việt trong Learning settings; lựa chọn được lưu theo tài khoản. Âm Edge đã lưu chỉ được dùng khi khớp giọng đã chọn, còn âm Gemini WAV không phụ thuộc lựa chọn giọng Edge. Cache âm từ vựng trên thiết bị dùng phiên bản `v4` và khóa theo giọng để không phát lại giọng Edge cũ. Bản Gemini WAV cũ trong MongoDB vẫn được dùng trực tiếp.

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
- Khi tạo bài, API chia văn bản thường thành các đoạn có timestamp, tối đa 65 từ mỗi đoạn. Transcript đã có mốc thời gian dùng các mốc gốc.
- `GET /api/articles?view=summary` trả thông tin danh sách và tối đa 1.200 ký tự xem trước mỗi bài.
- `GET|PATCH|DELETE /api/articles/:id`. Phản hồi chi tiết có `speechLanguage` được xác định từ nội dung bài, bỏ qua mốc timeline và ưu tiên ngôn ngữ chiếm ưu thế; frontend dùng cùng mã này cho loa từng mục, đọc toàn bài và giọng dự phòng.
- `GET /api/articles/:id/translation` dành cho admin và người dùng được cấp quyền dịch toàn bài; trả bản dịch đã lưu, vị trí cần dịch tiếp và tổng số phần. Khi `nextCursor` là `null`, bản dịch đã hoàn chỉnh và không cần gọi Gemini.
- `POST /api/articles/:id/translate-full` dành cho admin và người dùng được cấp quyền dịch toàn bài; dịch lần lượt các phần của bài viết sang tiếng Việt, nhận `{ "cursor": 0 }` và trả `{ "data": { "text": "...", "nextCursor": 1, "totalChunks": 3 } }`. Backend lưu từng phần vào `ArticleTranslationChunk`, trả lại phần đã lưu nếu gọi lại cùng vị trí, và dùng hash của nội dung cùng ngôn ngữ đích để đổi title không phải dịch lại. Các phần đã lưu bằng khóa cũ vẫn được đọc lại theo ngôn ngữ phù hợp. `nextCursor` là `null` khi hoàn tất; BE bỏ timestamp trước khi gọi Gemini và chỉ đọc bài của người dùng hiện tại. Xóa bài sẽ xóa các phần dịch đã lưu.

- `PATCH /api/users/:id/permissions` chỉ dành cho admin; cập nhật `writingTutor`, `fullArticleTranslation` và `articleReadAloud` của tài khoản thường. Admin luôn có ba quyền này. `GET /api/users/me` và danh sách tài khoản trả trường `permissions`.
- `POST /api/speech` thử `gemini-3.8-flash-tts` rồi `gemini-3.8-flash-lite-tts`, mỗi model một lượt tối đa 7 giây. Nếu cả hai lỗi, backend thử Edge TTS tối đa 5 giây. Kết quả JSON có `audio` base64 và `mimeType` là `audio/wav` hoặc `audio/mpeg`. Dùng `GEMINI_TTS_MODEL` và `GEMINI_TTS_FALLBACK_MODEL` để đổi model; đặt biến dự phòng trống hoặc trùng model chính để chỉ thử một model. `EDGE_TTS_ENABLED=false` tắt lớp Edge khi cần. Thiếu `GEMINI_API_KEY` vẫn có thể dùng Edge. Cấu hình này độc lập với model dịch văn bản.
- `POST /api/articles/:id/read-aloud` nhận `{ "text": "..." }` (tối đa 1.200 ký tự), chỉ dành cho admin hoặc người học có quyền `articleReadAloud`. Backend xác nhận bài thuộc người dùng và đoạn văn nằm trong bài, rồi thử Edge tối đa năm lượt, mỗi lượt tối đa 10 giây. Âm bài viết không được đọc hoặc ghi vào MongoDB; frontend giữ âm theo từng phần trong phiên đọc. Trường `cachedOnly` cũ vẫn được chấp nhận và trả `204` để tương thích. Frontend chia bài theo timeline và chỉ chuyển sang giọng thiết bị nếu cả năm lượt Edge thất bại.
- `GET /api/articles/:id` trả thêm `narrationProgress` khi có vị trí nghe đã lưu và nội dung bài chưa đổi. `PATCH /api/articles/:id/narration-progress` lưu `{ "queueIndex": 2, "text": "...", "offsetSeconds": 4.5 }` cho chủ sở hữu có quyền `articleReadAloud`; backend xác nhận đoạn đọc thuộc bài và gắn vị trí với nội dung hiện tại. `DELETE /api/articles/:id/narration-progress` xóa vị trí sau khi đọc hết hoặc chọn đọc lại từ đầu.
- `GET /api/articles/:id/translation` trả thêm `narrationProgress` khi bản dịch đã hoàn tất và vị trí nghe còn khớp với bản dịch hiện tại. `POST /api/articles/:id/translated-read-aloud` chỉ đọc đoạn thuộc bản dịch đã lưu bằng Edge TTS theo ngôn ngữ bản xứ, thử tối đa năm lần và không gọi Gemini TTS; `PATCH` và `DELETE /api/articles/:id/translated-narration-progress` lưu hoặc xóa vị trí nghe bản dịch trong MongoDB, tách khỏi bài gốc. Các endpoint này yêu cầu quyền dịch toàn bài và bài viết thuộc người dùng hiện tại.
- `GET /api/users/me/background-music` trả metadata của MP3 theo tài khoản. `POST /api/users/me/background-music/upload` khởi tạo tải file tối đa 24 MB; `PUT /api/users/me/background-music/upload/:trackId/:index` nhận từng phần 512 KiB dưới dạng base64; `POST /api/users/me/background-music/upload/:trackId/complete` kiểm tra đủ các phần rồi thay bản nhạc hiện tại. `GET /api/users/me/background-music/:trackId/chunks/:index` chỉ cho chủ tài khoản tải từng phần; `DELETE /api/users/me/background-music` xóa nhạc. `backgroundMusicEnabled` và `backgroundMusicVolume` được lưu trong learning preferences.

Phần đọc toàn bài có thể nối một câu bị tách bởi hai hoặc nhiều timestamp thành một lượt TTS. Backend bỏ mốc thời gian khi kiểm tra đoạn đọc và vị trí nghe, đồng thời vẫn xác nhận câu đó nằm trong bài thuộc người dùng hiện tại.

Frontend gửi `X-Native-Language` (mặc định `vi`) để chọn ngôn ngữ giải nghĩa, dịch bài và phản hồi gia sư. Backend chỉ nhận các mã ngôn ngữ đã hỗ trợ; bản dịch toàn bài lưu riêng theo ngôn ngữ. TTS cho câu ngắn thử hai model Gemini rồi Edge; đọc toàn bài và bản dịch toàn bài chỉ dùng Edge trên máy chủ. Khi máy chủ không tạo được âm hợp lệ, frontend chuyển sang giọng trình duyệt.

TTS đọc toàn bài dùng Edge theo ngôn ngữ nội dung; giọng tiếng Việt hoặc tiếng Anh lấy từ Learning settings, mặc định là `vi-VN-HoaiMyNeural` và `en-US-AriaNeural`. Bản dịch sang các ngôn ngữ bản xứ khác dùng giọng Edge mặc định tương ứng. Khi Edge không tạo được âm, frontend dùng giọng trình duyệt theo ngôn ngữ bài hoặc bản dịch.

Các endpoint Gemini ghi `Gemini token usage` trong log backend theo loại thao tác, model và số token đầu vào, đầu ra, suy luận, tổng cộng khi API trả `usageMetadata`. Log không chứa nội dung bài, prompt hoặc API key. Các thao tác AI hiện giới hạn 60 request/phút cho mỗi tài khoản; hạn mức Gemini thực tế được áp dụng cho toàn bộ project Google.
- `GET|POST /api/vocabulary`
- `GET /api/vocabulary/search?name=...`
- `PATCH|DELETE /api/vocabulary/:id`

Trừ endpoint login và health check, mọi request phải có header
`Authorization: Bearer <token>`.

Access token hết hạn sau 15 phút và được cấp lại bằng refresh token trong cookie HttpOnly có hiệu lực 5 ngày. Mỗi lần đăng nhập bằng code tăng `tokenVersion` của tài khoản, nên phiên trên thiết bị khác bị thu hồi. Endpoint refresh chỉ xóa cookie khi token thực sự hết hạn hoặc không còn hợp lệ; lỗi cơ sở dữ liệu tạm thời không làm mất cookie.
