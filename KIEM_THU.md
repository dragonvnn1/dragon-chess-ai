# Báo cáo kiểm thử DRAGON CHESS AI

Ngày 07/12/2026 theo giờ Việt Nam. Supabase project `bqtzkcluxqhvexbyzuht`, Singapore. Website công khai tại https://dragon-chess-ai.moonlitmarshmallow3.chatgpt.site/.

| Hạng mục | Kết quả |
| --- | --- |
| Build | Vite build thành công. Stockfish Lite Single, WASM và giấy phép có trong bộ build. |
| Luật cờ | 2 test tự động đạt. Bao phủ nước bất hợp lệ, chiếu hết, nhập thành, bắt tốt qua đường, phong cấp quân mã và lặp lại ba lần. |
| Hai người đấu online | Ba tài khoản QA đã xác nhận được dùng cho hai người thi đấu và một bên ngoài phòng. Ván Classic hoàn thành sau bốn lượt `f2f3 e7e5 g2g4 d8h4`. |
| Đồng bộ | Trình khách đối thủ nhận revision 1 qua Supabase Realtime. Máy chủ từ chối người ngoài, nước sai lượt và nước sai luật. |
| Khôi phục | Hủy kênh Realtime và tạo trình khách đăng nhập mới. Trình khách mới đọc đủ ba nước trước khi gửi nước thứ tư. |
| RLS và phân quyền | Người ngoài không đọc được phòng. Player bị chặn ghi nước trực tiếp, tự cấp Owner, gọi quản trị và tạo Owner AI. Security Advisor báo một mục INFO cho bảng log chỉ truy cập qua máy chủ và cảnh báo tính năng kiểm tra mật khẩu rò rỉ đang tắt. |
| Consent và Elo | Owner AI cho khách vào trực tiếp và chỉ ghi nhận lựa chọn của chủ phòng. Full AI yêu cầu khách đồng ý và lưu hai xác nhận. Ván Classic trừ 12 điểm Elo ở bên thua. Ván Owner AI không đổi Elo. Kiểm tra giới hạn người nhận và từ chối lời mời Full AI. |
| Quản trị và bạn bè | Owner xem thống kê, khóa và mở khóa tài khoản thử. Tài khoản bị khóa nhận 403 từ endpoint. Gửi và chấp nhận kết bạn thành công. Tài khoản, trận và log thử đã được dọn. |
| Trình duyệt máy tính | Xác minh website đã xuất bản. Stockfish đáp lại e4 bằng e6 ở lần thử. Phân tích trả ba phương án, đổi sang giao diện sáng thành công. |
| Giao diện hẹp | Kiểm tra bản local với iframe 390 px. Bàn cờ có 64 ô, giữ tỷ lệ vuông, bấm d2 → d4 thành công. Chưa thử trên thiết bị điện thoại vật lý. |
| Email | Kiểm thử SMTP trên production bằng tài khoản thử: Gmail nhận thư xác minh và thư đặt lại. Cả hai link chuyển về đúng website. Đăng nhập sau xác nhận thành công. Đổi mật khẩu thử thành công, mật khẩu cũ bị từ chối và mật khẩu mới đăng nhập được. |
| Chi phí | Dùng Supabase hiện có, trình duyệt chạy Stockfish và website dùng tên miền hosting cấp. Không thực hiện giao dịch, nâng gói, mua tên miền, VPS hoặc API AI. Chưa đối chiếu hóa đơn của tổ chức. |

Bản này có phòng riêng, lời mời, Classic/Owner AI/Full AI, luyện tập và phân tích. Có lịch sử, PGN, đồng hồ, xin hòa, đầu hàng, đấu lại qua lời mời, hồ sơ, bạn bè, Elo và quản trị. Giao dịch xin hòa và hết giờ đã vượt qua kiểm thử trên Supabase. PGN và đấu lại chưa có kiểm thử trực tuyến riêng. Phân tích sai lầm rà soát tối đa 10 lượt gần nhất. Owner có thể hủy trận đang diễn ra với lý do và giữ nguyên Elo. Kiểm thử giao dịch trên Supabase xác nhận chặn Player, chặn gọi RPC trực tiếp, chặn hủy lần hai và ghi nhật ký. Dữ liệu của bài kiểm thử được hoàn tác. Mã nguồn được bàn giao tại kho dragonvnn1/dragon-chess-ai.

Tài liệu Supabase về email: https://supabase.com/docs/guides/auth/auth-smtp
Tài liệu Supabase về hạn mức: https://supabase.com/docs/guides/platform/billing-on-supabase
