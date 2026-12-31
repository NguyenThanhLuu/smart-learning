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

Đọc toàn bài dùng streaming, chờ âm đầu tối đa 30 giây cho mỗi model và tối đa 180 giây cho một lượt tạo âm. Khi triển khai, cấu hình thời gian chạy endpoint và proxy đủ cho luồng dài, đồng thời tắt buffering SSE. Hai model cùng lỗi trước khi có âm sẽ chuyển sang Edge trên request riêng. Câu ngắn dùng Edge trực tiếp với hai lần thử tối đa 5 giây mỗi lần.

GEMINI_TTS_RPM, GEMINI_TTS_TPM và GEMINI_TTS_RPD cấu hình quota dùng chung theo model, mặc định 3, 10000 và 10. MongoDB đặt chỗ quota bằng cập nhật có điều kiện để các instance cùng tuân giới hạn. RPD đổi ngày theo giờ America/Los_Angeles. TPM được ước lượng bảo thủ bằng UTF-8 và điều chỉnh khi upstream trả usage. Khi DB đang kết nối nhưng không đặt chỗ được, bỏ qua model đó để không gửi vượt quota.

## Lấy phụ đề YouTube qua Supadata

Đặt `SUPADATA_API_KEY` trong `BE/.env` khi chạy local và trong **Environment Variables** của dự án backend trên Vercel, rồi redeploy backend. Chỉ đặt key ở backend; không đưa vào frontend hoặc commit vào repo. Xóa biến `YOUTUBE_PROXY_URL` cũ trên Vercel vì backend không còn dùng proxy.

Endpoint `POST /api/articles/youtube-transcript` nhận `{ "url": "..." }`, trả title, content có timestamp và `needsPunctuation`. Backend gọi Supadata với `lang=en` và `mode=native` để lấy phụ đề tiếng Anh có sẵn, sau đó gọi API metadata để lấy title. Mỗi lần thành công thường dùng 2 credits (1 phụ đề, 1 metadata). Nếu phụ đề đã có dấu câu, frontend điền nội dung ngay. Nếu thiếu dấu câu, frontend bỏ timestamp, ghép phụ đề thành văn bản liền mạch, chia thành các đoạn khoảng 6.000 ký tự và gửi từng đoạn cùng ngữ cảnh liền kề đến `POST /api/articles/youtube-transcript/punctuate`. Gemini trả về đoạn văn đã thêm dấu câu; frontend ghép các đoạn theo thứ tự và điền vào Article text. Khi lưu, backend tạo timestamp mới cho văn bản thường theo nhóm tối đa 65 từ. Nếu video không có phụ đề tiếng Anh, API trả `422`; backend không tự tạo phụ đề AI theo thời lượng video. Nếu metadata lỗi, title tạm là `YouTube video <id>` để người dùng chỉnh trước khi lưu.

Mỗi lượt thêm dấu câu nhận thêm tối đa 500 ký tự ngữ cảnh từ phần trước và phần sau. AI chỉ trả danh sách vị trí dấu câu theo chỉ số dòng và từ; backend bỏ qua vị trí không hợp lệ, giữ nguyên từ gốc và timestamp. Nếu AI không xác định được dấu nào, frontend điền phụ đề gốc kèm lời nhắc xem lại. Vị trí dấu câu vẫn là kết quả suy luận ngôn ngữ, nên người dùng cần xem lại nội dung trước khi lưu.

## Phát âm từ vựng

Âm từ vựng chỉ được tạo khi nhấn loa, không tự tạo khi thêm hoặc đổi tên từ. Frontend kiểm tra cache trình duyệt trước; khi chưa có, gọi POST /api/vocabulary/:id/speech để tạo Edge MP3 cho từ thuộc tài khoản hiện tại. Backend kiểm tra chủ sở hữu và tên từ, trả âm trực tiếp, không đọc hoặc ghi âm trong MongoDB. GET cũ của endpoint này vẫn kiểm tra quyền sở hữu rồi trả 204 để tương thích client cũ, không tạo âm hoặc đọc bản lưu.

