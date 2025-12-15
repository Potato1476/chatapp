# Nâng cấp hệ thống chat — 5 thay đổi chính

Tài liệu này tổng hợp năm cải tiến lớn đã được áp dụng vào ứng dụng chat, gồm mục tiêu, thay đổi kỹ thuật, ảnh hưởng, và cách kiểm thử.

## 1) ACK + Fallback (xác nhận gửi/giao và xử lý offline)
- Mục tiêu
  - Cho người gửi thấy trạng thái tin: gửi (✓), đã giao (✓✓), và đảm bảo không mất tin khi người nhận offline.
- Thay đổi chính
  - Server phát ACK theo sự kiện `send-msg` (callback `{ received, delivered }`).
  - Khi người nhận online: đẩy realtime `msg-recieve { msg, from, clientId }`.
  - Khi người nhận offline: xếp hàng chờ `pendingMessages` và phát lại khi họ kết nối.
  - Người nhận khi nhận tin sẽ emit `msg-delivered { to, clientId }` để người gửi nâng trạng thái thành “đã giao”.
  - Client gắn `clientId` (UUID) cho từng tin, theo dõi và hiển thị trạng thái.
- Ảnh hưởng API/UI
  - Không đổi shape REST. Bổ sung sự kiện socket: `msg-recieve`, `msg-delivered`, ACK callback của `send-msg`.
  - UI hiển thị “…/✓/✓✓” cho tin của chính mình.
- Kiểm thử nhanh
  - Mở 2 trình duyệt A, B. A gửi cho B: A thấy “✓✓” nếu B online, “✓” nếu B offline; khi B online lại, A chuyển sang “✓✓”.
- Files
  - Server: `server/socket.js`, `server/index.js`
  - Client: `public/src/components/ChatContainer.jsx`, `public/src/pages/Chat.jsx`

## 2) Connection State Recovery (CSR)
- Mục tiêu
  - Khôi phục các sự kiện realtime bị lỡ khi client rớt mạng ngắn hạn, không cần reload.
- Thay đổi chính
  - Bật `connectionStateRecovery` khi khởi tạo Socket.IO.
  - Tùy chỉnh thời gian tối đa mất kết nối qua env `SIO_MAX_DISCONNECT_MS` (mặc định 120000ms).
- Kiểm thử nhanh
  - Trên trình duyệt B đặt Network = Offline < 120s, A tiếp tục gửi tin. B bật lại mạng, thấy tin “nhảy” vào ngay; A chuyển trạng thái “✓✓”.
- Files
  - `server/socket.js`
  - `public/package.json` (nâng `socket.io-client` để hỗ trợ CSR)

## 3) Index + Pagination cho truy vấn hội thoại nhanh
- Mục tiêu
  - Tối ưu lấy lịch sử hội thoại 1-1, giảm độ trễ khi dữ liệu lớn.
- Thay đổi chính
  - Thêm trường `conversationKey = "${minUserId}:${maxUserId}"` vào Message.
  - Thêm index: `{ conversationKey: 1, updatedAt: -1, _id: -1 }` phục vụ phân trang theo thời gian (desc) với tie-breaker `_id`.
  - API `getMessages` hỗ trợ phân trang cursor-based: tham số `limit`, `before`, `beforeId`.
  - Giữ tương thích: trả về theo thứ tự tăng dần cho UI; hợp nhất dữ liệu “legacy” chưa có `conversationKey` để không “mất” tin.
- Kiểm thử / benchmark
  - Script: `server/scripts/benchmark-messages.js` (seed, đo trước/sau index, LIMIT mặc định 50).
  - Kết quả mẫu: từ ~126ms xuống ~1.38ms/50 tin sau khi có index và phân trang.
- Files
  - Model: `server/models/messageModel.js`
  - Controller: `server/controllers/messageController.js`
  - Benchmark: `server/scripts/benchmark-messages.js`
  - Backfill: `server/scripts/backfill-conversationKey.js`

## 4) Middleware (Express + Socket.IO)
- Mục tiêu
  - Tăng quan sát, bảo vệ cơ bản và xác thực realtime.
- Express middleware
  - Logger nhẹ: log METHOD URL STATUS TIMEms cho mọi request.
  - JSON parser giới hạn kích thước (`100kb`).
  - Rate-limit in-memory cho `/api/*` (cửa sổ 60s, tối đa 120 req/IP).
  - Error handler tập trung trả 500 JSON.
