# EXAMINI — Nền tảng khảo thí trực tuyến ứng dụng AI

**Đồ án tốt nghiệp** — Đại học Tôn Đức Thắng (TDTU)

EXAMINI cho phép giáo viên xây ngân hàng câu hỏi (nhập tay, nhập từ Word/PDF/ảnh, sinh bằng AI), tạo đề theo ma trận,
tổ chức kỳ thi có giám sát, chấm điểm tự động + chấm tay có AI gợi ý, và xem thống kê có AI diễn giải.

## Kiến trúc

```
                       ┌──────────────────────────── Docker network ─────────────────────────────┐
 Trình duyệt ──► nginx (frontend, :80) ──/api──► api-gateway :8080 ──► eureka-server :8761 (đăng ký dịch vụ)
   React SPA     · phục vụ SPA, cache asset      · xác thực JWT        │
                 · header bảo mật                · giới hạn tần suất   ├─► auth-service          :8081  auth_db
                                                 · CORS                ├─► organization-service  :8088  organization_db
                                                                       ├─► question-bank-service :8082  question_bank_db + volume question_media
                                                                       ├─► exam-service          :8083  exam_db
                                                                       ├─► exam-session-service  :8084  exam_session_db + volume answer_audio, camera_data
                                                                       ├─► grading-service       :8085  grading_db
                                                                       ├─► analytics-service     :8086  analytics_db
                                                                       └─► notification-service  :8087  notification_db (email SMTP, Web Push)
                       RabbitMQ: sự kiện exam.attempt.* / grading.result.* … giữa các service (outbox)
                       Redis: phiên làm bài, khoá, cache · PostgreSQL 16: mỗi service một database (Flyway)
                       Gemini / OpenAI-compatible APIs: sinh câu hỏi, gợi ý chấm tự luận, đọc số liệu thống kê
                       └─────────────────────────────────────────────────────────────────────────┘
```

Giao kèo API và sự kiện giữa các service nằm trong [`contracts/`](contracts/).

| Thành phần | Công nghệ |
|---|---|
| Backend | Java 21, Spring Boot 3.3, Spring Cloud (Eureka, Gateway, OpenFeign) |
| Dữ liệu | PostgreSQL 16 (database-per-service, Flyway), Redis 7, RabbitMQ 3 |
| Bảo mật | JWT (access + refresh), Google Sign-In, phân quyền theo vai trò và theo tổ chức, token nội bộ riêng cho từng cặp service |
| Frontend | React 19, Vite, TypeScript, TanStack Query, biểu đồ SVG tự viết, PWA, song ngữ Việt/Anh |
| AI | Gemini (mặc định) → Ollama tự host → bộ sinh cục bộ không cần mạng; OCR Tesseract (vie+eng); nhận diện khuôn mặt chạy trên trình duyệt |
| Triển khai | Docker Compose, nginx, GitHub Actions CI |

## Tính năng theo vai trò

**Học sinh** — tham gia kỳ thi bằng mã/được giao/công khai; làm bài với 9 dạng câu hỏi (trắc nghiệm một đáp án, nhiều đáp án,
đúng/sai, đúng/sai theo nhóm, điền vào chỗ trống, nối cột, trả lời ngắn, tự luận, nói — ghi âm), câu hỏi có thể kèm
đoạn văn, ảnh, âm thanh; trên laptop làm bài bằng phím tắt (A–D, ←/→) và đánh dấu câu cần xem lại; đề luyện tập báo đúng/sai ngay.
Xem lại bài theo từng câu (lọc câu sai), **gia sư AI** giải thích vì sao sai dựa trên chính câu trả lời của mình và
**luyện thêm câu tương tự** do AI tạo (AI tự giải lại để loại câu có hai đáp án); trang **Tiến bộ** với biểu đồ và gợi ý ôn tập.
Thông báo trong web, email, trình duyệt; đồng bộ lịch thi với Google Calendar, iPhone, Outlook.

