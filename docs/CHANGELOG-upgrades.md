# Nâng cấp hệ thống chat — 6 thay đổi chính

Tài liệu này tổng hợp sáu cải tiến lớn đã được áp dụng vào ứng dụng chat, gồm mục tiêu, thay đổi kỹ thuật, ảnh hưởng, và cách kiểm thử.

## 1) ACK + Fallback (xác nhận gửi/giao và xử lý offline)
- Mục tiêu
  - Cho người gửi thấy trạng thái tin: gửi (✓), đã giao (✓✓), và đảm bảo không mất tin khi người nhận offline.
- Thay đổi chính
  - Server phát ACK theo sự kiện `send-msg` (callback `{ received, delivered }`).
  - Khi người nhận online: đẩy realtime `msg-recieve { msg, from, clientId }`.
  - Khi người nhận offline: xếp hàng chờ `pendingMessages` và phát lại khi họ kết nối.
  - Người nhận khi nhận tin sẽ emit `msg-delivered { to, clientId }` để người gửi nâng trạng thái thành "đã giao".
  - Client gắn `clientId` (UUID) cho từng tin, theo dõi và hiển thị trạng thái.
- Ảnh hưởng API/UI
  - Không đổi shape REST. Bổ sung sự kiện socket: `msg-recieve`, `msg-delivered`, ACK callback của `send-msg`.
  - UI hiển thị ".../✓/✓✓" cho tin của chính mình.
- Kiểm thử nhanh
  - Mở 2 trình duyệt A, B. A gửi cho B: A thấy "✓✓" nếu B online, "✓" nếu B offline; khi B online lại, A chuyển sang "✓✓".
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
  - Trên trình duyệt B đặt Network = Offline < 120s, A tiếp tục gửi tin. B bật lại mạng, thấy tin "nhảy" vào ngay; A chuyển trạng thái "✓✓".
- Files
  - `server/socket.js`
  - `public/package.json` (nâng `socket.io-client` để hỗ trợ CSR)

## 3) Index + Pagination cho truy vấn hội thoại nhanh
- Mục tiêu
  - Tối ưu lấy lịch sử hội thoại 1-1, giảm độ trễ khi dữ liệu lớn.
- Thay đổi chính
  - Thêm trường `conversationKey = "${minUserId}:${maxUserId}"` vào Message.
  - Thêm index: `{ conversationKey: 1, updatedAt: -1, _id: -1 }` phục vụ phân trang cursor-based: tham số `limit`, `before`, `beforeId`.
  - API `getMessages` hỗ trợ phân trang cursor-based: tham số `limit`, `before`, `beforeId`.
  - Giữ tương thích: trả về theo thứ tự tăng dần cho UI; hợp nhất dữ liệu "legacy" chưa có `conversationKey` để không "mất" tin.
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

## 5) Microservices Architecture Migration
- Mục tiêu
  - Chuyển đổi từ kiến trúc monolithic sang microservices để tăng khả năng mở rộng, bảo trì và triển khai độc lập.
- Bounded Contexts
  - **Auth Service**: Xử lý đăng ký, đăng nhập, đăng xuất. Domain: user authentication.
  - **User Service**: Quản lý thông tin người dùng, danh sách bạn bè, avatar. Domain: user profiles and contacts.
  - **Chat Service**: Quản lý tin nhắn, realtime chat qua Socket.IO. Domain: messaging and realtime communication.
- Thay đổi kỹ thuật
  - Tách `server/` thành ba service riêng: `services/auth-service/`, `services/user-service/`, `services/chat-service/`.
  - Mỗi service có cấu trúc: `src/` (models, controllers, routes), `package.json`, `Dockerfile`.
  - Models định nghĩa cục bộ cho mỗi service (userModel trong auth, user, chat; messageModel trong chat).
  - Controllers và routes tách theo domain.
  - Socket.IO chỉ trong chat-service.
  - Thêm NGINX làm API Gateway: proxy requests từ port 80 đến đúng service (auth:5001, user:5002, chat:5003).
  - Cập nhật Docker Compose: thêm services cho auth, user, chat, nginx, mongodb, redis.
  - Frontend cập nhật API routes để gọi qua localhost:80 (nginx proxy).
