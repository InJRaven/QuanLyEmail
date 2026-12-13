# Chuyển Gmail Center 2.8.1 sang máy Windows mới

ZIP riêng tư này chứa địa chỉ email, tên, lịch sử nhóm và thông tin gói ở dạng chưa mã hóa. Chỉ chép qua thiết bị hoặc kênh riêng. Giữ máy cũ tắt Gmail Center trong khi chuyển. Thư mục đã giải nén sẽ là nơi lưu dữ liệu lâu dài.

1. Giải nén toàn bộ vào một thư mục mới, ví dụ C:\GmailCenter. Không chạy trong ZIP hoặc chép đè lên thư mục đang có dữ liệu.
2. Cài Node.js LTS (từ 22 trở lên) từ https://nodejs.org/ nếu chưa có. Tạo hoặc mở hai profile Chrome tương ứng với máy cũ. Đăng nhập Google trong từng profile.
3. Trong từng profile mở chrome://extensions hoặc edge://extensions, bật Chế độ dành cho nhà phát triển, bấm Tải tiện ích đã giải nén và chọn thư mục extension trong bản này. Cấp quyền Google trong Gmail Center.
4. Chạy 1-Chuyen-May.cmd. Cửa sổ sẽ hiện email đã lưu của từng profile cũ. Chọn số của profile tương ứng trên máy mới. Nhập mã trong tiện ích Gmail Center ở đúng profile, bấm Kết nối, chờ thành công rồi quay lại cửa sổ và nhấn Enter. Dùng hai profile riêng, mỗi profile chỉ ghép một lần. Nếu bỏ qua, hãy giữ hàng đợi tạm dừng, tắt Hub rồi chạy lại 1-Chuyen-May.cmd để ghép nốt.
5. Dashboard tự mở sau khi ghép. Bản chuyển máy đã tạm dừng hàng đợi, dừng một lệnh đồng bộ cũ và giữ ngày hết hạn của một lịch gỡ ở trạng thái cần kiểm tra. Khi ghép đủ, xem Hàng đợi, bấm Tiếp tục rồi Đồng bộ AI/Family. Vào Quản lý Family đối chiếu đúng thành viên, ngày giờ và đặt lại lịch nếu vẫn muốn gỡ. Kiểm tra kỹ giờ đã qua.
6. Từ lần sau chạy Start-Center.cmd. Nếu dùng iPhone, cài và đăng nhập Tailscale trên máy mới, chạy Start-Phone.cmd rồi ghép mã QR mới. Nếu cần bot, kết nối lại tại http://127.0.0.1:47832/manage.html#telegram. Xem README.md để biết thêm.

Gói có 2 profile, 3 bản ghi tài khoản (2 email riêng biệt) và 10 bản ghi thành viên Family. Gói không mang theo phiên đăng nhập Google, mật khẩu, khóa SSH, token Telegram hay quyền kết nối của máy cũ. Chỉ mở một máy để quản lý lịch. Hãy kiểm tra dữ liệu đã đủ trên máy mới trước khi xóa bản lưu cũ.