- Socket.IO middleware
  - Xác thực `handshake.auth.userId` phải hợp lệ và tồn tại trong DB; gắn vào `socket.data.userId`.
  - Chặn gửi nếu `data.from !== userId` (FORBIDDEN) hoặc quá tốc độ (token bucket: 30 capacity, refill 15/s).
- Files
  - Express: `server/index.js`
  - Socket.IO: `server/socket.js`, client cấu hình `auth` tại `public/src/pages/Chat.jsx`

## 5) Chuyển đổi kiến trúc từ Monolithic sang Microservices
- Mục tiêu
  - Tách biệt bounded contexts để dễ maintain, scale và deploy độc lập. Phân tích: Auth (xác thực), User (profile/contacts), Chat (messages/realtime).
- Thay đổi chính
  - Tách `server/` thành 3 services: `auth-service/` (login/register/logout), `user-service/` (allusers/setavatar), `chat-service/` (messages + socket realtime).
  - Tạo `shared/models/` cho schema dùng chung (userModel, messageModel) để tránh duplicate.
  - Mỗi service có `package.json`, `Dockerfile`, cấu trúc riêng (routes/, controllers/), expose port riêng (5001/5002/5003).
  - Cập nhật `docker-compose.yml`: thêm services cho auth/user/chat, mongodb, redis, nginx proxy.
  - Nginx proxy requests: `/api/auth/` → auth-service, `/api/user/` → user-service, `/api/messages/` + `/socket.io/` → chat-service, `/` → front.
  - Frontend: thay host từ `localhost:5000` thành `localhost` (nginx port 80), cập nhật routes cho user-service.
- Ảnh hưởng API/UI
  - API endpoints giữ nguyên shape, nhưng giờ qua nginx proxy. Socket realtime vẫn hoạt động qua `/socket.io/`.
  - UI không đổi, truy cập qua `http://localhost`.
- Kiểm thử nhanh
  - Chạy `docker-compose up --build`. Truy cập `http://localhost` để test login/register/chat. Kiểm tra logs từng service.
- Files
  - Services: `auth-service/`, `user-service/`, `chat-service/`, `shared/models/`
  - Config: `docker-compose.yml`, `nginx.conf`
  - Client: `public/src/utils/APIRoutes.js`

---

## Phụ lục: API/Socket tham khảo
- REST
  - `POST /api/messages/getmsg` body: `{ from, to, limit?, before?, beforeId? }`
  - `POST /api/messages/addmsg` body: `{ from, to, message }`
  - `GET  /ping` → `{ msg: "Ping Successful" }`
- Socket events
  - Client → Server: `add-user(userId)`, `send-msg({ to, from, msg, clientId }, ack)`, `msg-delivered({ to, clientId })`, `chat-opened({ from, to })`
  - Server → Client: `msg-recieve({ msg, from, clientId })`, `msg-delivered({ clientId })`, `chat-delivered({ with })`

## Ghi chú vận hành
- Khuyến nghị chạy backfill `conversationKey` cho dữ liệu cũ: `node server/scripts/backfill-conversationKey.js` (môi trường dev/staging trước).
- Đảm bảo index đã sync: server log "Messages indexes synced" hoặc tạo thủ công trên Mongo.
- Khi bật CSR ở môi trường nhiều instance, cần adapter phân tán; hiện tại dự án mặc định single-instance (không bật Redis adapter).
- Với microservices, monitor từng service riêng; dùng Redis cho state sharing nếu scale chat-service.

## 1) ACK + Fallback (xác nhận gửi/giao và xử lý offline)
- Mục tiêu
  - Cho người gửi thấy trạng thái tin: gửi (✓), đã giao (✓✓), và đảm bảo không mất tin khi người nhận offline.
- Thay đổi chính
  - Server phát ACK theo sự kiện `send-msg` (callback `{ received, delivered }`).
  - Khi người nhận online: đẩy realtime `msg-recieve { msg, from, clientId }`.
  - Khi người nhận offline: xếp hàng chờ `pendingMessages` và phát lại khi họ kết nối.
  - Người nhận khi nhận tin sẽ emit `msg-delivered { to, clientId }` để người gửi nâng trạng thái thành “đã giao”.
  - Client gắn `clientId` (UUID) cho từng tin, theo dõi và hiển thị trạng thái.
- Ảnh hưởng API/UI
  - Không đổi shape REST. Bổ sung sự kiện socket: `msg-recieve`, `msg-delivered`, ACK callback của `send-msg`.
  - UI hiển thị “…/✓/✓✓” cho tin của chính mình.