Edge được thử tối đa hai lần, sau đó frontend dùng giọng trình duyệt nếu không có âm. Âm Edge thành công được cache trên thiết bị theo tài khoản, từ và giọng đọc để nghe lại mà không gọi máy chủ. Giọng Web Speech phát tại thiết bị, không trả file âm để cache; lượt nhấn sau vẫn thử Edge nếu chưa có MP3 trong cache. Không có cron hoặc tác vụ quét kho. Các bản âm MongoDB cũ không được tái sử dụng hoặc tự xóa hàng loạt; việc sửa/xóa từ vẫn dọn bản âm cũ tương ứng.

Edge TTS xuất MP3 mono 24 kHz, 96 kbps, dùng giọng trong Learning settings. Cache thiết bị phiên bản v5 chỉ dùng MP3 hợp lệ và bỏ qua WAV Gemini cũ. Chỉ hai model Gemini TTS cho luồng đọc toàn bài được gọi bằng GEMINI_TTS_MODEL và GEMINI_TTS_FALLBACK_MODEL.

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
- POST /api/speech nhận text tối đa 1200 ký tự, chỉ gọi Edge TTS tối đa hai lần. Kết quả có audio base64 và mimeType audio/mpeg. Frontend dùng giọng trình duyệt nếu máy chủ không tạo được âm. EDGE_TTS_ENABLED=false tắt lớp Edge.
- POST /api/articles/:id/read-aloud yêu cầu quyền articleReadAloud và nội dung thuộc bài của người dùng. Với stream=true, nhận tối đa 14000 ký tự, kiểm tra ngân sách đầu vào bảo thủ 7000 token rồi trả SSE gồm audio PCM base64 mono 24 kHz, complete với duration, fallback khi không còn nguồn Gemini, hoặc error nếu luồng bị ngắt. Mỗi model chỉ thử một lần. Mỗi packet âm được giới hạn 48000 byte PCM. Nếu model chính ngắt sau khi đã có âm, event error có retryWithFallback=true; FE gửi phần văn bản còn lại với stream=true và fallbackOnly=true để chỉ thử model thứ hai bằng cùng mã giọng. Với AI reader đã chọn, FE dừng và lưu vị trí nếu vẫn thất bại, không tự dùng Edge hoặc giọng thiết bị. Với edgeOnly=true, nhận tối đa 1200 ký tự và dùng Edge tối đa năm lần. cachedOnly cũ trả 204. Âm bài không được ghi MongoDB.
- `GET /api/articles/:id` trả thêm `narrationProgress` khi có vị trí nghe đã lưu và nội dung bài chưa đổi. `PATCH /api/articles/:id/narration-progress` lưu `{ "queueIndex": 2, "text": "...", "offsetSeconds": 4.5 }` cho chủ sở hữu có quyền `articleReadAloud`; backend xác nhận đoạn đọc thuộc bài và gắn vị trí với nội dung hiện tại. `DELETE /api/articles/:id/narration-progress` xóa vị trí sau khi đọc hết hoặc chọn đọc lại từ đầu.
- PATCH /api/articles/:id/translated-reading-progress nhận segmentIndex và text của đoạn 65 từ, lưu dấu đọc riêng cho bản dịch hoàn chỉnh của chủ tài khoản có quyền fullArticleTranslation. GET /api/articles/:id/translation trả readingProgress khi dấu đọc còn khớp nội dung bản dịch; đổi title không làm mất dấu đọc. Dấu đọc bản dịch tách khỏi dấu nghe bản dịch và các dấu của bài gốc.
- GET /api/articles/:id/translation trả narrationProgress cho bản dịch đã hoàn chỉnh còn khớp nội dung. POST /api/articles/:id/translated-read-aloud hỗ trợ cùng hợp đồng streaming và Edge dự phòng của bài gốc, dùng ngôn ngữ bản xứ. Các endpoint yêu cầu quyền fullArticleTranslation. PATCH và DELETE /api/articles/:id/translated-narration-progress lưu hoặc xóa mốc nghe riêng của bản dịch.
- `GET /api/users/me/background-music` trả metadata của MP3 theo tài khoản. `POST /api/users/me/background-music/upload` khởi tạo tải file tối đa 24 MB; `PUT /api/users/me/background-music/upload/:trackId/:index` nhận từng phần 512 KiB dưới dạng base64; `POST /api/users/me/background-music/upload/:trackId/complete` kiểm tra đủ các phần rồi thay bản nhạc hiện tại. `GET /api/users/me/background-music/:trackId/chunks/:index` chỉ cho chủ tài khoản tải từng phần; `DELETE /api/users/me/background-music` xóa nhạc. `backgroundMusicEnabled` và `backgroundMusicVolume` được lưu trong learning preferences.