- Ảnh hưởng API/UI
  - API endpoints giữ nguyên shape, nhưng giờ qua nginx proxy.
  - Socket.IO giờ qua chat-service, proxy qua nginx.
  - UI không đổi, vẫn hoạt động như trước.
- Kiểm thử
  - Chạy `docker-compose up` để khởi động tất cả services.
  - Test từng API: login/register qua auth, allusers/setavatar qua user, messages qua chat.
  - Test realtime chat: gửi tin qua socket.
- Files
  - Services: `services/auth-service/`, `services/user-service/`, `services/chat-service/`
  - NGINX: `nginx/nginx.conf`, `nginx/Dockerfile`
  - Docker: `docker-compose.yml`
  - Client: `public/src/utils/APIRoutes.js`, `public/src/pages/Chat.jsx`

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
- Với microservices, đảm bảo MongoDB và Redis chia sẻ dữ liệu nếu cần (hiện tại mỗi service dùng chung DB instance).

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

## 6) Redis Caching cho Danh sách Bạn bè và Lịch sử Chat
- Mục tiêu
  - Giảm tải cho database và tăng tốc độ phản hồi cho dữ liệu truy cập thường xuyên như danh sách bạn bè và lịch sử chat gần đây.
- Thay đổi chính
  - Thêm Redis client vào user-service và chat-service.
  - Cache danh sách bạn bè: Key `friends:{userId}`, TTL 1 giờ. Trong `getAllUsers`, check cache trước, nếu miss thì query DB và cache.
  - Cache lịch sử chat gần đây: Key `recentMsgs:{conversationKey}`, chứa 10 tin nhắn gần nhất. Trong `getMessages`, nếu không pagination và limit <=10, check cache. Trong `addMessage`, update cache bằng cách push tin mới và trim.
  - Sử dụng cache-aside pattern: Cache miss thì query DB, cache hit thì trả ngay.
- Ảnh hưởng API/UI
  - API response không đổi, nhưng tốc độ nhanh hơn cho cache hit.
  - UI không thay đổi, nhưng load nhanh hơn khi xem danh sách bạn hoặc tin nhắn gần.
- Kiểm thử
  - Test `getAllUsers`: Lần đầu query DB (cache miss), lần sau trả từ cache (cache hit).
  - Test `getMessages`: Cho conversation mới, query DB; sau khi gửi tin, cache được update.
  - Monitor Redis: Kiểm tra keys `friends:*` và `recentMsgs:*`.
- Files
  - User Service: `services/user-service/src/redis.js`, `services/user-service/src/controllers/userController.js`, `services/user-service/package.json`
  - Chat Service: `services/chat-service/src/redis.js`, `services/chat-service/src/controllers/messageController.js`, `services/chat-service/package.json`
  - Docker: `docker-compose.yml` (thêm REDIS_URL env)
## 9) Thêm Tính Năng Tìm Kiếm Bạn Bè với Text Index
- Mục tiêu
  - Cho phép tìm kiếm bạn bè theo username hoặc email, tăng UX.
- Thay đổi chính
  - Thêm text index trên username và email trong User model.
  - Cập nhật getAllUsers: Support query param ?search=term, dùng $text search, limit 50 results.
  - Cache riêng cho searches: key `friends:{userId}:search:{search}`.
- Ảnh hưởng API/UI
  - API getAllUsers giờ support search, response limit 50.
  - UI có thể thêm search bar để filter friends.
- Kiểm thử
  - Test search: GET /api/auth/allusers/:id?search=john, check results match username/email.
  - Cache: Search lần đầu query DB, lần sau cache hit.
  - Index: db.users.getIndexes() show text index.
- Files
  - Model: `services/user-service/src/models/userModel.js` (text index)
  - Controller: `services/user-service/src/controllers/userController.js` (search logic)
  - Route: `services/user-service/src/routes/user.js` (comment update)