**Giáo viên** — ngân hàng câu hỏi nhiều kho, chia sẻ/đồng bộ; nhập từ Word/PDF/ảnh/Excel theo mẫu; **sinh câu hỏi bằng AI**
theo mức Bloom từ chủ đề, tài liệu hoặc link trang web/PDF (phương án nhiễu từ lỗi sai thường gặp, AI giải lại để kiểm tra đáp án,
bộ lọc chất lượng); **rà soát bằng AI** câu tự soạn (bắt đáp án đặt sai, câu mơ hồ); tạo đề từ ma trận/khung đề, có thể **mô tả đề
bằng một câu để AI điền ma trận**; in đề + phiếu trả lời theo mã đề; lịch thi tự mở/đóng, nhắc lịch; giám sát (toàn màn hình,
chuyển tab, camera); chấm tay có **AI gợi ý điểm** tự luận (đọc cả bài đọc, nhận xét điểm mạnh/cần cải thiện); thống kê đề (độ khó,
độ phân biệt) kèm nhận xét AI; xuất CSV/Moodle/Aiken/QTI 2.1. Trên laptop: tìm nhanh **Ctrl+K**, duyệt kho câu hỏi bằng ↑/↓.

**Tổ chức** — lớp/khoa/trường: mời thành viên, phân vai OWNER/ADMIN/MEMBER, quyền chấm, nhật ký; thêm cả tổ chức vào kỳ thi một lần.

**Quản trị** — quản lý tài khoản, trang **Thống kê hệ thống** (người dùng, kỳ thi, bài nộp theo ngày, phân bố câu hỏi).

## Chạy bằng Docker (khuyến nghị)

Trên Windows, mở Docker Desktop rồi chạy `start.bat`. Script tự build image, đợi các dịch vụ healthy, kiểm tra database
notification và nạp dữ liệu demo. Cần cài Python 3 để chạy bước seed.

Trên macOS/Linux, chạy:

```bash
set -e
export DOCKER_CONFIG="$HOME/.docker"
docker compose version
docker buildx version
docker compose -p datn up -d --wait --wait-timeout 600 postgres
docker compose -p datn exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres' < docker/postgres/ensure-notification-db.sql
docker compose -p datn up -d --build --wait --wait-timeout 600
python3 scripts/seed_demo.py
docker compose -p datn ps
```

Docker Desktop đặt Compose và Buildx trong `~/.docker/cli-plugins`. Nếu `DOCKER_CONFIG` đang trỏ tới thư mục khác,
Docker không tìm thấy plugin và có thể fallback sang builder cũ. Dùng `export DOCKER_CONFIG="$HOME/.docker"` trong
terminal trước khi chạy lệnh. Luôn giữ `-p datn` để Compose tìm đúng container/volume hiện có; bỏ tùy chọn này có thể
gây xung đột tên container. Không chạy bước seed nếu bất kỳ lệnh khởi động/build nào thất bại.

`docker compose build -d` không phải cú pháp hợp lệ: `-d` dùng với `up`, còn `build` chỉ build image. Lệnh gộp đúng là
`docker compose -p datn up -d --build`.

Máy mới chưa có `.env` thì giải mã `.env.enc` bằng `./scripts/secrets.sh unlock`; nếu không có file mã hoá, tạo `.env`
từ `.env.example` và điền cấu hình.
Seed cần tài khoản quản trị bootstrap (`AUTH_BOOTSTRAP_EMAIL` và `AUTH_BOOTSTRAP_PASSWORD`) trong `.env`. Lần đầu build
có thể mất vài phút; lần seed có thể mất thêm thời gian để tạo đề thi, bài làm và thống kê.

### Khắc phục lỗi Docker không build được trên macOS

Nếu lệnh build dừng với `error listing credentials` hoặc `docker-credential-desktop` trả `(-50)`, daemon và cấu hình
Compose có thể vẫn bình thường; lỗi nằm ở Docker Desktop credential helper/Keychain. Kiểm tra:

```bash
docker info --format 'Docker server: {{.ServerVersion}}'
printf 'DOCKER_CONFIG=%s\n' "${DOCKER_CONFIG:-<unset>}"
export DOCKER_CONFIG="$HOME/.docker"
docker compose version
docker buildx version
```