Phần đọc toàn bài có thể nối một câu bị tách bởi hai hoặc nhiều timestamp thành một lượt TTS. Backend bỏ mốc thời gian khi kiểm tra đoạn đọc và vị trí nghe, đồng thời vẫn xác nhận câu đó nằm trong bài thuộc người dùng hiện tại.

Frontend gửi `X-Native-Language` (mặc định `vi`) để chọn ngôn ngữ giải nghĩa, dịch bài và phản hồi gia sư. Backend chỉ nhận các mã ngôn ngữ đã hỗ trợ; bản dịch toàn bài lưu riêng theo ngôn ngữ. TTS cho câu ngắn và từng timestamp chỉ dùng Edge. Hai model Gemini TTS chỉ dùng cho đọc toàn bài gốc và bản dịch toàn bài. Giọng trình duyệt là nguồn dự phòng cuối.

Giọng Gemini đọc toàn bài được lưu theo tài khoản bằng `learningPreferences.geminiTtsVoice`, mặc định Gacrux. Cho phép Kore, Sulafat, Gacrux, Erinome (nữ), Charon, Orus (nam). Learning settings chỉ hiện bộ chọn cho admin hoặc người có quyền đọc toàn bài. Request đọc bài gốc và bản dịch nhận `geminiTtsVoice` tùy chọn; khi thiếu, dùng giọng đã lưu hoặc Gacrux. Frontend gửi cùng mã giọng cho mọi khối, tải trước và khôi phục bằng model dự phòng. Đổi giọng khi đang phát dừng các nguồn âm cũ, hủy request đang chuẩn bị và tạo request mới từ đầu đoạn đang nghe, kể cả khi giọng mới có cache. Đổi lúc dừng yêu cầu tạo mới khi phát tiếp. Các phản hồi đến muộn bị loại theo lượt phát và signal hủy, không được phát đè lên giọng mới. Timer không bị đặt lại khi đổi giọng. Cả hai model Gemini dùng đúng một voice ID; SSE audio/complete trả `voice` để frontend kiểm tra trước khi phát hoặc cache. Khóa cache gồm giọng và phiên bản single-reader-v2 để bỏ qua âm tạo trước lần sửa độ ổn định này. Style ngắn, không chứa yêu cầu giữ danh tính giọng, tên nhân vật, giới tính hoặc tuổi vì các chỉ dẫn này có thể gây voice drift. Request toàn bài có geminiTtsVoice không tự chuyển Edge nếu Gemini thất bại; trả lỗi 503. edgeOnly=true vẫn hỗ trợ request Edge tường minh cho client cũ. Từ và câu ngắn tiếp tục dùng Edge với giọng riêng theo ngôn ngữ. Vị trí nghe gồm audioId, provider, số giây và phần văn bản hiện hành. Cache PCM được lưu theo mảnh trên thiết bị, giới hạn 80 MB, không giải mã toàn bộ nhiều phút âm vào RAM. Nếu bản âm có trong cache, phát lại theo giây của chính bản đó. Khi thiếu bản âm, bắt đầu tại đoạn đã đánh dấu để tránh áp dụng thời gian của bản âm khác.

Các endpoint Gemini ghi `Gemini token usage` trong log backend theo loại thao tác, model và số token đầu vào, đầu ra, suy luận, tổng cộng khi API trả `usageMetadata`. Log không chứa nội dung bài, prompt hoặc API key. Các thao tác AI hiện giới hạn 60 request/phút cho mỗi tài khoản; hạn mức Gemini thực tế được áp dụng cho toàn bộ project Google.
- `GET|POST /api/vocabulary`
- `GET /api/vocabulary/search?name=...`
- `PATCH|DELETE /api/vocabulary/:id`

Trừ endpoint login và health check, mọi request phải có header
`Authorization: Bearer <token>`.

Access token hết hạn sau 15 phút và được cấp lại bằng refresh token trong cookie HttpOnly có hiệu lực 5 ngày. Mỗi lần đăng nhập bằng code tăng `tokenVersion` của tài khoản, nên phiên trên thiết bị khác bị thu hồi. Endpoint refresh chỉ xóa cookie khi token thực sự hết hạn hoặc không còn hợp lệ; lỗi cơ sở dữ liệu tạm thời không làm mất cookie.