- Kiểm thử nhanh
  - Mở 2 trình duyệt A, B. A gửi cho B: A thấy “✓✓” nếu B online, “✓” nếu B offline; khi B online lại, A chuyển sang “✓✓”.
- Files
  - Server: `server/socket.js`, `server/index.js`
  - Client: `public/src/components/ChatContainer.jsx`, `public/src/pages/Chat.jsx`

## 2) Connection State Recovery (CSR)
- Mục tiêu
  - Khôi phục các sự kiện realtime bị lỡ khi client rớt mạng ngắn hạn, không cần reload.
- Thay đổi chính
  - Bật `connectionStateRecovery` khi khởi tạo Socket.IO.
  - Tùy chỉnh thời gian tối đa mất kết nối qua env `SIO_MAX_DISCONNECT_MS` (mặc định 120000ms).
- Kiểm thử nhanh
  - Trên trình duyệt B đặt Network = Offline < 120s, A tiếp tục gửi tin. B bật lại mạng, thấy tin “nhảy” vào ngay; A chuyển trạng thái “✓✓”.
- Files
  - `server/socket.js`
  - `public/package.json` (nâng `socket.io-client` để hỗ trợ CSR)

## 3) Index + Pagination cho truy vấn hội thoại nhanh
- Mục tiêu
  - Tối ưu lấy lịch sử hội thoại 1-1, giảm độ trễ khi dữ liệu lớn.
- Thay đổi chính
  - Thêm trường `conversationKey = "${minUserId}:${maxUserId}"` vào Message.
  - Thêm index: `{ conversationKey: 1, updatedAt: -1, _id: -1 }` phục vụ phân trang theo thời gian (desc) với tie-breaker `_id`.
  - API `getMessages` hỗ trợ phân trang cursor-based: tham số `limit`, `before`, `beforeId`.
  - Giữ tương thích: trả về theo thứ tự tăng dần cho UI; hợp nhất dữ liệu “legacy” chưa có `conversationKey` để không “mất” tin.
- Kiểm thử / benchmark
  - Script: `server/scripts/benchmark-messages.js` (seed, đo trước/sau index, LIMIT mặc định 50).
  - Kết quả mẫu: từ ~126ms xuống ~1.38ms/50 tin sau khi có index và phân trang.
- Files
  - Model: `server/models/messageModel.js`
  - Controller: `server/controllers/messageController.js`
  - Benchmark: `server/scripts/benchmark-messages.js`
  - Backfill: `server/scripts/backfill-conversationKey.js`

## 4) Middleware (Express + Socket.IO)
- Mục tiêu
  - Tăng quan sát, bảo vệ cơ bản và xác thực realtime.
- Express middleware
  - Logger nhẹ: log METHOD URL STATUS TIMEms cho mọi request.
  - JSON parser giới hạn kích thước (`100kb`).
  - Rate-limit in-memory cho `/api/*` (cửa sổ 60s, tối đa 120 req/IP).
  - Error handler tập trung trả 500 JSON.
- Socket.IO middleware
  - Xác thực `handshake.auth.userId` phải hợp lệ và tồn tại trong DB; gắn vào `socket.data.userId`.
  - Chặn gửi nếu `data.from !== userId` (FORBIDDEN) hoặc quá tốc độ (token bucket: 30 capacity, refill 15/s).
- Files
  - Express: `server/index.js`
  - Socket.IO: `server/socket.js`, client cấu hình `auth` tại `public/src/pages/Chat.jsx`

---

## Phụ lục: API/Socket tham khảo
- REST
  - `POST /api/messages/getmsg` body: `{ from, to, limit?, before?, beforeId? }`
  - `POST /api/messages/addmsg` body: `{ from, to, message }`
  - `GET  /ping` → `{ msg: "Ping Successful" }`
- Socket events
  - Client → Server: `add-user(userId)`, `send-msg({ to, from, msg, clientId }, ack)`, `msg-delivered({ to, clientId })`, `chat-opened({ from, to })`
  - Server → Client: `msg-recieve({ msg, from, clientId })`, `msg-delivered({ clientId })`, `chat-delivered({ with })`

## Ghi chú vận hành
- Khuyến nghị chạy backfill `conversationKey` cho dữ liệu cũ: `node server/scripts/backfill-conversationKey.js` (môi trường dev/staging trước).
- Đảm bảo index đã sync: server log "Messages indexes synced" hoặc tạo thủ công trên Mongo.
- Khi bật CSR ở môi trường nhiều instance, cần adapter phân tán; hiện tại dự án mặc định single-instance (không bật Redis adapter).