Nếu sau khi đặt `DOCKER_CONFIG` về `~/.docker` Buildx vẫn không có, cập nhật hoặc khởi động lại Docker Desktop; kiểm tra
lại hai lệnh `docker compose version` và `docker buildx version` trước khi build. Nếu build báo
`error listing credentials` hoặc credential helper trả `(-50)`:

1. Mở Docker Desktop → **Troubleshoot** → **Restart Docker Desktop**; sau đó thử lại.
2. Cập nhật Docker Desktop, đăng xuất rồi đăng nhập lại trong Docker Desktop.
3. Mở **Keychain Access**, kiểm tra keychain `login` đang được mở khóa. Nếu macOS hỏi quyền truy cập cho Docker Desktop,
   chỉ chấp thuận ứng dụng Docker Desktop chính thức. Không xoá toàn bộ Keychain hoặc các credential khác.
4. Chạy lại `docker buildx version`, sau đó build lại bằng `docker compose`; không dùng legacy builder với Dockerfile có
   `RUN --mount`.

Sau khi credential helper hoạt động, chạy lại từ thư mục gốc. Các lệnh dưới đây không xoá volume hay database đang có:

```bash
export DOCKER_CONFIG="$HOME/.docker"
docker compose -p datn up -d --wait --wait-timeout 600 postgres
docker compose -p datn exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres' < docker/postgres/ensure-notification-db.sql
docker compose -p datn up -d --build --wait --wait-timeout 600
python3 scripts/seed_demo.py
docker compose -p datn ps
```

Trên Windows, chạy lại `start.bat` sau khi credential helper đã hết lỗi; script sẽ build và seed tự động. Nếu lệnh
kiểm tra đã thành công nhưng build vẫn báo lỗi, xem log dịch vụ bằng `docker compose -p datn logs --tail=100`.

**Khoá bí mật (.env).** Repo chỉ chứa `.env.enc` — bản mã hoá AES-256 của `.env` (khoá AI, mật khẩu CSDL, JWT…), nên
máy quét khoá của GitHub/Google/Groq không đọc được và không tự khoá. Mật khẩu giải mã được gửi riêng cho thành viên,
không nằm trên repo; `start.sh`/`start.bat` tự giải mã khi chưa có `.env`. Sửa `.env` xong thì chạy
`./scripts/secrets.sh lock` và commit `.env.enc`. Cài mới không có mật khẩu: `cp .env.example .env` rồi tự điền.

Mở **http://localhost** (hoặc `http://localhost:${WEB_PORT}` nếu đã đổi `WEB_PORT`). nginx chuyển `/api/*` tới gateway
nên trình duyệt chỉ cần một địa chỉ. Các cổng phụ trợ: Eureka `8761`, Gateway `8080`, RabbitMQ UI `15673`.

AI là tuỳ chọn và có thể dùng hoàn toàn miễn phí. Các nguồn được thử lần lượt, hết lượt ở nguồn này thì chuyển nguồn sau:
bất kỳ API tương thích OpenAI (`AI_OPENAI_URL/KEY/MODEL`, ví dụ Groq hoặc mô hình `:free` của OpenRouter) → Gemini
(`GEMINI_API_KEY`, miễn phí ở Google AI Studio) → bộ sinh theo luật không cần mạng. Khi không có tài liệu giáo viên, Tavily
(`TAVILY_API_KEY`) được dùng để tìm kiến thức chuyên sâu rồi tự fallback về Wikipedia nếu thiếu key/lỗi quota; tối đa ba
câu mẫu công khai từ Hugging Face được ghép với câu mẫu nội bộ khi có mạng. Câu hỏi AI sinh ra luôn qua bộ lọc chất lượng
(câu nhắc tới tài liệu học sinh không thấy, phương án nhiễu quá giống nhau, đề lộ đáp án, câu gần trùng) và được một
mô hình giải lại để phát hiện đáp án sai trước khi giáo viên duyệt. Xem ví dụ cấu hình trong `.env.example`.

### Dữ liệu demo

`start.bat` tự chạy bước này sau khi Docker build thành công. Trên macOS/Linux hoặc khi muốn nạp lại thủ công, chạy:

```bash
python3 scripts/seed_demo.py   # sau khi mọi container healthy; nếu đã seed, script sẽ không tạo trùng
```

Tạo qua API thật nên mọi service đều có dữ liệu khớp nhau: 4 giáo viên, 24 học sinh thuộc 2 lớp (tổ chức), 4 môn với
~54 câu hỏi đủ mọi dạng (có câu kèm hình, bài đọc dùng chung), 9 đề thi ở mọi trạng thái (đã thi + công bố điểm, đang chờ
chấm tự luận, đang mở, vào bằng mã, đã lên lịch, bản nháp), bài làm và điểm của học sinh trải đều 26 ngày gần nhất để các
biểu đồ Tiến bộ / Thống kê có dữ liệu. Mật khẩu chung `Examini@2026`:

| Vai trò | Tài khoản |
|---|---|
| Giáo viên | `gv.toan@examini.demo`, `gv.anh@examini.demo`, `gv.ly@examini.demo`, `gv.hoa@examini.demo` |
| Học sinh | `hs01@examini.demo` … `hs24@examini.demo` (hs01–12 nhóm A, hs13–24 nhóm B) |
| Admin | tài khoản bootstrap trong `.env` |

Chỉ dùng cho môi trường demo/phát triển. Để tạo lại dữ liệu demo, cần xoá dữ liệu hiện tại trước (lệnh sau xoá tất cả
database và volume của project `datn`): `docker compose -p datn down -v && docker compose -p datn up -d --build --wait && python3 scripts/seed_demo.py`.

## Phát triển cục bộ

```bash
docker compose -p datn up -d postgres redis rabbitmq eureka-server   # hạ tầng
mvn -pl auth-service spring-boot:run                          # chạy service đang sửa (tương tự cho service khác)
cd frontend && npm ci && npm run dev                          # http://localhost:3000, proxy API về gateway :8080
```

Để sửa frontend và tự cập nhật trên trình duyệt mà không rebuild image nginx sau mỗi thay đổi,
chạy Vite trong Docker bằng file override:

```bash
docker compose -p datn -f docker-compose.yml -f docker-compose.dev.yml --profile dev up -d frontend-dev
```

Mở **http://localhost:3000**. Mã nguồn `frontend/` được mount trực tiếp và Vite HMR tự cập nhật khi lưu file.
Dừng chế độ này bằng `docker compose -p datn -f docker-compose.yml -f docker-compose.dev.yml --profile dev down`.
Chế độ production tại **http://localhost** vẫn dùng image nginx và chỉ cần rebuild khi muốn kiểm tra bản đóng gói.

## Kiểm thử

```bash
mvn test                                  # toàn bộ backend (cần PostgreSQL local; xem .github/workflows/ci.yml)
cd frontend && npx tsc -b && npx oxlint && node --test tests/*.test.mjs && npm run build
```

**Kiểm thử đầu-cuối (end-to-end)** chạy trên hệ thống thật đã seed, đi qua nginx như trình duyệt thật
(`frontend/e2e/demo.e2e.mjs`): đăng nhập mọi tài khoản demo, phân quyền qua gateway, dữ liệu khớp giữa các service,
sinh câu hỏi AI (kể cả khi không có mạng), học sinh xem kết quả/tiến bộ, vào đề bằng mã và luyện tập có báo đúng/sai,
lịch thi + tệp .ics, xem lại bài với gia sư AI, làm bài bằng phím tắt và đánh dấu câu, giáo viên chấm tự luận, đổi lịch
thi → học sinh nhận thông báo (kiểm tra cả màn hình điện thoại), tìm nhanh Ctrl+K, rà soát câu hỏi bằng AI, xuất QTI 2.1
và trang thống kê của quản trị:

```bash
docker compose -p datn up -d && python3 scripts/seed_demo.py
cd frontend && npx playwright install chromium         # lần đầu
E2E_BASE_URL=http://localhost:${WEB_PORT:-80} npm run e2e
# thêm E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD (tài khoản bootstrap) để chạy cả phần quản trị; E2E_HEADED=1 để xem trình duyệt
```

