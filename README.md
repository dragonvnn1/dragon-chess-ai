# DRAGON CHESS AI V1.0 ONLINE

Web cờ vua tiếng Việt dùng Supabase và Stockfish. Kho mã có ứng dụng Vite, edge function và bản nâng cấp schema. Các bản SQL trong `supabase/migrations` áp dụng theo thứ tự tên file trên bảy bảng hiện có của project **dragon-chess-ai** (`bqtzkcluxqhvexbyzuht`). Không chạy trên project khác. Không chạy lại migration đã áp dụng.

## Chạy mã nguồn

Dùng Node.js 22 trở lên. Chạy `npm ci`, `npm test`, rồi `npm run dev`. Chạy `npm run build` để tạo thư mục `dist`. URL và publishable key trong `config.js` dành cho trình duyệt. Khóa service role nằm trong cấu hình mặc định của Edge Functions.

Stockfish 19 Lite Single chạy trong Web Worker trên thiết bị người chơi. Mã nguồn, giấy phép GPLv3 và chỉ dẫn biên dịch của binary có tại [stockfish.js](https://github.com/nmrugg/stockfish.js/tree/v19.0.1). Nước đi online được kiểm tra riêng bằng Chess.js trên Edge Function. Classic ẩn bộ công cụ AI tích hợp. Website không có bộ phát hiện công cụ bên ngoài.

## Tạo tài khoản Owner đầu tiên

1. Đăng ký qua website, xác minh email và đăng nhập một lần để tạo hồ sơ. Nếu SMTP mặc định của Supabase từ chối địa chỉ ngoài nhóm dự án, quản trị viên có thể tạo người dùng đã xác nhận trong Authentication → Users và chia sẻ cách đăng nhập an toàn.
2. Trong Supabase Dashboard, mở đúng project [dragon-chess-ai](https://supabase.com/dashboard/project/bqtzkcluxqhvexbyzuht) và sao chép UUID của tài khoản đã xác minh từ Authentication → Users.
3. Trong SQL Editor của project đó, thay chuỗi dưới đây bằng UUID vừa kiểm tra và chạy một lần.

```sql
insert into public.user_roles (user_id, role)
values ('UUID_TAI_KHOAN_DA_XAC_MINH', 'owner')
on conflict (user_id) do update set role = excluded.role;
```

4. Đăng xuất rồi đăng nhập lại và kiểm tra mục **Quản trị**. Owner có thể cấp hoặc đổi quyền người khác. Người chơi không thể tự sửa bảng quyền.

## Chạy kiểm thử online

`live-check.mjs` dùng ba tài khoản QA riêng, lần lượt là Owner và hai Player mới. Đặt `DRAGON_TEST_USERS` là mảng JSON chứa ba object có `email` và `password`, sau đó chạy `node live-check.mjs`. Suite tạo trận, sửa Elo và kiểm tra khóa một tài khoản QA. Dùng tài khoản thử nghiệm riêng.

Quản trị viên có thể hủy trận đang diễn ra từ mục **Quản trị**. Hệ thống giữ nguyên Elo, báo hủy cho cả hai người chơi qua Realtime và ghi lý do vào nhật ký. Chạy `tests/online-transactions.sql` trên project cờ để kiểm tra giao dịch hủy, xin hòa và hết giờ.