Bộ test chỉ thêm dữ liệu (một lượt làm bài, một bài được chấm, lịch thi lùi 15 phút) nên chạy lại được nhiều lần;
phần nào đã dùng hết dữ liệu demo (hết lượt làm, hết bài chờ chấm) sẽ báo *bỏ qua* kèm lý do thay vì báo lỗi.

CI (GitHub Actions) chạy test backend với PostgreSQL/Redis/Mailpit, kiểm tra kiểu + lint + test + build frontend, và build toàn bộ image Docker.

## Vận hành

- **Sao lưu:** `./scripts/backup.sh` → `backups/<thời gian>/` (mọi database + file đính kèm, giữ 14 bản).
  Khôi phục: `./scripts/backup.sh --restore backups/<thời gian>`.
- **Admin đầu tiên:** `AUTH_BOOTSTRAP_EMAIL` + `AUTH_BOOTSTRAP_PASSWORD` (≥ 16 ký tự). Bootstrap không nâng quyền
  tài khoản học sinh/giáo viên trùng email; sau khi tạo xong có thể xoá khỏi `.env`.
- **Giới hạn tần suất (gateway, theo địa chỉ IP):** quên/đặt lại mật khẩu 20/phút, đăng nhập/đăng ký 300/phút,
  gọi AI 60/phút, tải file 600/phút — đủ rộng cho cả lớp dùng chung một IP trường, vẫn chặn được dò mật khẩu/spam hàng loạt
  (khoá theo tài khoản vẫn do auth-service đảm nhận). Vượt ngưỡng trả `429` kèm `Retry-After`. Chỉnh bằng biến
  `GATEWAY_RATE_LIMIT_SIGN_IN_PER_MINUTE`… hoặc tắt bằng `GATEWAY_RATE_LIMIT_ENABLED=false`.
- **Ảnh camera giám sát** tự xoá sau `CAMERA_RETENTION_DAYS` ngày kể từ hạn thi.
- **Nâng cấp từ bản cũ:** volume file đính kèm tạo trước bản sửa quyền thư mục thuộc root nên service không ghi được;
  chạy một lần `docker compose -p datn exec -u 0 question-bank-service chown -R appuser:appgroup /data` và
  `docker compose -p datn exec -u 0 exam-session-service chown -R appuser:appgroup /data`.
- **Production:** đặt `APP_BASE_URL` đúng tên miền, cấu hình SMTP, `AUTH_RESET_LOG_LINKS=false`, đặt HTTPS phía trước nginx.

## Cấu trúc thư mục

```
├── docker-compose.yml         toàn bộ hệ thống (14 container)
├── .env.example               biến môi trường (không commit .env)
├── pom.xml                    Maven multi-module
├── contracts/                 giao kèo API/sự kiện giữa các service
├── docker/postgres/           script tạo database
├── scripts/                   backup.sh (sao lưu/khôi phục)
├── eureka-server/  api-gateway/
├── auth-service/  organization-service/  question-bank-service/
├── exam-service/  exam-session-service/  grading-service/
├── analytics-service/  notification-service/
└── frontend/                  React SPA + Dockerfile/nginx
```

## Nguyên tắc code

- Mỗi service có `Dockerfile` multi-stage, healthcheck qua `/actuator/health`.
- Flyway migration, không dùng `ddl-auto: update`; mỗi service chỉ đọc database của mình.
- Bean Validation trên mọi request body; lỗi trả về RFC 7807 Problem Details.
- Không hardcode secret — mọi khoá lấy từ `.env`; token nội bộ khác nhau cho từng kênh service-to-service.

## Ghi nhận

Phần kiểm tra chất lượng câu hỏi AI tham khảo ý tưởng (không sao chép mã) từ các dự án mã nguồn mở giấy phép MIT:
[SemanticQAGen](https://github.com/StephenGenusa/semantic-qa-gen) (lọc câu nhắc tới tài liệu nguồn, chống trùng, kiểm tra
lại đáp án bằng mô hình) và [Questgen.ai](https://github.com/ramsrigouthamg/Questgen.ai) (lọc phương án nhiễu quá giống nhau).
