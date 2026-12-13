# Gmail Center v2.8.1 — Mời thành viên trên web, quản lý Family và gói đăng ký

## Ghép iPhone bằng mã QR

1. Mở Tailscale trên máy Windows và [cài Tailscale trên iPhone](https://tailscale.com/kb/1020/install-ios). Đăng nhập cùng tài khoản trên cả hai thiết bị, bật kết nối VPN trên iPhone.
2. Trên PC, mở **Start-Phone.cmd**. Lần đầu cần mạng để cài các thư viện vào `%LOCALAPPDATA%\GmailCenterMobile`. Khi dịch vụ đang chạy, có thể mở [trang QR trên PC](http://127.0.0.1:47834/). Giữ kín mã. Mã dùng một lần trong 5 phút.
3. Dùng Camera trên iPhone quét mã và mở bằng Safari. Phiên gắn với thiết bị và địa chỉ Tailscale, tối đa 7 ngày và kết thúc khi máy chủ điện thoại dừng. Trên PC, **Ngắt kết nối và đổi mã** sẽ thu hồi phiên điện thoại, ngắt SSH và đổi mật khẩu SSH.
4. Để thao tác, chạy **Start-Center.cmd** trên PC. Trung tâm sẽ tiếp tục cả lịch gỡ và các lệnh cũ đang chờ. Giữ profile chủ nhóm trực tuyến, tải lại tiện ích 2.8.1 và đồng bộ. Trong Safari bấm **Tải lại**, chọn chủ nhóm, kiểm tra email rồi xác nhận mời hoặc gỡ. Đối chiếu kết quả trong **Yêu cầu gần nhất**.
5. Sau khi khởi động lại PC, mở lại hai tệp trên. Nếu Safari không kết nối, kiểm tra mạng Tailscale và quyền truy cập giữa hai thiết bị. Cổng 47833 chỉ nghe trên IP Tailscale. Không chuyển tiếp cổng trên router. Luồng Safari dùng mạng riêng Tailscale và không cần ứng dụng SSH.

**SSH tùy chọn** chạy bằng Node.js với tài khoản Windows hiện tại, trên IP Tailscale cổng 2222. Tên người dùng `family`, mật khẩu ngẫu nhiên và dấu vân tay khóa máy chủ nằm trong mục SSH trên trang QR của PC. Dịch vụ chỉ chuyển tiếp cổng tới `127.0.0.1:47831` hoặc `127.0.0.1:47832`, không cấp terminal Windows. Phiên SSH cho phép dùng đầy đủ hai trang quản trị, vì vậy không chia sẻ mật khẩu. Chạy `node mobile/check.mjs` để kiểm thử cục bộ với máy chủ giả. Khóa máy chủ được lưu riêng tại `%LOCALAPPDATA%\GmailCenterMobile\host_ed25519`.

## Khi Google yêu cầu xác minh lúc gỡ thành viên

1. Trước khi chạy lịch gỡ, tải lại tiện ích 2.8.1 trong profile chủ nhóm. Nếu đang dùng cổng điện thoại bản cũ, khởi động lại Start-Phone.cmd và ghép lại iPhone. Kết nối bot theo hướng dẫn bên dưới và giữ web cùng Hub hoạt động.
2. Khi phát hiện yêu cầu xác minh lúc gỡ từ xa hoặc theo lịch, tiện ích bàn giao tab Google cho bạn. Dashboard báo **Chờ xác minh Google**. Bot đã liên kết và bật thông báo sẽ nhắn qua Telegram, che một phần địa chỉ email.
3. Trong vòng 10 phút, xác minh trực tiếp trên tab Google ở PC. Nếu Google còn yêu cầu xác nhận gỡ, hãy kiểm tra đúng thành viên và tự quyết định trên trang đó. Không gửi mật khẩu hoặc mã OTP cho bot.
4. Khi trang rời bước xác minh hoặc khi bạn đóng tab, tiện ích đọc lại danh sách Family của đúng chủ nhóm. Kết quả được báo trên dashboard và qua bot. Nếu thành viên vẫn còn, hết giờ hay thiếu dữ liệu tin cậy, kiểm tra trực tiếp trước khi ra lệnh mới. Hệ thống không tự bấm gỡ lần nữa. Tab bàn giao được giữ lại cho bạn tự đóng.

Trong lúc chờ, giữ PC, trình duyệt và profile hoạt động. Hộp thoại hệ thống hoặc cửa sổ riêng không làm đổi trang có thể không được tiện ích nhận biết.

## Mời thành viên từ dashboard

1. Dùng bản đầy đủ. Khi nâng cấp, giữ nguyên thư mục `data` và chờ lượt đồng bộ trước dọn tab xong. Dừng tiến trình cũ. Trong thư mục dự án, chạy `node .\hub\server.mjs --open`. Trung tâm cũng sẽ tiếp tục xử lý các lịch gỡ và lệnh đang chờ.
2. Trong đúng profile chủ nhóm, mở `chrome://extensions` hoặc `edge://extensions`, tải lại tiện ích Gmail Center và kiểm tra **2.8.1**. Nếu đang dùng thư mục giải nén mới, chọn đúng thư mục `extension` của bản mới, cấp quyền Google và ghép profile nếu cần.
3. Mở [Quản lý Family](http://127.0.0.1:47831/#family-section), đồng bộ chủ nhóm để cập nhật danh sách và chỗ trống. Giữ profile trực tuyến. Bấm [Mời thành viên](http://127.0.0.1:47831/#family-invite) hoặc dùng nút cùng tên trên [web quản lý gói](http://127.0.0.1:47832/manage.html).
4. Chọn tài khoản quản lý và profile. Nhập email người nhận. Kiểm tra lại hai địa chỉ trước khi xác nhận. Mỗi lần xác nhận dành cho một người. Mở biểu mẫu hoặc bấm xem lại chưa gửi lệnh.
5. Theo dõi kết quả trong hàng đợi. **Đã gửi lời mời** nghĩa là người nhận vẫn cần tự chấp nhận. Nếu chưa xác nhận được kết quả, kiểm tra mục lời mời trên [Google Family](https://g.co/YourFamily) và đồng bộ lại trước khi cân nhắc gửi tiếp. Nếu Google yêu cầu đăng nhập hoặc xác minh, xử lý trong đúng profile.

Lời mời đưa người nhận vào nhóm Family. Các quyền lợi tùy vào dịch vụ đang chia sẻ của nhóm. Cần có chỗ trống sau khi tính cả lời mời đang chờ. Xem [điều kiện Google Family](https://support.google.com/families/answer/6286986?hl=vi) và [điều kiện dùng chung YouTube](https://support.google.com/youtube/answer/7507349?hl=vi). Khi người nhận đã tham gia, đồng bộ lại rồi đặt lịch gỡ riêng nếu cần.

## Gỡ ngay từ dashboard

Trong **Quản lý Family**, tìm thành viên đang ở trong nhóm, bấm **Gỡ ngay**. Kiểm tra địa chỉ người bị gỡ, email chủ nhóm và tên profile rồi bấm **Xác nhận gỡ ngay**. **Hủy** đóng hộp thoại. Nếu đang che địa chỉ, bấm **Hiện email** trước. Gỡ khỏi nhóm ảnh hưởng đến các quyền lợi chia sẻ của cả nhóm Family mà người đó đang hưởng.

Chỉ gửi yêu cầu khi profile chủ nhóm đang trực tuyến và đã đọc được email thành viên. Tiện ích đối chiếu lại nhóm, tài khoản và trang chi tiết trước khi thao tác. Quyền xác nhận gửi hoặc gỡ có hiệu lực tối đa 5 phút. Nếu chưa xác minh được kết quả sau thao tác, đồng bộ lại rồi kiểm tra lịch gỡ cũ trước khi quyết định tiếp. Trong mục **Hàng đợi**, bạn có thể hủy lệnh trước khi tiện ích được cấp quyền thực hiện bước cuối.

## Truy cập từ máy khác qua SSH

1. Trên máy chứa các profile, chạy **Start-Center.cmd** và mở profile quản lý. Khi khởi động trung tâm, lịch đã lưu và các lệnh cũ cũng sẽ tiếp tục chạy.
2. Trên máy Windows thứ hai có OpenSSH Client, mở PowerShell tại thư mục giải nén. Giữ hai cổng 47831 và 47832 trên máy thứ hai trống. Với dịch vụ của Start-Phone, dùng `.\Open-Remote.ps1 -Destination family@IP-TAILSCALE -Port 2222` và thay IP-TAILSCALE bằng IP hiện trên PC. Nếu dùng máy chủ SSH riêng, thay `tenban@may-chu` bên dưới bằng đích SSH của bạn.

```powershell
.\Open-Remote.ps1 -Destination tenban@may-chu
```

3. Sau khi đăng nhập SSH thành công, giữ cửa sổ này mở và truy cập [Quản lý Family](http://127.0.0.1:47831/#family-section) trên máy thứ hai. Nhấn Ctrl+C để đóng đường hầm. Nếu SSH dùng cổng khác, thêm tham số `-Port` và số cổng.

Script chỉ chuyển tiếp hai cổng vào địa chỉ loopback. Script không cài SSH Server, mở tường lửa hay lưu mật khẩu. Chỉ dùng trên thiết bị tin cậy. Không công khai cổng dashboard ra Internet. Luồng mời và gỡ không cần Telegram.

## Bắt đầu với web quản lý gói

1. Giải nén ZIP. Trên Windows có Node.js 22, bấm đúp **Start-Web.cmd** để mở [Quản lý gói đăng ký](http://127.0.0.1:47832/manage.html). Bạn cũng có thể chạy `node .\hub\web-server.mjs --open` từ thư mục dự án. Có thể dùng web riêng khi chưa cài tiện ích hay chưa có dữ liệu Google.
2. Tạo bot riêng bằng `/newbot` trong [@BotFather](https://t.me/BotFather). Dán token vào [Thông báo Telegram](http://127.0.0.1:47832/manage.html#telegram) → **Kết nối bot** → **Mở Telegram** → **Start**. Gửi `/status` để xem gói. Giữ tiến trình web chạy để nhận tin.
3. Nếu gói Google thiếu ngày, bấm **Thêm ngày** để theo dõi mốc riêng. Dùng **Nhập CSV / JSON** → **Xem trước** → **Xác nhận nhập** để thêm nhiều gói. Xuất dữ liệu riêng trước khi chuyển máy.

Web có backend riêng ở cổng `47832`. Khi chạy độc lập, web chỉ đọc bản lưu Family, không khởi động lịch gỡ thành viên. Nút mời mở biểu mẫu trên Gmail Center ở cổng `47831`. Khi chạy trung tâm, nó sẽ khởi động thêm web nếu web chưa chạy. Bộ kết nối Chrome / Edge hiện ở **v2.8.1**.

Xem [hướng dẫn về Telegram, lịch nhắc, định dạng nhập, API và thư mục dữ liệu](WEB.md). Token nằm trong `data\private` và cần được giữ kín. Hai gói ZIP phát hành web và bản đầy đủ đều không chứa thư mục `data`.

## Trung tâm đồng bộ Google

**Trang trung tâm trên máy:** http://127.0.0.1:47831

Theo dõi tài khoản Google, gói Google AI / Google One và Family từ các profile Chrome / Edge đã ghép bộ kết nối. Trung tâm lưu dữ liệu chung trên máy.

**Cài bản ZIP.** Giải nén toàn bộ gói, mở PowerShell trong thư mục vừa giải nén và chạy `node .\hub\server.mjs --open`. Sau đó mở `chrome://extensions` hoặc `edge://extensions`, chọn **Tải tiện ích đã giải nén** và trỏ tới thư mục `extension` trong gói. Hướng dẫn ghép profile nằm ở [mục Cài bộ kết nối](#2-cài-bộ-kết-nối-vào-mỗi-profile).

### v2.6.0 — Xem ngày gia hạn và hết hạn của chủ Family

1. Nếu đang nâng cấp, giữ nguyên thư mục `data` của trung tâm. Chờ lượt đang chạy dọn tab xong, đóng máy chủ cũ rồi chạy `node .\hub\server.mjs --open` trong thư mục dự án đã cập nhật.
2. Trong đúng profile của chủ nhóm, vào `chrome://extensions` hoặc `edge://extensions`. Bấm **Tải lại** trên Gmail Center và kiểm tra phiên bản **2.6.0**. Nếu đây là profile mới, cài thư mục `extension`, cấp quyền đồng bộ Google và ghép profile với trung tâm.
3. Nhấn Ctrl+F5 ở trung tâm. Trong **Tài khoản Google**, bấm **Đồng bộ** ở email chủ nhóm. Mở [Quản lý Family](http://127.0.0.1:47831/#family-section) → **Gói của chủ nhóm**, chọn người quản lý cần xem. Bấm **Đồng bộ** tại đây để cập nhật lần sau.
4. Kiểm tra tên gói, trạng thái, nguồn, ngày và số ngày còn lại theo lịch Việt Nam. **Xem gói Google** mở [Gói thuê bao](https://myaccount.google.com/subscriptions) trong profile tương ứng. Gmail Center đọc Google AI Plus, Pro, Ultra, Google One, YouTube Premium, Premium Lite và YouTube Music Premium. Nhãn **Gói gia đình** chỉ hiện khi có thông tin trực tiếp trên thẻ.

**Ý nghĩa các mốc ngày**

| Mốc | Cách hiểu |
| --- | --- |
| Gia hạn | Ngày Google dự kiến bắt đầu kỳ mới. Quyền dùng có thể tiếp tục sau ngày này. |
| Hết hạn | Ngày Google ghi rõ gói hoặc quyền truy cập kết thúc. |
| Thanh toán tiếp theo | Ngày dự kiến thu phí. |
| Kết thúc dùng thử | Mốc kết thúc kỳ dùng thử. |

Tiện ích chỉ kiểm tra gói khi đồng bộ xác nhận đúng chủ nhóm. Tiện ích đối chiếu email trên từng trang, bỏ qua phần **Không hoạt động** và các ngày giao dịch cũ. Google One có thể bổ sung ngày khi trang hiển thị nhãn rõ ràng. Nếu hai nguồn ghi khác ngày, hãy mở trang Google để đối chiếu. Số ngày được tính theo ngày lịch, không suy đoán giờ ngừng dịch vụ.

**Google Payments là nguồn bổ sung tùy chọn.** Trong tab **Bộ kết nối** của profile, bấm **Cấp quyền đọc gói Google Payments** nếu muốn đối chiếu [danh sách đang hoạt động](https://payments.google.com/gp/w/u/0/home/subscriptionsandservices), sau đó đồng bộ lại. Nút **Tắt đọc gói Google Payments** thu hồi quyền riêng này. Quyền đồng bộ Google hiện có đủ để đọc trang Gói thuê bao. Bộ đọc danh sách Payments không mở chi tiết giao dịch hay gửi phương thức thanh toán về trung tâm. Khi mở trang thủ công, kiểm tra email trên avatar vì số thứ tự tài khoản có thể khác giữa các profile.

Nếu Google chưa ghi ngày cụ thể, bấm **Nhập ngày** ở gói đó. Bạn có thể **Sửa ngày** hoặc **Xóa ngày nhập tay**. Mốc nhập tay được lưu trên máy theo email chủ nhóm và từng gói, dùng chung cho các profile có cùng email. Khi Google cung cấp ngày, bạn sẽ thấy hai mốc riêng. Muốn sửa khi đang che email, hãy bấm **Hiện email** trước.

**Các ngày của chủ nhóm chỉ dùng để theo dõi.** Chúng không đổi gói, thanh toán, hủy dịch vụ hay tạo lịch gỡ thành viên. Lịch gỡ đã đặt riêng vẫn hoạt động như trước.

### v2.5.2 — Đồng bộ email từ danh sách Family của Google

Bộ đọc đi theo liên kết tương đối trên thẻ thành viên theo đúng địa chỉ gốc của trang. Thẻ chỉ có tên có thể được bổ sung email từ trang chi tiết. Mục **Thành viên cần đối chiếu** phân biệt lỗi lấy liên kết, lỗi mở trang và lỗi đọc email. Thanh dung lượng Google One trong trang Family được nhận diện riêng với trạng thái đang tải.

Tải lại tiện ích đã cài trong profile chủ nhóm, nhấn Ctrl+F5 ở trung tâm rồi bấm **Đồng bộ** trên dòng chủ nhóm. Trung tâm v2.5.0 vẫn nhận được email và bản tổng hợp lý do.

### v2.5.1 — Đọc email từ trang chi tiết Family

Tải lại tiện ích trong profile chủ nhóm, nhấn Ctrl+F5 ở trung tâm rồi bấm **Đồng bộ** trên dòng email chủ nhóm. Trung tâm v2.5.0 có thể nhận kết quả từ bộ kết nối v2.5.1. Bộ đọc mới nhận ra liên kết dạng `/family/member/g/<id>` và lấy email hiển thị trên thẻ chi tiết. Bộ lọc **Đang trong nhóm** hiện cả tên của người chưa đọc được email. Các bước xác minh trước khi tự gỡ vẫn được áp dụng.

### v2.5.0 — Quản lý thành viên Family

1. Sau khi nâng cấp, khởi động lại trung tâm bằng `Start-Center.ps1`. Trong profile của người quản lý nhóm, mở `chrome://extensions` hoặc `edge://extensions`, bấm **Tải lại** (Reload) trên Gmail Center và kiểm tra phiên bản **2.6.0**. Profile đã ghép giữ nguyên kết nối.
2. Nhấn **Ctrl+F5** ở trung tâm. Vào **Tài khoản Google**, bấm **Đồng bộ** trên dòng email người quản lý rồi bấm **Xem thành viên** để mở đúng nhóm. Làm tương tự với từng nhóm cần theo dõi.
3. Mở [Quản lý Family](http://127.0.0.1:47831/#family-section), tìm email rồi bấm **Lịch sử** để xem từng nhóm, các mốc ghi nhận và thay đổi lịch. Trung tâm chỉ biết những lần tham gia quan sát được từ khi bắt đầu đồng bộ danh sách. Thời điểm ghi nhận có thể khác lúc người đó thực sự vào hoặc rời nhóm. Nếu trung tâm đã ghi nhận một người rời nhóm rồi quay lại, lượt mới bắt đầu với lịch trống.
4. Bấm **Đặt lịch gỡ** ở đúng thành viên. Nhập ngày giờ theo giờ Việt Nam (UTC+7) hoặc dùng **Tính hạn theo số ngày**, nhập thời điểm bắt đầu và số ngày rồi bấm **Tính và điền ngày giờ gỡ**. Kiểm tra email thành viên, email người quản lý và hạn gỡ trước khi bấm **Lưu lịch tự gỡ**. Mở **Xem lịch gỡ** để đổi hoặc hủy lịch trước khi lệnh chạy.

**Gỡ thành viên khỏi Family sẽ ngừng quyền sử dụng tất cả dịch vụ mà nhóm chia sẻ với người đó.** Bạn tự đặt hạn cho từng người. Trung tâm không tự lấy ngày thanh toán Google làm hạn gỡ và không chờ thêm sau hạn bạn đã lưu.

Nếu tính hạn theo số ngày, lịch sử sẽ lưu cả thời điểm bắt đầu và số ngày. Thời điểm bắt đầu chỉ dùng để tính hạn. Tiện ích không tự mời thành viên hay bật gói. Đến hạn, trung tâm có thể tự mở profile quản lý đã ghép từ danh sách trình duyệt. Với profile ghép thủ công, hãy giữ trình duyệt hoạt động.

Giữ máy và trung tâm hoạt động, hàng đợi đang chạy và profile quản lý sẵn sàng nhận lệnh. Lịch đã lưu vẫn còn sau khi khởi động lại. Nếu máy ngủ, trung tâm tắt, hàng đợi bận hoặc profile chưa kết nối, lệnh có thể chạy muộn. Khi đến hạn, tiện ích đối chiếu lại nhóm và email trên Google rồi kiểm tra danh sách sau thao tác. Nếu thấy **Cần kiểm tra**, hãy mở Family trên Google, kiểm tra kết quả và đồng bộ lại trước khi đặt lịch mới. Lời mời và thẻ chỉ có tên, chưa xác nhận được email, không đủ điều kiện đặt lịch.

### v2.4.26: trang riêng theo menu, 2 luồng và tự dọn cửa sổ đồng bộ

- Mỗi mục menu **Tổng quan / Tài khoản Google / Trình duyệt & profile / Hàng đợi / Hướng dẫn** là một trang độc lập trong ứng dụng, không còn chỉ cuộn tới phần tương ứng trên trang dài. Giữ URL hash để tải lại/Back/Forward/mở đường dẫn trực tiếp; chỉ trang đang chọn hiển thị và nhận focus. Bộ lọc, che email, thống kê mất gói/slot, hộp thoại và dữ liệu đang đồng bộ giữ nguyên khi chuyển trang. Thẻ thống kê đưa sang trang tài khoản với đúng bộ lọc.
- **Đồng bộ AI/Family tất cả** có tối đa **2 luồng profile song song**. Mỗi luồng giữ từ lúc khởi động, nhận lệnh, kiểm tra, tới khi dọn tab và cửa sổ xong. Luồng nào xong trước nhận profile tiếp, không phải chờ luồng kia; không mở profile thứ ba khi cả hai luồng đang giữ. Cùng profile không nhận hai lệnh cùng lúc. Đồng bộ riêng/mở trang vẫn dùng hàng đợi an toàn, không mở thêm khi có lượt không tương thích đang giữ.
- Trang Tổng quan và Hàng đợi hiển thị rõ **Luồng 1 / Luồng 2**, tên profile và giai đoạn mở/kiểm tra/dọn. Lịch sử ghi **đã đóng cửa sổ tự mở**, **giữ cửa sổ người dùng**, **không sở hữu cửa sổ mở sẵn** hoặc **đã đóng trước đó**. Không đổi lỗi đọc thành thành công chỉ để trả luồng.
- Trung tâm mở cửa sổ mới có trang đánh dấu ngẫu nhiên riêng cho lệnh; bộ kết nối chỉ nhận đúng marker trong profile đã xác thực. Các tab kiểm tra được đặt trong cửa sổ này. Sau khi kiểm tra/dọn tab xong, chỉ xóa **tab marker do công cụ tạo**; nếu là tab cuối thì trình duyệt tự đóng cửa sổ trống. Nếu bạn thêm tab/chuyển tab marker sang nơi khác hoặc điều hướng nó, giữ nội dung/cửa sổ của bạn. Cửa sổ mở sẵn hoặc những cửa sổ còn lại từ bản cũ không có bằng chứng sở hữu **không bị tự tắt**. Không kill tiến trình Chrome/Edge, không đăng xuất hoặc sửa dữ liệu trình duyệt.
- Profile chỉ đang chạy nền, chưa có cửa sổ, cũng tạo cửa sổ đồng bộ được đánh dấu để tự dọn khi xong. Chỉ đóng cửa sổ thuộc lượt này, không tự tắt toàn profile/chrome background. Nếu Chrome tự khôi phục các tab người dùng trong cửa sổ đó, phần tab này được giữ lại. Công cụ không ép đóng những cửa sổ không thể xác nhận thuộc sở hữu.
- Timeout khởi động, Hủy/xóa profile, restart giữa lượt vẫn giữ luồng dọn dẹp cho cửa sổ đã mở; không lấy timeout làm bằng chứng cửa sổ đóng. Khởi động lại trung tâm không tự mở lại các lệnh cũ; phần đã khởi động cần bộ kết nối cũ xác nhận dọn trước khi nhận lệnh mới. Quyền mở profile không lưu qua phiên trung tâm, dữ liệu gói/Family và ghép nối giữ nguyên.
- **Áp dụng:** chờ lệnh/dọn tab hiện tại kết thúc → khởi động lại `.\Start-Center.ps1` → Ctrl+F5 → Reload tiện ích từ `.\extension` trong các profile, xác nhận **v2.4.26** → bấm Đồng bộ tất cả. Không cần ghép/cấp quyền lại. Luồng batch yêu cầu bộ kết nối có cơ chế sở hữu cửa sổ mới; profile còn cũ hiện **Cần cập nhật** thay vì mở hàng loạt rồi không dọn được. Giao diện mới không tự khởi chạy đồng bộ khi vừa mở trang.

### v2.4.25: nút thao tác nhận lệnh ngay, không đợi nhịp nền 30 giây

- Bản ghi của **Gemini Pro 278 (Profile 637)** xác nhận lệnh mở Google AI mất gần **29,7 giây** từ lúc tạo đến lúc mở dù profile đã online/v2.4.24. Đây là độ trễ **nhận lệnh đầu tiên khi nền nhàn**, không phải lỗi tạo cửa sổ hoặc thời gian tải Google. V2.4.24 chỉ rút ngắn chuyển lượt trong hàng đợi; chưa đánh thức được một worker đang đợi alarm từ ngoài profile.
- Thêm kênh **HTTP chờ tín hiệu có xác thực** tới trung tâm cục bộ: mỗi profile đang hoạt động giữ tối đa một yêu cầu chờ, trả sau tối đa 20 giây hoặc ngay khi trung tâm báo lệnh mới. Tín hiệu chỉ có số phiên/thay đổi, không mang email, URL, mật khẩu hoặc lệnh. Tiện ích được đánh thức rồi dùng `/connector/poll` hiện có để xác thực và nhận lệnh; không cấp lượt qua kênh tín hiệu. Không thêm thư viện, WebSocket, quyền Google/tabs hoặc cho phép website ngoài nhắn vào tiện ích.
- Áp dụng cho **Gmail / Google AI / Family**, đồng bộ riêng và đồng bộ tất cả khi kênh đang kết nối. Báo tiếp sau xác nhận dọn tab/trả lượt hoặc tiếp tục điều phối để chuyển lượt nhanh. Vẫn giữ một lượt kiểm tra, không chạy trùng khi đồng thời có alarm/tín hiệu/mở cửa sổ, không tự chạy lại lệnh đã nhận sau restart và không bỏ khóa dọn tab. **Chi tiết / xác nhận xóa** vẫn là giao diện cục bộ, không cần hàng đợi.
- Kênh dừng khi ngắt ghép, tạm dừng hoặc profile đã bị xóa/đình chỉ. Mất mạng, trung tâm dừng/cũ hoặc token bị từ chối thì không lặp dồn; alarm 30 giây có thể nối lại khi sẵn sàng. Trung tâm đóng sẽ giải phóng các yêu cầu chờ; xác thực lại trước khi trả tín hiệu nếu kết nối bị thu hồi trong lúc chờ. Bộ kết nối cũ vẫn dùng cách nhận lệnh cũ. Không đảm bảo nhận ngay nếu profile đã tắt, Chrome/Windows đang ngủ, kênh vừa mất hoặc có lượt kiểm tra/dọn tab đang giữ.
- Hàng đợi/tooltip phân biệt bộ kết nối có kênh trực tiếp với bản cũ thay vì luôn ghi đang chờ nhịp 30 giây. Lệnh vẫn được ghi **chưa mở** cho đến khi bộ kết nối báo kết quả; không thay trạng thái lịch sử chỉ để nhìn có vẻ nhanh. Giữ vá **No current window**, đồng bộ nhanh email đã lưu, quy tắc Family có gói/slot và thẻ mất gói hiện có.
- **Áp dụng:** chờ các lượt/dọn tab kết thúc → khởi động lại `.\Start-Center.ps1` để nạp endpoint tín hiệu → Ctrl+F5 trung tâm → Reload tiện ích từ `.\extension` trong profile cần thao tác, xác nhận **v2.4.25**. Không cần ghép nối hoặc cấp quyền lại. Chỉ Ctrl+F5 không cập nhật mã tiện ích v2.4.24 đang chạy.

### v2.4.24: đồng bộ nhanh email đã lưu, vá No current window ở nút mở trang

- Chẩn đoán thật của **Gemini Pro 256 (Profile 597)**: lượt đồng bộ riêng đã xong nhưng lệnh **Mở Google AI** báo **No current window** vì nền profile vẫn liên lạc trong khi không còn cửa sổ. Nhánh mở trang trước đây chỉ gọi `tabs.create`; bản này dùng cửa sổ hiển thị mới nếu đúng lỗi thiếu cửa sổ. Áp dụng **Gmail / Google AI / Family** trong cột Thao tác, giữ URL/email đúng profile. Không coi lỗi quyền hoặc lỗi lạ là thiếu cửa sổ; nếu tạo cửa sổ vẫn thất bại thì báo lỗi rõ, không giả thành công.
- Trang được người dùng yêu cầu mở không được ghi vào danh sách tab kiểm tra, không bị dọn hoặc tự đóng sau khi lệnh kết thúc. Không đọc hộp thư từ nút Gmail, không ghi lại gói/Family khi chỉ mở trang; lệnh lỗi lịch sử vẫn giữ nguyên, chỉ lượt thao tác mới dùng bản vá.
- **Đồng bộ AI/Family tất cả** chuyển sang kiểm tra trực tiếp **mọi email đã lưu còn được quản lý trong đúng profile**, bỏ vòng mở AccountChooser/SignOutOptions thường mất tới **2 × 10 giây** rồi vẫn rỗng. Địa chỉ đã lưu chỉ là ứng viên; mỗi trang AI/Family vẫn phải xác nhận đúng email từ nút tài khoản Google, không dùng `authuser` hoặc trạng thái phiên cũ làm bằng chứng đăng nhập. Không bỏ qua các email phụ chỉ vì bộ chọn hiện một tài khoản.
- Profile chưa có danh sách hợp lệ hoặc bộ kết nối cũ vẫn dùng phát hiện hiện tại. **Chỉ tìm email** giữ chức năng tìm mới; đồng bộ nhanh không tự khẳng định danh sách đã đủ, giữ chú thích **chưa tìm email mới/chưa xác nhận đủ danh sách**. Trạng thái thành công đọc AI/Family vẫn tách khỏi cảnh báo phạm vi tìm email. Đồng bộ riêng một dòng không dò lại danh sách toàn profile.
- Giảm chờ nhận lệnh: worker kiểm tra ngay khi được khởi tạo hoặc khi cửa sổ của profile được mở; trung tâm chuyển sang profile tiếp ngay sau xác nhận trả lượt thay vì đợi nhịp timer. Profile kế tiếp có lệnh đang chờ được thử nhận lượt khoảng **1,5 giây**, tối đa **60 giây** mỗi khoảng chờ, rồi trở về alarm 30 giây. Không cho mọi profile hỏi dồn dập, không giữ vòng lặp khi nhàn/tạm dừng/mất kết nối hoặc bị thu hồi ghép nối. Không hạ ngưỡng ổn định 1,5 giây của kết quả miễn phí/Family và không mở hai trang kiểm tra song song.
- Giữ **một lượt toàn máy**; profile tiếp theo vẫn đợi hoàn tất và dọn tab. Không tăng concurrency, không tự đăng nhập/chuyển tài khoản/mua gói/thay đổi nhóm, không thêm quyền hoặc thư viện. Tốc độ thực tế còn phụ thuộc Chrome, mạng và trang Google; không cam kết một mức tăng cố định.
- **Áp dụng:** chờ lệnh và dọn tab xong → khởi động lại `.\Start-Center.ps1` để nạp điều phối mới → Ctrl+F5 trung tâm → Reload bộ kết nối **v2.4.24** trong những profile cần dùng sửa lỗi/tăng tốc. Không cần ghép mã hay cấp quyền lại. Trung tâm tương thích bộ kết nối cũ nhưng không thể vá mã đang chạy trong profile chỉ bằng Ctrl+F5. Bản ZIP mới nằm trong thư mục dist.

### v2.4.23: nhận bố cục Family Bắt đầu; không có gói không có slot

- Hỗ trợ bố cục trong ảnh: **Gia đình của bạn trên Google → Bạn có thể tạo một Nhóm gia đình gồm tối đa 6 người và cùng nhau khai thác tối đa lợi ích của Google → Bắt đầu**. Khi đúng trang Family, email đã xác nhận, nút/link dùng được đang hiển thị, nội dung tải xong/không bị cắt và không có bằng chứng thành viên/lời mời mâu thuẫn, ghi **Không có nhóm**, số người/lời mời **0**, vai trò chưa xác định. “Tối đa 6” chỉ là sức chứa. Giữ nhận diện bố cục **Thiết lập Nhóm gia đình** cũ; hỗ trợ nội dung Get started tương ứng.
- Không tự bấm **Bắt đầu**, tạo nhóm hoặc lấy nút đơn lẻ làm bằng chứng; chữ trong hướng dẫn, nút ẩn/khóa/điều hướng, trang đang tải, email mơ hồ hoặc dữ liệu mâu thuẫn vẫn chưa kết luận. Kết quả không nhóm phải ổn định qua nhiều lần đọc ít nhất **1,5 giây** trong đúng tài khoản trước khi lưu.
- **Chỉ tài khoản đã đọc được tên gói Google AI/One mới được cộng slot.** Có gói + chưa tạo nhóm → **5 slot**. Có gói + là quản lý nhóm → **`6 − số người − lời mời chờ`**. **Không có gói → 0 slot**, kể cả có nhóm đang quản lý hoặc chưa tạo nhóm; gói chưa rõ/thiếu thời điểm kiểm tra → chưa tính. Không suy ra chưa có nhóm là đã có gói hoặc tự nâng vai trò thành quản lý. Dữ liệu Family được giữ riêng khi gói không còn.
- Mỗi email tính một lần theo quan sát **gói mới nhất và Family mới nhất độc lập giữa các profile**. Không chọn gói cũ còn trả phí thay cho kết quả mới không có gói; hai kết quả gói mới nhất cùng thời điểm mâu thuẫn không được tự chọn. Bộ lọc slot dùng cùng phép tính và không hiển thị dòng không có gói; nếu bản Family mới nhất chưa có nguồn đủ điều kiện thì chưa tính, không lấy Family cũ để tăng tổng. Card và mô tả bộ lọc ghi rõ điều kiện gói. Tài khoản/email/profile đã xóa giữ quy tắc loại như trước.
- **Áp dụng thống kê:** Ctrl+F5 trung tâm để loại slot của các tài khoản đã xác nhận không có gói; không cần đồng bộ lại chỉ để tính theo dữ liệu đã lưu. **Áp dụng bộ đọc mới:** chờ lệnh/dọn tab xong → Reload tiện ích từ `.\extension` trong đúng profile → xác nhận **v2.4.23** → đồng bộ tài khoản có bố cục **Bắt đầu** để thay kết quả Family cũ. Không ghép/cấp quyền lại, không sửa tay Family từ ảnh. Nếu server còn báo phiên bản bộ kết nối cũ, khởi động lại trung tâm sau khi dọn tab xong; không chạy hai server cùng dữ liệu.

### v2.4.22: thẻ Phiên bị mất gói thay Phiên có tên gói AI

- Thẻ thứ ba đổi thành **Phiên bị mất gói**, đếm đúng các phiên có **Mất gói đã ghi nhận**: lịch sử đã chuyển từ có gói sang không có gói và kết quả hiện tại vẫn là không có gói. Không lấy mọi tài khoản miễn phí, gói chưa xác định hoặc lỗi đọc làm mất gói; tài khoản có gói trở lại không tiếp tục được tính. Số đếm dùng cùng bộ lọc **Mất gói đã ghi nhận**, giữ riêng từng phiên email/profile, không cộng phiên đã xóa khỏi trung tâm.
- Bấm thẻ sẽ lọc **Mất gói đã ghi nhận**, xóa từ khóa/profile cũ và đưa focus về bảng như các thẻ khác. Chọn bộ lọc này thủ công cũng đánh dấu thẻ; bộ lọc **Có gói AI** vẫn có trong danh sách nhưng không còn thẻ thống kê riêng. Số 0 vẫn bấm được và hiển thị danh sách rỗng đúng thực tế. Đồng bộ cập nhật gói/mất gói trở lại tự tính lại thẻ và kết quả đang lọc; che email giữ nguyên.
- Chỉ đổi thống kê/giao diện từ dữ liệu đã lưu, không tạo lệnh đồng bộ, mở profile hoặc sửa lịch sử/gói/Family. Không suy ra thời điểm Google hủy gói từ thời điểm phát hiện. **Áp dụng:** Ctrl+F5 tại http://127.0.0.1:47831; không cần khởi động lại trung tâm, Reload extension, ghép nối hoặc đồng bộ lại để đổi thẻ. Bộ kết nối giữ **v2.4.19**.

### v2.4.21: Đồng bộ tất cả tự mở lần lượt profile sau khi mở máy

- Chẩn đoán trường hợp đã báo: trung tâm vẫn chạy, không tạm dừng/giữ lượt dọn tab; NanLux liên lạc nhưng các profile còn lại chưa hoạt động. Lệnh của chúng đang chờ nhận, không phải đã chạy rồi thất bại. Mở trang trung tâm trong một profile không khởi động tất cả profile khác. Không xóa dữ liệu, không ghép lại hoặc suy ra mất quyền Google chỉ vì báo **Đã ghép · chưa liên lạc**.
- Bấm **Đồng bộ AI/Family tất cả** cho phép trung tâm **mở lần lượt profile chưa hoạt động trên Windows**, dùng lại lệnh sync đang chờ thay vì tạo trùng. Dành lượt cho một profile → chờ bộ kết nối xác thực/nhận lệnh → kiểm tra AI/Family → xác nhận dọn tab/trả lượt → chuyển profile tiếp theo. Profile đang online không mở thêm cửa sổ. Nút đồng bộ riêng, mở Gmail/Google và **Chỉ tìm email** giữ hành vi cũ, không tự mở profile.
- Khởi động profile không đồng nghĩa đọc Google thành công. Hàng đợi có **Đang mở / chờ profile** và điều phối ghi tên profile đang chờ. Nếu không nhận lệnh trong **90 giây**, báo lỗi cụ thể, giữ dữ liệu cũ rồi chuyển profile tiếp theo; profile mở chậm không được tự nhận lại lệnh đã lỗi. Lượt đã thực sự chạy vẫn phải dọn tab trước khi cấp tiếp, không tự bỏ khóa chỉ vì hết thời gian. Tạm dừng ngăn mở profile tiếp theo; Hủy/xóa/ngắt profile hủy quyền mở của lệnh đó.
- Chỉ dùng profile được phát hiện trong cấu hình mặc định Chrome/Edge/Brave/Chromium/Cốc Cốc, xác thực lại ID/trình duyệt/thư mục và sự tồn tại thư mục trước khi mở. Chỉ tìm executable tại vị trí cài đặt chuẩn, truyền tham số riêng với `shell: false`, mở `about:blank`; không nhận đường dẫn/executable/URL tùy ý từ API, không đọc cookie/mật khẩu/phiên đăng nhập. Profile ghép thủ công chưa khớp inventory hoặc trình duyệt cài vị trí khác báo hướng dẫn mở thủ công, không đoán hoặc tạo profile mới.
- Không tự đóng cửa sổ profile, tab người dùng hoặc tiến trình Chrome. Các cửa sổ mở để kích hoạt có thể còn lại sau đồng bộ; chỉ tab kiểm tra do tiện ích tạo được dọn theo giao thức hiện có. Không tự đăng nhập, thay quyền, đổi cài đặt chạy nền hoặc mở profile ngay khi khởi động trung tâm. Quyền mở lần lượt chỉ nằm trong bộ nhớ của lần bấm hiện tại; khởi động lại máy/trung tâm cần bấm **Đồng bộ tất cả** lại để cho phép mở các lệnh còn chờ.
- **Áp dụng:** chờ các lượt/dọn tab kết thúc → khởi động lại `.\Start-Center.ps1` → Ctrl+F5 trung tâm → bấm **Đồng bộ AI/Family tất cả**. Trung tâm cũ hiện hướng dẫn khởi động lại thay vì giả vờ có thể mở profile. **Không cần Reload extension, cấp quyền hoặc ghép lại**; bộ đọc giữ **v2.4.19**, dữ liệu slot chưa có nhóm vẫn tính **5 slot** như v2.4.20.

### v2.4.20: chưa thiết lập nhóm gia đình được tính 5 slot trống

- Email đã xác nhận **Không có nhóm** được cộng **5 slot Family trống**, dành sẵn 1 chỗ cho chính tài khoản nếu thiết lập nhóm. Không dùng `6 − 0 = 6`; không sửa số người thành 1 hoặc tự gán vai trò quản lý. Nhóm đã có và do tài khoản quản lý vẫn tính **`6 − người đã tham gia − lời mời chờ`**; tài khoản chỉ là thành viên không đóng góp slot.
- Giữ cách chọn **mỗi email một lần theo kết quả Family mới nhất giữa các profile**. Quan sát mới chưa có nhóm thay nhóm cũ bằng 5 slot; quan sát mới là thành viên/nhóm đầy/chưa rõ không được thay bằng kết quả chưa có nhóm cũ. Hai quan sát mới nhất cùng thời điểm mâu thuẫn trạng thái vẫn chưa tính. Chỉ kết quả có thời điểm kiểm tra, không có dữ liệu trái với trạng thái không nhóm mới được cộng; email/profile đã xóa không tham gia.
- Card **Slot Family trống** ghi riêng số email quản lý và **email chưa có nhóm × 5 slot**. Bấm card hoặc chọn **Family còn slot / chưa có nhóm** sẽ bao gồm cả email chưa có nhóm, vẫn chỉ một dòng nguồn mới nhất cho mỗi email; số trên card là tổng slot, không phải số dòng. Thu hẹp theo profile không làm bản cũ xuất hiện lại. Số người/lời mời/vai trò trên dòng Family giữ nguyên dữ liệu đã đọc.
- **Áp dụng:** Ctrl+F5 tại http://127.0.0.1:47831. Chỉ đổi phép tính thống kê/bộ lọc và nhãn hiển thị; **không cần khởi động lại trung tâm, Reload extension, ghép nối hoặc lấy lại email**. Bộ đọc giữ **v2.4.19**. Nếu dòng vẫn báo **Chưa kiểm tra / Chưa xác định**, cần đồng bộ để xác nhận **Không có nhóm** bằng bộ đọc v2.4.19 trước khi được cộng 5 slot.
- Đây là số chỗ tiềm năng theo quy ước quản lý và kết quả đã lưu, không bảo đảm Google cho phép lập nhóm hoặc gửi thêm lời mời ngay. Không tự thiết lập nhóm, gửi lời mời hoặc thay đổi dữ liệu Google.

### v2.4.19: nhận diện trang Family chưa thiết lập nhóm

- Hỗ trợ bố cục trong ảnh đã báo: **Gia đình của bạn trên Google → Đưa cả gia đình của bạn lên Google → Tối đa 6 người có thể tham gia một Nhóm gia đình → nút Thiết lập Nhóm gia đình**. Khi đủ điều kiện, kết quả là **Không có nhóm**, số người/lời mời chờ bằng **0**, vai trò chưa xác định. “Tối đa 6 người” là sức chứa trong nội dung giới thiệu, không phải 6 thành viên đang tham gia. Hỗ trợ cả nội dung giới thiệu tiếng Anh tương ứng.
- Phải có nút/link thiết lập thực sự đang hiển thị và dùng được, email từ nút tài khoản Google rõ ràng và khớp email đang kiểm tra, trang tải xong, không bận hoặc bị cắt. Nút tạo nhóm đơn lẻ, chữ trong nội dung/quảng cáo, nút ẩn/khóa hoặc trong điều hướng không đủ kết luận. Link giới thiệu quyền lợi có câu **“Thành viên gia đình có thể chia sẻ…”** không còn bị thu thành thẻ thành viên chỉ vì chứa chữ “thành viên”.
- Không kết luận không có nhóm nếu đồng thời có thẻ thành viên/lời mời, vai trò hiện tại, thao tác quản lý/rời/xóa nhóm, nội dung lời mời hoặc dấu hiệu danh sách chưa đọc đủ. Kết quả **Không có nhóm** cần ổn định qua nhiều lần đọc ít nhất **1,5 giây**; gặp email khác, email mơ hồ hoặc nội dung chưa rõ thì bắt đầu lại khoảng xác nhận. Nhóm tải sau trang giới thiệu vẫn được đọc thay vì lưu nhầm không có nhóm.
- **Chi tiết → Family** giữ bằng chứng ngắn về bố cục và nút thiết lập. Chỉ cập nhật từ lượt đồng bộ mới; không sửa tay kết quả cũ từ ảnh. Family được kiểm tra riêng với gói AI: không có nhóm không đồng nghĩa mất gói. Không tự bấm thiết lập, tạo, rời, xóa nhóm hoặc gửi lời mời; không đổi quyền Google và không đọc cookie/API riêng.
- **Áp dụng:** chờ lệnh/dọn tab kết thúc → Reload tiện ích từ `.\extension` trong đúng profile → xác nhận **v2.4.19** → Ctrl+F5 trang trung tâm → bấm **Đồng bộ** tại dòng email cần kiểm tra. Không cần ghép nối, cấp quyền hoặc lấy lại danh sách email. Trung tâm đang chạy vẫn đọc tài nguyên từ đĩa; nếu thông tin phiên bản phía server còn cũ, khởi động lại trung tâm sau khi dọn tab xong, không chạy hai server cùng dữ liệu.
- Kiểm thử dùng DOM/profile trình duyệt riêng và trang Google mô phỏng, gồm cả luồng bộ đọc nền → báo cáo API → lưu trữ → dòng **Không có nhóm**. Không coi tài khoản thật đã cập nhật cho đến khi lượt đồng bộ mới trong profile đó trả kết quả.

### v2.4.18: bấm thẻ thống kê để lọc email tương ứng

- Cả 5 thẻ tổng quan là nút lọc bảng, dùng được bằng chuột, Enter và Space. **Profile đang quản lý** hiện các dòng email thuộc profile còn được quản lý/ghép kết nối (kể cả offline); profile chưa phát hiện email không tự tạo thêm dòng. **Email đã phát hiện** trở về toàn bộ phiên email/profile đang quản lý, gồm bản ghi đã ngắt kết nối còn lưu. **Phiên có tên gói AI** lọc các phiên có gói Google AI; **Phiên cần xử lý** lọc phiên chưa xác thực, chưa đọc đủ hoặc có lỗi đúng với bộ đếm hiện có.
- **Slot Family trống** lọc **một dòng nguồn mới nhất cho mỗi email quản lý còn ít nhất 1 slot**, theo đúng phép tính của card: `6 − người đã tham gia − lời mời chờ`. Không đưa nhóm đầy, vai trò/số người/số lời mời chưa rõ hoặc bản ghi cũ ở profile khác vào kết quả. Hai quan sát mới nhất cùng thời điểm mâu thuẫn vẫn không được chọn; nếu cùng thời điểm và đồng ý, chọn một nguồn ổn định. Số trên card là **tổng chỗ trống, không phải số email**, nên số dòng lọc có thể ít hơn số slot.
- Khi bấm thẻ, xóa từ khóa/profile/tình trạng cũ, chọn tình trạng tương ứng và cuộn đến đầu bảng, trả focus về tiêu đề tài khoản. Card có viền/trạng thái đang chọn và bảng có dòng **Đang lọc**. Bộ chọn tình trạng cũng có **Thuộc profile đang quản lý** và **Quản lý Family còn slot**; thay đổi tình trạng thủ công cập nhật thẻ được đánh dấu. Dùng **Email đã phát hiện** hoặc **Xóa bộ lọc** để hiện lại tất cả.
- Có thể nhập tìm kiếm hoặc chọn profile để thu hẹp kết quả sau khi bấm thẻ. Với bộ lọc slot, việc chọn profile chỉ thu hẹp những dòng nguồn mới nhất đã được chọn trên toàn danh sách, không làm bản cũ nhiều slot hơn hiện lại. Các tổng số trên card luôn tính toàn bộ danh sách đang quản lý, không giảm theo bộ lọc bảng; dữ liệu mới tự cập nhật kết quả đang lọc. Giá trị 0/— vẫn bấm được và hiển thị trạng thái không có kết quả thay vì tạo dữ liệu giả.
- Chỉ thay đổi hiển thị, không gọi API đồng bộ/xóa khi bấm thẻ, không sửa danh sách tài khoản/nhóm Family. Chế độ che email một phần giữ nguyên; thao tác trên dòng vẫn dùng email/profile gốc. **Áp dụng:** Ctrl+F5 tại http://127.0.0.1:47831; không cần khởi động lại trung tâm, Reload extension, ghép nối hay lấy lại email. Bộ kết nối giữ **v2.4.12**.

### v2.4.17: bố cục trung tâm mới, rõ thông tin và thao tác hơn

- Làm lại layout toàn trang trung tâm với phong cách NanLux tối/đỏ hiện có: sidebar gọn, header có tên khu vực, tiêu đề và khoảng cách rõ thứ bậc, chữ phụ dễ đọc hơn. Các card thống kê cân đối theo màn hình; card Family giữ công thức **`6 − người đã tham gia − lời mời chờ`**, không đổi dữ liệu hay cách tính.
- Gom **Đồng bộ tất cả**, **Chỉ tìm email**, xuất **CSV / JSON**, ẩn/hiện email và bộ lọc trong cùng panel tài khoản. Nhãn tìm kiếm/profile/tình trạng luôn nhìn thấy. Có nút **Xóa bộ lọc** để trở về danh sách đầy đủ; trạng thái không tìm thấy kết quả khác với chưa có tài khoản. Các ghi chú dài về dữ liệu/quyền riêng tư thu vào mục mở rộng, vẫn truy cập được.
- Bảng desktop có khung cuộn cao tối đa 760px và tiêu đề cột cố định trong khung. Màn hình nhỏ hơn chuyển sang thẻ có nhãn, giữ đủ gói, hạn mức, Family, thời điểm và thao tác. Nút xóa được giảm độ nổi để không cạnh tranh với Đồng bộ/Chi tiết, nhưng vẫn có nhãn rõ và xác nhận đúng phạm vi. Che email một phần, tìm kiếm, đồng bộ và xóa/khôi phục giữ hành vi cũ.
- Thẻ profile có biểu tượng, trạng thái liên lạc, số tài khoản đang quản lý và các nút theo nhóm. Hàng đợi và hướng dẫn được phân cột trên desktop, xếp dọc ở màn hẹp; chữ, badge, tiến độ và hộp thoại thống nhất với toàn trang. Không thêm dữ liệu giả hoặc phần trăm tiến trình mô phỏng.
- Điều hướng điện thoại có backdrop, nút đóng, Escape, khóa cuộn nền và giữ vòng Tab trong menu; đóng bằng nút/Escape trả focus về nút mở. Menu ẩn không nằm trong tab order; chuyển về desktop không để nội dung bị khóa. Kiểm thử giao diện ở các chiều rộng **1920, 1440, 1366, 1200, 1024, 900, 768, 390 và 320px**, cùng các luồng thao tác hiện có.
- **Áp dụng:** Ctrl+F5 tại http://127.0.0.1:47831. Chỉ sửa HTML/CSS và logic trình bày phía trang trung tâm; không đổi API, server, dữ liệu, bộ đọc hoặc quyền Google. **Không cần khởi động lại trung tâm, Reload extension, ghép nối hay đồng bộ lại**; bộ kết nối giữ **v2.4.12**. File theme nguồn `.\theme-package\theme.css` và theme/font dùng chung không bị sửa.

### v2.4.16: lời mời chờ chiếm một slot Family

- Card **Slot Family trống** đổi công thức thành **`6 − số người đã tham gia − số lời mời đang chờ`**. Mỗi lời mời chờ chiếm một slot: **5 người + 1 lời mời → 0 slot**, **4 người + 2 lời mời → 0 slot**, **4 người + 1 lời mời → 1 slot**. Số người vẫn gồm cả quản lý.
- Giữ cách chọn **mỗi email quản lý một lần**, ưu tiên kết quả Family mới nhất giữa các profile. Cần biết rõ cả số người và số lời mời chờ; không mặc định lời mời chưa đọc được là 0, không dùng bản ghi cũ thay cho kết quả mới chưa đủ dữ liệu. Hai bản cùng thời điểm mâu thuẫn cả số người hoặc số lời mời đều được ghi chưa tính. Số âm hoặc tổng người + lời mời vượt 6 không được đưa vào tổng.
- Card ghi chú đúng công thức mới và số email chưa đủ dữ liệu. Thay đổi số lời mời chờ qua đồng bộ sẽ làm số slot tăng/giảm tương ứng. Dữ liệu chưa rõ hiện **—** nếu không có quan sát đủ để tính; kết quả 0 đã rõ khác với chưa đọc được. Đây vẫn là thống kê kết quả đã lưu, không bảo đảm mọi điều kiện gửi lời mời trên Google.
- **Áp dụng:** Ctrl+F5 tại http://127.0.0.1:47831; không cần khởi động lại trung tâm, Reload extension, ghép nối hoặc lấy lại email. Bộ đọc giữ **v2.4.12**. Chỉ cần đồng bộ nếu muốn cập nhật số người/lời mời còn thiếu hoặc đã cũ.

### v2.4.15: card thống kê slot Family trống, không trừ lời mời đang chờ

**Ghi chú lịch sử:** công thức không trừ lời mời bên dưới chỉ áp dụng v2.4.15; từ **v2.4.16**, lời mời chờ đã chiếm một slot theo công thức mới ở trên.

- Bổ sung card **Slot Family trống** ở phần tổng quan: chỉ cộng tài khoản có vai trò **Người quản lý gia đình**, mỗi email quản lý tính một lần dù có ở nhiều profile. Công thức mỗi email: **`6 − số người đã tham gia`**, số người gồm cả quản lý. Ví dụ **5 người + 1 lời mời chờ → 1 slot**, **4 người + 2 lời mời chờ → 2 slot**, **6 người → 0 slot**. Không lấy `pendingCount` làm số đã chiếm chỗ và không yêu cầu số lời mời phải rõ để tính.
- Với cùng email ở nhiều profile, chọn quan sát Family có `checkedAt` mới nhất trước khi kiểm tra vai trò/số người; không chọn bản cũ có nhiều chỗ trống hơn. Hai bản cùng thời điểm mâu thuẫn vai trò/số người không được tự chọn. Kết quả mới chưa rõ số người không được thay bằng số cũ chỉ để có tổng. Các email khác nhau vẫn riêng, không tự hợp nhất alias Gmail hoặc suy ra cùng nhóm từ tên.
- Chỉ tính số người nguyên **1–6** trong nhóm đã đọc rõ và có thời điểm kiểm tra. Tài khoản thành viên thường/không có nhóm không đóng góp slot; chưa rõ vai trò/số người, thiếu thời điểm hoặc dữ liệu mâu thuẫn được ghi **chưa tính**. Card cho biết số email quản lý đã tính, số email thiếu/mâu thuẫn dữ liệu và dùng kết quả Family đã lưu, không khẳng định Google đang cho phép gửi thêm từng ấy lời mời. Chưa có dữ liệu để tính hiện **—**, nhóm quản lý đã xác nhận đủ 6 người hiện **0**.
- Phạm vi giống các card tổng quan khác: mọi tài khoản đang quản lý, không phụ thuộc ô tìm kiếm/bộ lọc bảng; email hoặc profile đã xóa khỏi trung tâm không tham gia thống kê. Xóa/khôi phục hoặc đồng bộ cập nhật số người sẽ tính lại tự động. Bản ghi còn lưu được dùng kể cả profile offline hoặc lần thử gần nhất bị lỗi; đây không phải xác nhận trực tiếp số slot ở thời điểm hiện tại.
- **Áp dụng:** Ctrl+F5 tại http://127.0.0.1:47831. Chỉ thêm phép tính và trình bày từ dữ liệu đã có; không sửa bộ đọc, không cần khởi động lại trung tâm, Reload extension, ghép nối hoặc đồng bộ lại chỉ để thấy card. Bộ kết nối giữ **v2.4.12**.

### v2.4.14: che email theo dạng hongn***2000@gmail.com

- Nút **Ẩn email** giờ giữ **5 ký tự đầu + `***` + 4 ký tự cuối** của phần trước `@`, giữ nguyên tên miền. Ví dụ `hongnguyen2000@gmail.com` → **`hongn***2000@gmail.com`**. Áp dụng cả địa chỉ trong lỗi, nhãn truy cập và tooltip của bảng; không còn thay mọi địa chỉ bằng cùng một chuỗi `••••@••••`.
- Với phần trước `@` ngắn hơn 10 ký tự, giảm số ký tự giữ lại để không chồng đầu/cuối hoặc hiện nguyên tên: dài 5–9 giữ 2 đầu/2 cuối, dài 3–4 giữ 1 đầu/1 cuối, dài 1–2 che toàn bộ bằng `***`. Ví dụ `abcde@example.com` → `ab***de@example.com`, `ab@example.com` → `***@example.com`.
- Giữ nguyên nút hiện lại và lựa chọn đã lưu, không đổi tìm kiếm, email/profile gửi lên API hoặc dữ liệu gốc. Đây là **che một phần**, tên miền và các đoạn đầu/cuối vẫn công khai; các phần ngoài bảng/CSV/JSON vẫn có thể chứa email đầy đủ như trước.
- **Áp dụng:** Ctrl+F5 trang trung tâm; không cần dừng server, Reload extension, lấy lại email hay ghép nối. Bộ kết nối vẫn **v2.4.12**.

### v2.4.13: ẩn / hiện email trong bảng tài khoản

- Bấm **Ẩn email** ở đầu **Danh sách tài khoản Google**; bấm **Hiện email** để khôi phục cách hiển thị. V2.4.13 từng thay toàn bộ địa chỉ bằng `••••@••••`; từ **v2.4.14** dùng cách che một phần như mục trên. Áp dụng cả bảng desktop và thẻ trên điện thoại, không xóa/ẩn dòng tài khoản khỏi quản lý và không thay đổi đăng nhập Google.
- Không chỉ làm mờ bằng CSS: email trong nội dung lỗi, nhãn nút truy cập và tooltip của bảng cũng được thay thế; chọn/sao chép nội dung bảng không lấy được địa chỉ đã che. Profile, gói, hạn mức, Family và số tài khoản vẫn hiển thị; tên profile có chứa địa chỉ email cũng được che phần địa chỉ trong bảng.
- Lựa chọn được lưu cục bộ theo trình duyệt/profile đang mở trung tâm và địa chỉ máy chủ. Mặc định vẫn hiện email nếu chưa có lựa chọn; tải lại trang hoặc nhận dữ liệu đồng bộ mới giữ nguyên chế độ. Nếu trình duyệt chặn lưu thì nút vẫn hoạt động trong trang hiện tại, có thông báo khi không lưu được. Không lưu lựa chọn hoặc email bổ sung vào dữ liệu trung tâm.
- Tìm kiếm vẫn dùng email thật; các nút đồng bộ, mở Google và xóa/khôi phục vẫn dùng định danh/email/profile gốc, không gửi chuỗi che lên API. **Đây chỉ là che trong bảng, không phải chế độ bảo mật toàn trang**: nội dung đã gõ vào ô tìm kiếm, Chi tiết, hộp xác nhận xóa, danh sách đã xóa, hàng đợi và CSV/JSON vẫn có thể chứa email thật. Dữ liệu và phản hồi API không được mã hóa hay ẩn bởi nút này.
- **Áp dụng:** Ctrl+F5 tại http://127.0.0.1:47831 để nạp giao diện mới, không cần khởi động lại trung tâm, Reload extension, ghép nối hoặc lấy lại email. Bộ kết nối giữ **v2.4.12**, chỉ giao diện trung tâm đổi.

### v2.4.12: sửa đối chiếu Family khi tên đảo khối có dấu • / ·

- Bản ghi thật của trường hợp đã báo cho biết tên tài khoản Google là **`Hoàng Nam GTA SUPPORT •`**, còn thẻ quản lý là **`SUPPORT • Hoàng Nam GTA`**. V2.4.10 đã đọc đúng 6 người và thẻ “Người quản lý gia đình”, nhưng phép so tên đảo thứ tự chỉ cho chữ, từ chối dấu `•` nên giữ vai trò chưa xác định. Không phải Google không ghi vai trò hoặc tài khoản mất quyền quản lý.
- V2.4.12 chấp nhận **một dấu `•` hoặc `·` đứng riêng giữa các khối tên**, giữ nguyên dấu và toàn bộ chữ trong phép xoay khối. Không bỏ `SUPPORT`, không bỏ dấu tiếng Việt, không sắp xếp tùy ý, không khớp tên thiếu/thừa từ và không coi `•` với `·` là một. Chỉ áp dụng khi danh sách đã tải đủ, email hiện tại rõ và chỉ một thẻ khớp; email khác trên thẻ, danh sách thiếu hoặc nhiều thẻ khớp vẫn không tự kết luận. Thành viên có tên trang trí vẫn là thành viên, không tự thành quản lý.
- Bằng chứng mới ghi **“thẻ khớp duy nhất toàn bộ tên sau khi đổi thứ tự khối tên, giữ nguyên dấu phân cách”**, kèm hai tên để đối chiếu. Chỉ kết quả đọc mới được cập nhật; không sửa vai trò trong dữ liệu thật chỉ từ ảnh hoặc báo cáo lịch sử.
- **Cách áp dụng:** chờ các lệnh/dọn tab xong → Reload extension từ `.\extension` trong đúng profile → xác nhận **v2.4.12** → tại dòng email cần kiểm tra bấm **Đồng bộ**. Không cần lấy lại danh sách email, ghép nối hoặc cấp quyền lại. Ctrl+F5 trung tâm nạp gợi ý giao diện mới nhưng không thay thế Reload bộ đọc. Nếu server còn báo phiên bản cũ, khởi động lại trung tâm sau khi dọn tab xong; không chạy hai server cùng dữ liệu.
- Kiểm thử dùng đúng cặp tên đã lưu trên các trang/profile mô phỏng, kiểm tra đến báo cáo API và dòng tài khoản: vai trò quản lý phải hiển thị và không có cảnh báo chưa đối chiếu. Chưa coi phiên thật đã được cập nhật cho tới khi lượt đồng bộ mới của profile đó trả kết quả.

### v2.4.11: xóa tài khoản / profile ngay tại danh sách tài khoản Google

- Mỗi dòng tài khoản có **Xóa tài khoản** và **Xóa profile** bên dưới các nút mở Google, kèm hộp xác nhận riêng ghi đúng email/profile. Hủy hoặc Escape không thay đổi dữ liệu. Đây là **xóa khỏi danh sách trung tâm có thể khôi phục**, không xóa Google Account, đăng xuất Gmail, rời Family hoặc xóa thư mục Chrome/Edge.
- **Xóa tài khoản** chỉ ẩn email trong đúng profile nguồn; cùng email ở profile khác giữ nguyên. Không tự xuất hiện lại khi tải trang, tìm email hoặc đồng bộ. Dữ liệu gói/Family đã lưu vẫn được giữ trên máy để khôi phục. Lệnh riêng cho email đó bị dừng và vẫn phải dọn tab/trả lượt nếu đã chạy; lượt đồng bộ chung cả profile tiếp tục các email khác nhưng không ghi dữ liệu mới cho email đã xóa. Bộ đọc cũ vẫn có thể kiểm tra email đó trong lượt chung, vì thao tác này quản lý danh sách trung tâm, không thay đổi tài khoản/phiên trên Google.
- **Tài khoản đã xóa (N)** ở đầu bảng → **Khôi phục** để hiện lại kết quả cũ, không tự tạo lệnh đồng bộ. Thống kê và CSV chỉ tính các dòng đang quản lý. Lịch sử lệnh vẫn giữ; báo cáo JSON có metadata email/profile của các bản ghi đã xóa để phục vụ khôi phục, không phải cơ chế xóa dữ liệu cá nhân vĩnh viễn.
- **Xóa profile** trên dòng dùng lại luồng hiện có: ẩn mọi tài khoản của profile và dừng lệnh; khôi phục qua **Profile đã xóa**. Nếu một email đã bị xóa riêng trước đó, khôi phục profile không tự khôi phục email đó; cần vào **Tài khoản đã xóa** sau khi khôi phục profile.
- **Cập nhật:** chờ lệnh/dọn tab xong → dừng và mở lại `.\Start-Center.ps1` để nạp API mới → Ctrl+F5 trang trung tâm. Trung tâm cũ đang chạy sẽ hiện hướng dẫn và khóa nút xóa tài khoản thay vì gọi endpoint chưa tồn tại. **Không cần Reload extension, ghép nối hay lấy lại email**; bộ kết nối giữ **v2.4.10** và bộ đọc Google không đổi.

### v2.4.10: đối chiếu tài liệu menu đã điều hướng, không chỉ thuộc tính iframe.src

- Chẩn đoán đã gửi có `/u/0/widget/account` trong cây điều hướng nhưng DOM chỉ ghi `about:blank`; v2.4.9 dùng `iframe.src` để ghép khung đang hiện nên có thể bỏ sót iframe được điều hướng bằng script mà không đổi thuộc tính `src`. Bản ghi cũ **chưa chứng minh menu thực sự đã mở**, cũng không chứng minh thiếu quyền. `expandedAccountControls: 0` chỉ là không thấy `aria-expanded="true"`, không khẳng định người dùng chưa bấm avatar.
- V2.4.10 chọn tối đa 12 tài liệu đúng đường dẫn menu từ cây điều hướng, ưu tiên `documentId` hiện tại và kiểm tra lại URL ngay trong bộ đọc được chèn. Trước khi đọc nội dung/email, khung phải được trình duyệt xác nhận đang trong vùng nhìn thấy bằng `IntersectionObserver` + `trackVisibility`. Khung dưới phần tử cha bị ẩn, trong suốt, ngoài màn hình hoặc không xác nhận được hiển thị không được đọc nội dung. Không suy ra đang mở chỉ từ tiêu đề, nút avatar hoặc sự tồn tại của iframe.
- Chỉ khung menu có đường dẫn cho phép mới nhận kiểm tra hiển thị. `/widget/app`, `RotateCookiesPage`, iframe `about:blank` thực sự và các khung lạ vẫn chỉ được ghi metadata, không đọc email, cookie hay nội dung. Không mở rộng quyền và không tự bấm/cuộn/chuyển tài khoản. Menu đang mở vẫn chỉ là nguồn preview chưa đủ toàn profile.
- Kết quả mới ghi `source`, `host` và `stage` của chính lượt đọc, kể cả kết quả rỗng. Chẩn đoán tách lý do DOM (`no-layout`, `css-hidden`, `aria-hidden`) với kiểm tra trong khung (`outside-viewport`, `hidden-or-occluded`, `visibility-timeout`...), giữ các quan sát hiển thị/ẩn khác nhau thay vì ghi đè bằng mẫu cuối. Không đổi kết quả lịch sử thành đã đọc được email.
- **Cập nhật bộ đọc lần này:** chờ các lệnh kiểm tra/dọn tab kết thúc → Reload Gmail Center từ `.\extension` trong đúng profile → xác nhận **v2.4.10**. Không cần ghép nối hoặc cấp quyền menu lại. Mở tab Google, bấm biểu tượng tiện ích → **Bắt đầu chờ menu**, đợi xác nhận rồi đóng popup và mở avatar Google **trên trang**, giữ menu mở vài giây. Nếu vẫn rỗng, gửi JSON mới có lý do hiển thị; không cần lặp nhiều lượt hoặc tăng thời gian chờ.
- Kiểm thử dùng profile riêng, gồm iframe `src=about:blank` đã điều hướng sang menu tài khoản và các trạng thái ẩn/trong suốt/ngoài màn hình. Chưa xác nhận đã đọc đủ email trên phiên Google thật cho đến khi preview của profile đó có dữ liệu đúng.

### Hotfix chọn tab đọc menu v2.4.9

- Thông báo **“Mở trang Google trong đúng profile trước…”** từ popup cũ là lỗi kiểm tra tab **trước khi gửi yêu cầu xuống nền**, chưa phải lỗi đọc menu/iframe. Bản cũ dùng cùng thông báo cho tab không được hỗ trợ và tab có URL bị Chrome ẩn, nên không thể phân biệt hai trường hợp chỉ từ JSON đó.
- Popup mới hiển thị tình trạng tab đang chọn, tách `tab-unavailable`, `url-unavailable` và `unsupported-tab`. Lỗi mới ghi `stage: popup-validate-tab` cùng `tabCheck` chỉ có trạng thái/protocol/hostname; không ghi title, đường dẫn, query, fragment hoặc thông tin đăng nhập URL. Lỗi cũ không được tự suy diễn thành một trong các trường hợp mới.
- Có nút **Mở trang Google để đọc menu**: chỉ mở `https://www.google.com/` trong profile hiện tại và đóng popup, **không tự bắt đầu đọc**. Trên tab Google vừa mở, bấm **biểu tượng Gmail Center trên thanh công cụ của trình duyệt** để có quyền `activeTab`, sau đó bấm **Bắt đầu chờ menu**. Không mở `popup.html` như tab riêng, không bấm bắt đầu khi tab đang chọn là trang trung tâm `127.0.0.1` / trang tiện ích / tab mới.
- Quyền đọc khung menu (`ogs.google.com` / `webNavigation`) không thay thế quyền truy cập tab. Không thêm quyền `tabs`, quyền thường trực cho Google Search/Gmail hoặc tự chuyển sang đọc một tab khác. Bộ đọc Google AI/Family, seed đã xác nhận và dữ liệu ghép nối giữ nguyên.
- Nếu extension đang nạp từ `.\extension`, đóng popup cũ rồi bấm lại biểu tượng trên tab Google để nạp giao diện sửa; không cần Reload bộ đọc chỉ cho hotfix popup này. Chỉ xem lỗi đã lưu vẫn không cần chạy lại; muốn bắt đầu đọc thật thì phải thực hiện thao tác trên tab Google.

### Hotfix chẩn đoán lỗi v2.4.9

- JSON sao chép trước đây bỏ sót `menuCaptureStatus.message`, nên trường hợp `state: error`, `attempts: 0` không cho biết lỗi gì. Hotfix thêm `message`, `error`, ý nghĩa bộ đếm và `stage` nếu có; không tự gán nguyên nhân quyền / cấu trúc Google khi bản ghi cũ chưa ghi bước thất bại.
- `attempts` là số lần đọc **đã hoàn thành**. Số 0 cũng có thể là lỗi trong lần đọc đầu tiên, không nhất thiết lượt đọc chưa từng bắt đầu. Host/source của preview cũ không còn được dùng để mô tả một lỗi mới; danh sách preview cũ không hiện nút xác nhận trong trạng thái lỗi.
- Hotfix chỉ đổi cách xuất chẩn đoán, không đổi phiên bản hay bộ đọc. Đóng popup rồi mở lại để nạp mã giao diện mới và bấm **Sao chép chẩn đoán**: lấy lại lỗi đã lưu, **không cần Reload extension, cấp quyền lại hay bắt đầu lượt đọc mới**. URL trong thông báo lỗi được rút gọn để bỏ path/query/fragment; không xuất cookie hay nội dung trang.

## Giao diện v2.4.1: NanLux Dark Cyber

- Nguồn thiết kế chính là `.\theme-package\theme.css`: giữ nguyên token màu, font, nền kính tối, viền, bo góc, input focus và các component `glass-card`, `btn`, `admin-input` / `admin-select`, `badge`, `glass-table`, `modal-dialog`.
- Sidebar desktop chỉ dẫn tới các khu vực đang có: tổng quan, tài khoản Google, trình duyệt/profile, hàng đợi và hướng dẫn. Không thêm KEY, cookie pools, Telegram, 2FA, đăng xuất hoặc chức năng của ảnh tham khảo.
- Header gọn, thống kê thật từ dữ liệu hiện có, thanh đồng bộ / xuất báo cáo và bảng tài khoản ở khu vực chính. Profile, hàng đợi và hướng dẫn giữ đầy đủ thao tác; thông tin trợ giúp dài của profile thu vào mục mở rộng.
- Trung tâm, popup, trang kết nối, hộp xác nhận xóa/ngắt/khôi phục, chi tiết và toast dùng chung hệ thống thiết kế. Các hộp thoại dùng HTML `dialog` để giữ focus, Escape và semantics, kết hợp style modal của theme.
- SVG nét **đơn sắc `currentColor`**; không logo Google/Chrome nhiều màu, không icon CDN. PNG thanh công cụ extension cũng là thang xám.
- Font **Inter / Be Vietnam Pro / JetBrains Mono** được đóng gói trong `.\extension\fonts`, kèm giấy phép SIL OFL. Không tải Google Fonts hoặc script Lucide từ mạng khi sử dụng ứng dụng. Không thêm framework / Tailwind vào dự án HTML thuần.
- Desktop có sidebar cố định và header sticky; màn hẹp dùng menu có nhãn truy cập và trạng thái `aria-expanded`, ẩn khỏi tab order khi đóng. Bảng vẫn giữ đủ cột bằng cuộn ngang trong khung, không làm tràn ngang toàn trang.
- Chỉ thay phần trình bày và route tài nguyên tĩnh; API, bộ đọc Google, dữ liệu, ghép nối, hàng đợi một lượt, bộ lọc và thao tác tài khoản giữ nguyên. Phần RAM không được đưa trở lại.

**Xem giao diện mới** bằng cách nhấn Ctrl+F5 tại http://127.0.0.1:47831 sau khi cập nhật trung tâm. Tải lại bộ kết nối trong đúng profile để dùng phiên bản ghi ở đầu tài liệu. Profile đã ghép vẫn giữ kết nối. Luồng đọc menu chủ động dùng activeTab và xin quyền tùy chọn khung menu / webNavigation như mục dưới. Các quyền đọc Google AI/Family hiện có không thay đổi.

### v2.4.9: không che mất iframe chưa được nhận diện; hỗ trợ menu nằm trong trang

- Chẩn đoán `frames: []` ở v2.4.8 không có nghĩa trang hoàn toàn không có iframe: bộ lọc cũ loại các khung chưa hỗ trợ trước khi ghi chẩn đoán. V2.4.9 ghi số khung DOM / cây điều hướng, trạng thái khung bị bỏ qua và số nút tài khoản / nút đang mở. Iframe chưa khớp bộ lọc **chỉ được ghi metadata**, không tự đọc nội dung.
- Query/fragment và token trong đó bị loại; đường dẫn ngoài Google bị rút gọn, email / ID dài trong đường dẫn Google bị che. Không lưu HTML, nội dung hộp thư hay kết quả tìm kiếm vào chẩn đoán. Dấu vết các khung đã xuất hiện được giữ qua toàn bộ khoảng chờ, tránh mất thông tin khi menu đóng trước lần đọc cuối.
- Bổ sung menu tài khoản hiển thị trực tiếp trên trang, không có iframe: chỉ đọc trong vùng hiển thị gắn với nút tài khoản Google hoặc dialog/menu có nhãn / thao tác tài khoản rõ ràng. Không quét body để nhặt email; dialog soạn thư, form, email trong nội dung trang và các iframe chưa nhận diện vẫn không được dùng làm danh sách tài khoản.
- Dùng lại luồng **Bắt đầu chờ menu** của v2.4.8. Nếu vẫn chưa thấy email, mở **Chẩn đoán nguồn đọc → Sao chép chẩn đoán** và gửi nội dung đó. Nếu Chrome chặn clipboard thì phần chẩn đoán được chọn để Ctrl+C. Không cần cấp lại quyền hoặc tăng thời gian chờ; bản mới không khẳng định đã tìm được menu thực tế của NanLux trước khi có dữ liệu / preview của phiên đó.

### v2.4.8: trạng thái đọc menu rõ ràng, không gộp xin quyền với bắt đầu đọc

Ở v2.4.7, cùng một nút xin quyền rồi gửi yêu cầu đọc. Popup có thể bị Chrome đóng lúc xin quyền, làm phần sau của handler không chạy; lỗi cũng nằm xa nút trong popup dài. Ảnh popup chỉ có câu mặc định không chứng minh đã bắt đầu lượt đọc. V2.4.8 tách hẳn hai bước và lưu trạng thái vào nền.

1. Trong đúng profile NanLux, chờ lệnh đồng bộ dọn xong tab rồi Reload tiện ích, xác nhận **2.4.8**.
2. Mở `https://www.google.com/`, bấm biểu tượng Gmail Center **trên chính tab đó**. Nếu hiện **Cấp quyền đọc menu**, bấm cấp quyền; nếu popup đóng thì mở lại. Chỉ khi dòng quyền báo đã cấp, nút bắt đầu mới hoạt động. Profile đã cấp quyền ogs/webNavigation ở bản cũ không cần xin lại.
3. Bấm **Bắt đầu chờ menu (30 giây)**. Trước khi đóng popup, kiểm tra nút đổi sang **Đang chờ / đọc menu…** và trạng thái xác nhận lượt đã chạy, không còn câu mặc định. Nút này không mở hộp xin quyền nữa; lỗi bắt đầu hiện ngay cạnh nút.
4. Đóng popup, mở avatar tài khoản Google **trên trang** (không phải avatar profile Chrome) trong khoảng chờ 30 giây. Nền đọc lặp và chờ danh sách ổn định; không cần canh đúng giây thứ 7. Giữ menu mở vài giây, sau đó mở lại popup để xem preview / lỗi / chẩn đoán.
5. Kiểm tra email, bấm **Dùng danh sách này cho đồng bộ**, rồi tại trung tâm bấm **Chỉ tìm email trên thẻ profile NanLux**. Khi danh sách đã hiện, chạy **Đồng bộ AI/Family trên cùng thẻ**. Quy tắc preview, hạn 30 phút và xác thực từng email vẫn giữ như v2.4.7 bên dưới.

Có nút **Hủy lượt chờ menu**. Không mở menu thì hết thời gian có thông báo số lần thử và chẩn đoán; nền không trả lời / không đọc được frame thì lỗi hiện rõ. Popup mở lại nạp trạng thái đã lưu, không biến một lượt đang chạy thành “chưa có gì”. Vẫn chưa thể khẳng định đã đọc đủ NanLux thật cho tới khi preview hiển thị email thật; các kiểm thử dùng profile/trang mô phỏng riêng.

### v2.4.7: đọc trực tiếp menu tài khoản do người dùng mở

V2.4.6 vẫn có thể trả **empty** ở cả AccountChooser lẫn SignOutOptions trong phiên Google thật; các bài thử bố cục mô phỏng không bảo đảm đọc được mọi phiên. V2.4.7 thêm nguồn **menu đang mở**, không tiếp tục chỉ dựa vào hai trang độc lập đó.

1. Chờ lệnh kiểm tra kết thúc và dọn tab, Reload Gmail Center trong đúng profile (ví dụ NanLux), xác nhận **2.4.7**.
2. Mở trang tìm kiếm Google trong profile đó. Bấm biểu tượng Gmail Center trên tab Google → **Đọc menu tài khoản đang mở**. Khi được hỏi, cấp quyền tùy chọn cho `ogs.google.com` và `webNavigation` để tìm khung menu trên tab này.
3. Đóng popup, mở **avatar tài khoản Google trên trang** trong vòng **7 giây** (không phải avatar quản lý profile Chrome). Giữ menu danh sách email mở, đợi đọc xong rồi mở lại popup Gmail Center.
4. Xem các email vừa đọc. Bấm **Dùng danh sách này cho đồng bộ** nếu đúng. Danh sách chỉ có hiệu lực cho kết nối/profile này trong **30 phút**; xem trước quá 10 phút phải đọc lại. Có nút bỏ danh sách đã lưu.
5. Ở trung tâm, **trên thẻ profile**, bấm **Chỉ tìm email** để đưa danh sách về bảng. Sau đó bấm **Đồng bộ AI/Family trên thẻ profile** để kiểm tra từng email. Không dùng nút đồng bộ của riêng dòng mail chính để tìm các mail khác.

Chỉ preview sau khi bạn chủ động yêu cầu; không tự gửi danh sách về trung tâm trước xác nhận. Trên Gmail/tìm kiếm, script khung chính chỉ đọc vị trí/trạng thái hiển thị của iframe menu, **không đọc body/inbox, input, script, cookie, mật khẩu**. Chỉ khung `ogs.google.com/.../widget/account` hoặc trang menu tài khoản được cho phép mới được đọc các dòng email. Không tự bấm mở/chọn tài khoản, cuộn danh sách hoặc đăng nhập. `webNavigation` chỉ được gọi để lấy danh sách frame của tab được chọn, không đăng ký theo dõi lịch sử điều hướng; không thêm quyền Gmail thường trực.

Email từ menu là ứng viên, không phải kết quả Google AI/Family đã xác thực. Nguồn này luôn ghi **chưa xác nhận đủ toàn profile**, vì menu có thể còn mục chưa hiển thị. Những email được ghi đã đăng xuất giữ trạng thái đó. Bộ đọc vẫn kiểm tra đúng email trên từng trang Google khi đồng bộ. Ghép lại/ngắt kết nối, hết hạn hoặc bỏ danh sách sẽ không dùng seed cũ cho kết nối khác.

Nếu popup không thấy email, mở **Chẩn đoán nguồn đọc**: đường dẫn khung không kèm query/token, trạng thái và số email từng khung. Không thấy khung menu / khung bị chặn / dòng tài khoản không nhận diện được là các lỗi riêng, không chỉ hiện “empty”. Bản sửa chưa được coi là thành công trên profile thật cho đến khi preview hiển thị các email của profile đó.

### v2.4.6: nhiều tài khoản Google trong cùng profile

- Sửa bước phát hiện email vốn thiên về link/listitem, bổ sung thẻ button/option và nhãn email hiển thị trong thẻ div/span của giao diện chọn tài khoản. Không trích email từ nội dung Gmail, form đăng nhập, ảnh chụp hoặc cấu hình profile.
- Đọc khung tài khoản trong iframe được cấp quyền; chỉ nhận dữ liệu từ đúng trang AccountChooser / SignOutOptions trên accounts.google.com. Không đọc API ListAccounts hoặc cookie. Chờ danh sách ổn định qua nhiều lần đọc để giảm bỏ sót các email phụ tải sau email chính.
- Nếu trang chọn tài khoản không đọc được / chuyển thẳng sang Google One, thử thêm trang **menu tài khoản công khai** trên accounts.google.com. Chỉ khi danh sách mới bao phủ mọi email đã tìm thấy mới xác nhận đủ; danh sách chưa ổn định, có “xem thêm”, hàng mâu thuẫn hoặc vượt 100 tài khoản vẫn có cảnh báo.
- Email phát hiện chưa có nghĩa phiên đã xác thực. Tài khoản được Google ghi “đã đăng xuất” giữ trạng thái đó; khi đồng bộ AI/Family, từng email vẫn được đối chiếu lại qua nút tài khoản Google, không gán kết quả theo thứ tự /u/N hoặc gợi ý authuser.
- **NanLux nhiều email:** Reload v2.4.6 trong đúng cửa sổ NanLux, xác nhận phiên bản ở trang trạng thái. Tại **thẻ Chrome · NanLux**, bấm **Chỉ tìm email** để kiểm tra danh sách, sau đó **Đồng bộ AI/Family** trên cùng thẻ để đọc từng email. Nút Đồng bộ trên một dòng email chỉ kiểm tra riêng email đó. Không cần ghép lại hoặc tạo profile cho từng email; bộ đọc vẫn phụ thuộc DOM thực tế của Google, không bảo đảm mọi biến thể đều được nhận diện.

### v2.4.5: không nhầm nút gửi lời mời với lời mời đang chờ

- Sửa điều kiện v2.4.4 trả “chưa xác định” chỉ vì thấy chữ “lời mời” ở bất kỳ đâu trên trang. **“Gửi lời mời (còn 1 lời mời)”** là thao tác / lượt mời còn lại, không phải một lời mời đã gửi hoặc thẻ bị bỏ sót.
- Danh sách đầy đủ có 5 người, không có thẻ lời mời và chỉ có nút gửi sẽ thành **5/6 người · 0 lời mời chờ**. Nếu có thẻ email kèm **“Lời mời sẽ hết hạn…”**, vẫn đếm là lời mời đang chờ như v2.4.4.
- Chỉ bỏ tín hiệu chung từ nút / hướng dẫn. Thẻ lời mời chưa rõ trạng thái, trạng thái lời mời thực tế không có thẻ tương ứng, “xem thêm”, trang chưa tải xong hoặc nội dung bị cắt vẫn giữ **chưa xác định**, không lấy số lượt còn mời được làm số lời mời đã gửi.
- Reload bộ kết nối **v2.4.5** trong đúng profile rồi đồng bộ lại để thay kết quả cũ. Không sửa tay số lời mời trong dữ liệu, không bấm gửi / hủy / chấp nhận lời mời trên Google.

### v2.4.4: đọc đúng lời mời Family đang chờ

- Nhận diện thẻ email có dòng **“Lời mời sẽ hết hạn vào ngày…”** / **“Invitation expires…”** là lời mời chưa được chấp nhận, không phải thành viên đã tham gia và không phải lời mời đã hết hạn. Không tự đoán ngày hết hạn theo lịch / năm; chỉ đọc trạng thái Google hiển thị.
- Quét cả thẻ lời mời dạng div khi các thành viên dùng link/listitem, không dừng sau khi đã đọc được thẻ thành viên; loại trùng thẻ lồng nhau hoặc cùng một lời mời hiển thị hai lần. Ví dụ ảnh có 5 người và 1 thẻ lời mời sẽ thành **5/6 người · 1 lời mời chờ**.
- Chỉ xác nhận số lời mời (kể cả 0) khi đã thu được danh sách đầy đủ, không có “xem thêm”, nội dung cắt ngắn, thẻ chưa rõ hoặc lời mời bị bỏ sót. Khi chưa chắc, hiển thị **“Lời mời chờ: chưa xác định”**. Lời mời được Google ghi **“đã hết hạn”** không tính là đang chờ.
- Đọc lặp danh sách ổn định trước khi đóng tab kiểm tra để giảm bỏ sót thẻ lời mời tải chậm; bằng chứng thẻ mời được ưu tiên giữ trong **Chi tiết → Family**. Không gửi, hủy hay chấp nhận lời mời.
- Để cập nhật kết quả cũ: đợi dọn tab xong, Reload extension **v2.4.4** trong từng profile cần kiểm tra, Ctrl+F5 trung tâm rồi đồng bộ lại. Không ghép mã lại hoặc sửa tay dữ liệu từ ảnh.

### v2.4.3: sửa tên đảo thứ tự giữa Google Account và Family

- Chẩn đoán thật từ v2.4.2 cho thấy nút tài khoản là **“Quynh Nhi”**, nhưng thẻ Family là **“Nhi Quynh”**. So khớp nguyên thứ tự khiến vai trò không xác định dù đã đọc đủ nhóm.
- Bản mới cho phép đổi thứ tự hai khối họ/tên khi toàn bộ từ vẫn khớp, giữ nguyên dấu và số lần xuất hiện từng từ. Chỉ dùng khi danh sách đã tải xong, có một quản lý, không có “xem thêm” và chỉ một thẻ khớp. Nếu cả “Quynh Nhi” và “Nhi Quynh” là hai thẻ khác nhau, vẫn chưa xác định; không dùng tên gần giống, tên thiếu hay tên bỏ dấu để đoán.
- Cột Family giải thích riêng **bộ kết nối còn cũ**, **kết quả từ lần đọc cũ** hoặc **chưa đối chiếu được tài khoản**. Cập nhật extension trong một profile không cập nhật các profile khác; mỗi profile cần báo v2.4.3 rồi đồng bộ lại.
- Mục Chi tiết giữ bằng chứng “khớp duy nhất toàn bộ tên sau khi đổi thứ tự họ/tên”. Không sửa hồi tố vai trò từ dữ liệu lịch sử hoặc tự gán chủ nhóm từ ảnh.

### v2.4.2: xác định nguyên nhân vai trò Family còn chưa rõ

- Sửa tách tên trên thẻ khi tên bị chia thành nhiều dòng; bỏ ký tự định dạng vô hình khi đối chiếu, vẫn giữ dấu tiếng Việt và không đoán từ tên gần giống.
- Khi danh sách Family tải trước tên tài khoản, chờ thêm tối đa khoảng 2,5 giây để có cơ hội nhận diện vai trò. Hết thời gian vẫn giữ dữ liệu nhóm đã đọc, không bịa vai trò.
- Mục **Chi tiết → Family** lưu bằng chứng ngắn: phiên bản bộ đọc, lý do không khớp, tên tài khoản Google và tên trên thẻ quản lý. Không lưu toàn bộ HTML, cookie hoặc mật khẩu.
- Chờ lệnh hiện tại dọn tab xong, Reload extension từ `.\extension` trong đúng profile. Mở lại trang Kết nối/trạng thái và xác nhận **v2.4.2** trước khi đồng bộ. Nếu Family vẫn chưa rõ, xem các dòng chẩn đoán trong **Chi tiết**; không thể kết luận chỉ bằng ảnh danh sách thẻ.

### Các file theme sử dụng

```text
.\theme-package\theme.css    # Nguồn gốc, không sửa
.\extension\theme.css        # Sinh tự động, thay font import bằng font cục bộ
.\extension\styles.css       # Adapter dùng chung / popup / connector
.\hub\public\hub.css         # Bố cục quản trị và responsive
.\extension\lib\icons.js     # Component SVG cục bộ
```

Muốn cập nhật lại từ theme nguồn / tải lại font, chạy `npm.cmd run theme:sync` tại `.` (bước phát triển này cần Internet). File CSS sinh giữ nguyên phần component/token gốc; không sửa trực tiếp phần sinh. `theme-package/demo.html` là tài liệu tham khảo, không được serve/copy làm giao diện runtime; script inline và CDN trong demo không chạy trong ứng dụng.

## Mới ở v2.4: nhận diện tài khoản chỉ còn 15 GB miễn phí

- Bố cục Google One như ảnh đã báo: **ô Bộ nhớ ghi tổng hạn mức 15 GB**, có giao diện giới thiệu/nâng cấp, **không có thẻ Gói hiện tại hoặc Quản lý gói**, không có tín hiệu gói đang hoạt động/chia sẻ mâu thuẫn → ghi **Không có gói Google One / AI · Miễn phí, tổng hạn mức 15 GB**.
- Không lấy tên **Google AI Pro** trong banner mời mua / ưu đãi làm gói hiện tại. Không coi **15 GB đã dùng trong 5 TB**, **còn trống 15 GB**, số 15 GB đơn lẻ hoặc quảng cáo lưu trữ là tài khoản miễn phí.
- Chỉ tự ghi trạng thái này sau khi xác nhận đúng email, trang tải xong, dữ liệu không bị cắt và kết quả không có gói ổn định qua nhiều lần đọc (ít nhất 1,5 giây). Nếu có tín hiệu mâu thuẫn / chưa rõ thì giữ dữ liệu trước đó cùng lỗi đọc, không kết luận mất gói.
- Nếu cùng email/profile trước đó đã ghi nhận gói, nay kiểm tra ra không có gói: hiện **Mất gói đã ghi nhận · trước đó [tên gói]** và thời điểm phát hiện. Không tự đổi thời điểm này thành ngày Google hủy gói hoặc ngày hết hạn.
- Nếu lần đầu thấy tài khoản miễn phí: chỉ hiện **Không có gói**, không bịa lịch sử từng có gói. Nếu gói xuất hiện trở lại thì không tiếp tục gắn nhãn mất gói. Dữ liệu Family vẫn kiểm tra/lưu riêng; mất quyền lợi gói không đồng nghĩa đã rời Family.
- Có bộ lọc **Không có gói**, **Mất gói đã ghi nhận**, chi tiết cơ sở nhận diện và thêm cột tổng hạn mức / thay đổi gói vào CSV. Dữ liệu cũ không có các trường mới vẫn dùng được.

**Cần Reload extension v2.4.0** ở mỗi profile từ `.\extension`, sau đó mở lại trang trạng thái nếu cần và chạy **Đồng bộ AI/Family**. Không cần ghép mã lại. Ctrl+F5 chỉ tải lại trang trung tâm, không nạp bộ đọc mới vào extension. Không thay trạng thái tài khoản thật chỉ từ ảnh; cần một lần đọc mới đúng phiên.

Đây là nhận diện trạng thái đang hiển thị trên Google One, không phải xác minh thanh toán bằng API. Không khẳng định tài khoản chưa bao giờ đăng ký, lý do mất quyền lợi, hạn thanh toán hoặc mọi quyền AI thuộc sản phẩm/tổ chức khác chỉ từ hạn mức 15 GB.

## Thay đổi v2.3.2: gỡ hoàn toàn phần RAM

- Không còn đo bộ nhớ, ngưỡng RAM, bộ chặn “Chờ đủ RAM”, cài đặt ngưỡng hoặc xác nhận chạy dưới ngưỡng.
- Các lệnh cũ chỉ bị chặn bởi RAM tự trở về trạng thái chờ profile nhận lượt sau khi trung tâm được cập nhật. Không cần xác nhận ngoại lệ hoặc tạo lại lệnh.
- Xóa cấu hình ngưỡng và thông tin ngoại lệ cũ khỏi dữ liệu đang dùng; bỏ các thông báo RAM cũ khỏi hàng đợi. Không xóa tài khoản, kết quả AI/Family, mã ghép hoặc profile đã ẩn.
- Vẫn giữ **một profile kiểm tra tại một thời điểm trên toàn máy**, chờ đóng xong tab kiểm tra trước lượt tiếp theo. Nút tạm dừng / tiếp tục, quyền Google và kiểm tra email vẫn có hiệu lực.
- Bỏ chặn RAM không bảo đảm máy không hết bộ nhớ; công cụ không tự đóng tab/profile bạn dùng hoặc tắt tiến trình trình duyệt để giải phóng bộ nhớ.

Phần gỡ chặn RAM vẫn giữ ở v2.4; không đo RAM và không có xác nhận ngoại lệ. Khởi động lại server rồi **Ctrl + F5** tại trang trung tâm. Để có bộ đọc miễn phí 15 GB mới, cần Reload extension v2.4.0 như hướng dẫn trên, không ghép mã lại.

## 1. Chạy trung tâm

Cần Node.js 20 trở lên. Gói có sẵn tệp cần thiết để chạy ngay sau khi giải nén.

Mở PowerShell tại thư mục chứa `Start-Center.ps1` và chạy lệnh sau.

```powershell
.\Start-Center.ps1
```

Nếu PowerShell chặn script, chạy Hub trực tiếp bằng Node.js.

```powershell
node .\hub\server.mjs --open
```

Giữ server chạy. Có thể mở cùng trang trung tâm từ nhiều trình duyệt trên máy. Chỉ dùng **http://127.0.0.1:47831**, không thay bằng `localhost` hoặc địa chỉ LAN. Server chỉ lắng nghe loopback. Ctrl+C để dừng; không chạy hai server cùng dữ liệu. Báo cổng bận có thể là trung tâm đã chạy.

## 2. Cài bộ kết nối vào mỗi profile

Extension trong một profile không thể đọc phiên Google của profile khác. Vì thế mỗi profile cần ghép riêng; thao tác và dữ liệu sau đó tập trung ở trang chung.

1. Trong đúng Chrome / Edge profile, mở `chrome://extensions` / `edge://extensions`.
2. Bật **Chế độ dành cho nhà phát triển**.
3. Bấm **Tải tiện ích đã giải nén / Load unpacked** và chọn thư mục `extension` chứa `manifest.json` trong gói. Nếu tiện ích đã được cài từ chính thư mục này, bấm **Tải lại / Reload**. Phiên bản hiện tại là **2.8.1**, dùng với Chrome hoặc Edge 120 trở lên.

4. Ghim **Gmail Center · Bộ kết nối profile** trên thanh công cụ.
5. Ở trung tâm, trên đúng thẻ profile bấm **Tạo mã kết nối**.
6. Trong profile đó, biểu tượng extension → **Kết nối / trạng thái profile này** → dán mã → kết nối.
7. Bấm **Cấp quyền phát hiện & đồng bộ Google**, cho phép:
   - `accounts.google.com`: đọc giao diện bộ chọn tài khoản.
   - `one.google.com`: đọc gói Google AI / One.
   - `myaccount.google.com`, `families.google.com`: đọc Family.
8. Ghép và cấp quyền xong **có thể đóng tab kết nối**. Service worker + alarms nhận lệnh nền khi profile còn được trình duyệt chạy.

Mã ngẫu nhiên có hiệu lực 5 phút, một lần sử dụng. Không chia sẻ mã. Phải dùng mã trên đúng profile: website không thể tự đọc tên thư mục profile của extension. Nếu profile không hiện trong danh sách mặc định, chọn **Kết nối profile khác** và đặt tên trong extension.

Danh sách profile lấy tên / thư mục từ `Local State` ở vị trí mặc định của Chrome / Edge / Brave / Chromium / Cốc Cốc. Không lấy email lưu trong cấu hình làm bằng chứng đăng nhập; không đọc cookie / mật khẩu. Trình duyệt tùy chỉnh có thể ghép thủ công nếu tương thích Manifest V3; **Firefox chưa hỗ trợ**. Không dùng ẩn danh. Không tự cài extension vào các profile bằng chỉnh cấu hình.

## 3. Cách dùng

- **Đồng bộ AI/Family tất cả profile:** đưa lệnh vào hàng đợi cho các profile đã ghép. Không kiểm tra đồng thời nhiều profile.
- **Đồng bộ AI/Family trên thẻ profile:** tìm email rồi kiểm tra gói / Family của profile đó.
- **Đồng bộ AI/Family trên dòng email:** kiểm tra riêng email đã biết, bỏ bước phát hiện toàn bộ tài khoản.
- **Chỉ tìm email:** chỉ thu thập danh sách email từ bộ chọn Google, **không đọc gói AI hoặc Family**. Hàng đợi ghi rõ loại lệnh.
- **Gmail / Google AI / Family ↗:** gửi lệnh mở trang trong đúng profile nguồn, không mở bằng profile đang xem trung tâm. Trang được giữ cho bạn dùng; gợi ý `authuser=email` có thể bị Google bỏ qua nên vẫn cần đối chiếu email nếu thao tác thủ công.
- **Chi tiết:** xem các đoạn đối chiếu ngắn, trang nguồn, thời điểm và lỗi. Không có hộp duyệt bắt buộc.
- **Xóa bộ lọc:** xóa từ khóa tìm kiếm, chọn lại tất cả profile và mọi tình trạng; không xóa tài khoản hoặc kết quả đã lưu.
- **Bấm thẻ thống kê:** lọc email theo nội dung thẻ rồi cuộn đến bảng; bấm **Email đã phát hiện** để hiện tất cả. Thẻ **Slot Family trống** chỉ hiện mỗi email quản lý còn chỗ một lần từ nguồn mới nhất, số slot trên card không phải số dòng.
- **Ẩn email / Hiện email:** che hoặc hiện địa chỉ trong bảng tài khoản, không thay đổi danh sách quản lý. Lựa chọn được nhớ trên trình duyệt. Chi tiết, xác nhận xóa, hàng đợi và báo cáo vẫn có thể chứa email thật.
- **Xóa tài khoản / Xóa profile trên dòng email:** kiểm tra phạm vi trong hộp xác nhận; chỉ xóa khỏi quản lý trung tâm, không thao tác xóa/đăng xuất trên Google. Tài khoản khôi phục từ **Tài khoản đã xóa**, profile từ **Profile đã xóa**.
- **Tạm dừng cấp lượt mới:** không cấp việc mới, giữ nguyên dữ liệu / hàng đợi; không ép dừng lượt đang chạy. Thiết lập lưu qua khởi động lại.
- **Hủy lệnh:** dừng chấp nhận kết quả mới của lệnh. Tab hiện tại có thể mất khoảng 20 giây hoặc hơn để đóng; lượt tiếp theo vẫn phải chờ xác nhận dọn tab.
- **Ngắt:** thu hồi token profile, không đăng xuất Google. Profile đang giữ lượt cần hủy và dọn tab/trả lượt trước khi ngắt.
- **Xuất CSV / JSON:** xuất dữ liệu đang quản lý, không xuất token / mật khẩu / cookie. JSON là báo cáo, không phải bản khôi phục toàn bộ ứng dụng.

Một email có thể hiện ở nhiều profile, mỗi phiên giữ riêng nguồn dữ liệu. Số email duy nhất và số phiên được đếm riêng, không trộn / ghi đè giữa các profile.

**Card Slot Family trống:** cộng `6 − số người đã tham gia − số lời mời chờ` của từng email quản lý duy nhất theo lần đọc Family mới nhất. **Mỗi lời mời chờ chiếm một slot**. Ví dụ 5/6 người và 1 lời mời chờ đóng góp **0 slot**; 4 người và 1 lời mời chờ đóng góp **1 slot**. Chưa rõ số người hoặc số lời mời thì chưa tính. Đây là thống kê toàn bộ danh sách đang quản lý, không bảo đảm mọi điều kiện gửi thêm lời mời trên Google; phần chưa đủ dữ liệu được ghi riêng và kết quả offline vẫn là dữ liệu đã lưu.

Bấm card để lọc các email quản lý thực sự đóng góp số slot dương. Các phiên cùng email ở nhiều profile chỉ hiện một bản mới nhất, không lấy profile cũ có nhiều chỗ hơn. Bộ lọc không thay đổi tổng card hoặc lựa chọn che email.

### Bảng tài khoản dễ đọc

- Cột **Google AI / One** chỉ hiện **gói đã đọc / không có gói** và **tổng hạn mức bằng GB**. Không lặp lại “Chưa xác định” cho gia hạn và nguồn quyền lợi ở bảng chính; không tự đổi gói thành “đang hoạt động” chỉ vì đã đọc được tên. Chưa có tên gói hoặc hạn mức thì ghi rõ phần chưa đọc được, không tự mặc định 15 GB.
- Trạng thái gia hạn, nguồn quyền lợi và thông tin ngày vẫn được giữ trong dữ liệu, xuất báo cáo và mục **Chi tiết**. Cảnh báo mất gói đã ghi nhận chuyển sang cột **Kết quả đồng bộ**, cùng các lỗi đọc; không mất bộ lọc “Mất gói đã ghi nhận”.
- Email / profile, nhãn gói, Family và hai thời điểm kiểm tra có phân cấp chữ rõ hơn; hàng xen kẽ nền và có phản hồi khi rê chuột / dùng bàn phím. **Đồng bộ**, **Chi tiết** và ba nút mở Google vẫn giữ đúng email/profile nguồn.
- Nút **Ẩn email** / **Hiện email** ở đầu bảng che cả địa chỉ trong lỗi và nhãn truy cập, không làm mất các dòng hay bộ lọc. Không dùng chế độ này như phương án bảo vệ toàn trang khi chia sẻ màn hình: ô tìm kiếm và những phần ngoài bảng có thể còn email thật.
- Màn hình hẹp chuyển mỗi hàng thành thẻ có nhãn từng mục, không cần vuốt ngang toàn bảng. Đây chỉ là thay đổi hiển thị: **Ctrl+F5** trang trung tâm để áp dụng, không cần Reload extension hoặc chạy đồng bộ lại.
- Từ v2.4.17, thao tác đồng bộ/xuất và bộ lọc ở trong cùng panel tài khoản. Bảng desktop cuộn trong khung có tiêu đề cột cố định; các ghi chú dài thu vào mục mở rộng cuối panel. Khi bộ lọc không có kết quả, dùng **Xóa bộ lọc** thay vì chạy tìm email lại.

### Hàng đợi tuần tự

1. Nhiều extension có thể hỏi nhận lệnh cùng lúc, nhưng chỉ một profile được cấp lượt.
2. Profile chạy lần lượt các tài khoản và các trang Google One / Family; các tab do công cụ mở tự đóng.
3. Lệnh kết thúc vẫn giữ lượt tới khi bộ kết nối xác nhận đã dọn tab. Hủy / xóa profile / mất liên lạc không tự bỏ lượt, vì trang cũ có thể còn chạy.
4. Nếu trung tâm khởi động lại, lệnh chưa nhận vẫn chờ. Lệnh đang chạy được đánh dấu gián đoạn và giữ lượt dọn tab; mở lại bộ kết nối để dọn rồi bấm đồng bộ mới.
5. Profile offline đang chờ không cản profile online khác nhận lượt rảnh. Không cam kết FIFO theo tên profile; thứ tự thực tế theo profile hỏi nhận lệnh khi đủ điều kiện.
6. Không có giới hạn theo RAM; vẫn kiểm tra tương thích giao thức, tạm dừng thủ công, khóa tuần tự và quyền Google.

Giao diện hàng đợi có bốn bộ đếm **đang chờ / đang kiểm tra / chờ dọn tab / đã kết thúc**. Mọi lệnh đang chờ hoặc chưa trả lượt luôn hiện trước lịch sử (tối đa 20 lệnh kết thúc gần nhất). Bộ đếm tính trên dữ liệu trung tâm trả về, không phải tổng lịch sử vĩnh viễn; “đã kết thúc” gồm cả chưa đầy đủ, lỗi và đã dừng.

Biểu tượng xoay chỉ hiện cho lệnh được báo đang chạy, còn liên lạc và chưa bị đánh dấu chậm. Bước hiện tại (tìm email, đọc Google AI hoặc Family) lấy từ báo cáo thật của bộ kết nối. Chờ nhận lệnh / dọn tab dùng biểu tượng tĩnh; mất kết nối trung tâm hoặc thiếu cập nhật sẽ dừng loading và ghi rõ trạng thái đã lưu / chưa xác nhận. Thanh tiến độ chỉ dùng số tài khoản đã xử lý / tổng số được báo cáo, **không phải tỷ lệ thành công**, không tự chạy phần trăm hoặc đoán thời gian còn lại. Lệnh hoàn tất nhưng chưa dọn tab vẫn hiện ở nhóm hoạt động, kèm kết quả đọc AI/Family.

**Kết quả đọc AI/Family tách riêng khỏi việc tìm đủ email trong profile:** nếu báo cáo cuối xác nhận đã đọc xong AI/Family cho các tài khoản được kiểm tra và không có mục lỗi, nhãn là **“Đã đọc AI/Family”** (xanh). Cảnh báo bộ chọn tài khoản nằm riêng ở **“Lưu ý tìm email: chưa xác nhận đủ danh sách profile”**; không gọi phần đọc thành công là “Đồng bộ chưa đầy đủ”. Nếu có mục đọc lỗi, nhãn là **“AI/Family có mục cần xử lý”**. Lịch sử `partial` không đủ bằng chứng kết quả đọc vẫn hiện **“AI/Family cần kiểm tra lại”**, không tự suy ra thành công chỉ từ số 1/1 hoặc dữ liệu tài khoản đang lưu. Cách hiển thị này dùng báo cáo đã có, không sửa trạng thái gốc trong dữ liệu hay yêu cầu đồng bộ lại. “Đã đọc” xác nhận tên gói / tình trạng Family, không khẳng định mọi trường phụ (trạng thái thanh toán, nguồn quyền lợi, vai trò) đã xác định được.

### Đóng tab / cửa sổ / trình duyệt

| Tình huống | Hành vi |
| --- | --- |
| Đóng tab kết nối | Không ngừng service worker; có thể nhận lệnh nền. |
| Đóng cửa sổ profile | Có thể tiếp tục nếu Chrome/Edge giữ profile hoạt động nền; phụ thuộc cài đặt / chính sách, không bảo đảm cho mọi profile. |
| Thoát hẳn trình duyệt / profile bị dừng / Windows ngủ | Không đọc dữ liệu mới; dữ liệu cũ, mã ghép và lệnh chờ vẫn giữ. |
| Mở lại profile | Alarm được khôi phục; không cần ghép hoặc mở tab kết nối lại, trừ khi đã tạm dừng / thiếu quyền. |

Quyền `background` hỗ trợ nền khi được trình duyệt cho phép; Chrome tại `chrome://settings/system`, Edge tại `edge://settings/systemAndPerformance` có tùy chọn cho phép tiện ích / ứng dụng tiếp tục chạy nền. Ứng dụng **không tự đổi cài đặt này**. Alarm khoảng 30 giây có thể bị trì hoãn khi máy bận/ngủ; trung tâm chỉ dùng heartbeat gần đây làm dấu hiệu liên lạc, không chứng minh profile chắc chắn đang chạy.

**Chưa có bộ điều phối native tự mở rồi đóng profile đã tắt.** Đồng bộ mới vẫn cần profile hoạt động. Nếu nền còn chạy nhưng không còn cửa sổ, một lệnh kiểm tra có thể tạo cửa sổ thu nhỏ để đọc rồi đóng các tab của công cụ; không tạo cửa sổ chỉ để giữ online, không tắt các cửa sổ bạn đang dùng.

## 4. Xóa / khôi phục tài khoản và profile

### Tài khoản trong đúng profile

1. Ở **Danh sách tài khoản Google**, bấm **Xóa tài khoản** trên dòng email → kiểm tra cả email và tên profile → xác nhận.
2. Dòng biến mất khỏi bảng/thống kê/CSV, không tự hiện lại khi đồng bộ. Cùng email trong profile khác không bị ảnh hưởng. Các quan sát đã lưu và lịch sử lệnh vẫn được giữ, không xóa vĩnh viễn dữ liệu khỏi máy.
3. Bấm **Tài khoản đã xóa (N)** → **Khôi phục** để hiển thị lại dữ liệu cũ. Không tự chạy đồng bộ; thời điểm kiểm tra giữ nguyên.
4. Nếu profile đã bị xóa, khôi phục profile trước. Tài khoản của profile đã ngắt kết nối vẫn có thể xóa/khôi phục bản ghi cục bộ; không tự ghép lại bộ kết nối.

### Toàn bộ profile

1. Trên thẻ profile bấm **Xóa khỏi trung tâm**, hoặc tại dòng email bấm **Xóa profile** → kiểm tra tên và số tài khoản bị ảnh hưởng → xác nhận. Hủy không thay đổi gì.
2. Profile không tự hiện lại sau quét / khởi động lại. Các tài khoản và lịch sử liên quan tạm ẩn khỏi danh sách chính.
3. Lệnh chờ / đang chạy của profile bị dừng. Nếu giữ lượt, bộ kết nối phải dọn tab/trả lượt rồi profile khác mới được chạy. Không tự bỏ khóa khi profile offline.
4. Bấm **Profile đã xóa (N)** → **Khôi phục** để hiện lại dữ liệu / kết nối cũ. Không tự chạy lại lệnh đã dừng.

Đây là xóa khỏi quản lý có thể phục hồi, **không xóa thư mục Chrome/Edge, không xóa lịch sử/mật khẩu, không đăng xuất Gmail**. Muốn xóa profile thật, dùng quản lý profile của trình duyệt. Profile cùng email ở nơi khác không bị ảnh hưởng.

## 5. Giới hạn đọc dữ liệu Google

- Tiện ích đọc giao diện Google tiếng Việt / Anh và thao tác trên giao diện Family theo lịch gỡ đã lưu. Tiện ích không dùng API nội bộ hoặc lấy cookie. Khi Google đổi bố cục, khung hoặc nhãn, bạn có thể cần cập nhật tiện ích.
- Bộ chọn có thể hiển thị tài khoản được ghi nhớ nhưng đã đăng xuất; đó không phải phiên đã xác thực. Nếu chuyển thẳng sang Google One hoặc bộ chọn không đọc được, thử trang menu công khai; nếu cả hai trả empty, dùng **Đọc menu tài khoản đang mở** theo hướng dẫn v2.4.7. Không tự bấm chọn tài khoản, mở menu trong Gmail hoặc cuộn danh sách Google. Không coi email mặc định làm dự phòng là toàn bộ profile.
- Khi kiểm tra gói/Family, email được xác nhận qua nút Tài khoản Google trên trang, **không tin `authuser`, số thứ tự `/u/0` hoặc email trong danh sách thành viên**.
- Tiện ích gửi lời mời hoặc gỡ ngay khi bạn xác nhận thao tác, và gỡ theo lịch đã lưu. Người nhận tự chấp nhận lời mời. Tiện ích không tự đăng nhập, nhập mật khẩu, vượt xác minh hoặc mua/hủy gói. Nếu Google yêu cầu xác minh, bạn xử lý trực tiếp rồi đồng bộ lại.
- Tên gói trong quảng cáo nâng cấp không phải gói đang dùng. Thấy Google AI Pro không chứng minh trạng thái trả phí/dùng thử/gia hạn. Chưa có nội dung rõ thì để **Chưa xác định**, không suy ra “không có gói”.
- Tài khoản miễn phí 15 GB được nhận diện theo nhiều tín hiệu của giao diện như mục v2.4 ở trên, không chỉ theo con số dung lượng. Quyền lợi tổ chức / sản phẩm AI riêng hoặc thanh toán bên thứ ba vẫn cần kiểm tra nguồn quản lý tương ứng.
- “Là thành viên kể từ” không phải ngày hết hạn. Ngày thanh toán/kết thúc giữ nguyên nhãn hiển thị, không tự tính hạn.
- Family: tổng người đã tham gia gồm quản lý, tối đa 6; lời mời chờ tách riêng, không tính thành viên trước khi được chấp nhận. Bộ đọc dùng tổng có nhãn rõ hoặc danh sách thẻ có một quản lý, từng thẻ có vai trò / trạng thái lời mời và không thấy “xem thêm”. Dòng “Lời mời sẽ hết hạn…” vẫn là lời mời đang chờ; chỉ dòng Google ghi “đã hết hạn” mới bị loại khỏi số chờ. Chưa đọc đủ thì số lời mời chưa xác định, không mặc định 0. Danh sách ảo hóa vẫn có thể thiếu; đây không phải API xác thực.
- Vai trò Family đọc từ thẻ “Người quản lý gia đình” / “Thành viên” đối chiếu với tài khoản Google đang mở: ưu tiên email hiển thị trên thẻ, dấu “(Bạn)/(You)” hoặc tên hiển thị khớp duy nhất. Hỗ trợ tên xuống dòng, nhãn tài khoản không có ngoặc, chữ avatar đứng trước tên và đảo thứ tự họ/tên khi đủ điều kiện ở mục v2.4.3. Không chỉ thấy dòng quản lý là gán chủ nhóm cho mọi email; không khớp / trùng tên thì vẫn chưa xác định. Tên hiển thị không phải định danh tuyệt đối; không suy ra người trả tiền từ vai trò Family hay “gói chia sẻ với gia đình”. Sau cập nhật bộ đọc, chờ dọn tab xong, Reload extension trong từng profile cần kiểm tra rồi đồng bộ lại; không cần ghép mã lại. Ctrl+F5 trung tâm chỉ cập nhật giao diện, không nạp lại bộ đọc trong extension.
- Kết quả lỗi/không xác định không xóa kết quả tốt cũ. Lỗi và thời điểm vẫn hiện. Email không còn được phát hiện được đánh dấu, không tự xóa.
- Trung tâm không tự quét tài khoản định kỳ. Mỗi lượt tìm email đọc tối đa 100 địa chỉ từ bộ chọn. Trung tâm kiểm tra các lịch gỡ đã lưu và gửi lệnh đến hạn riêng cho profile quản lý.

## 6. Dữ liệu, sao lưu, riêng tư

```text
data\hub-state.json
data\hub-state.json.bak
```

- Ghi dữ liệu tuần tự qua file tạm + đổi tên. `.bak` là bản ngay trước lần ghi gần nhất, không phải lịch sử lâu dài.
- Khi sao lưu hoặc chuyển máy, dừng cả trung tâm và web. Sao lưu `hub-state.json` và bản `.bak` ở nơi an toàn. Xuất danh sách riêng trên web hoặc sao lưu `data\management`. Thư mục `data\private` chứa bí mật Telegram, nên kết nối lại bot khi chuyển máy. Nếu mã ghép trong tiện ích không khớp với bản sao lưu, ghép lại profile.
- Bản sao lưu trước khi gỡ phần RAM (nếu có) vẫn giữ nguyên để dự phòng; chỉ dữ liệu đang dùng được chuyển đổi. Nạp bản cũ vào v2.3.2 sẽ tự loại các cấu hình RAM đã bỏ.
- Cập nhật không xóa dữ liệu v1 trong extension; trang kết nối có nút xuất nếu còn. Dữ liệu thủ công v1 không được nhập như kết quả đồng bộ mới.
- Server chỉ loopback, kiểm tra Host/Origin, phiên HttpOnly SameSite=Strict và CSRF. Mã ghép ngẫu nhiên dùng một lần, giới hạn thử mã. Token riêng từng profile; server lưu hash, extension giữ token cục bộ. API không công khai token.
- Dữ liệu, bản sao lưu và báo cáo chứa email / tên / trạng thái cá nhân; **không mã hóa bởi ứng dụng**. Người có quyền đọc máy/profile có thể xem; không chia sẻ công khai.
- Không đọc inbox Gmail, Cookies, Login Data hoặc mật khẩu Google. `hubSession` là cookie nội bộ của trung tâm, không phải cookie Google.
- Giao diện dùng mã và phông chữ cục bộ. Các trang Google giao tiếp với Google. Khi bạn kết nối bot, backend web liên lạc với Telegram để xác thực, nhận lệnh và gửi thông báo có tên gói, email che một phần, trạng thái và các mốc ngày. Inventory chỉ đọc tên và thư mục profile ở cấu hình mặc định.

## 7. Xử lý sự cố

| Vấn đề | Cách xử lý |
| --- | --- |
| Trang kẹt “Đang tải”, không có icon / tài khoản; Console báo `/queue.js` 404 | Do giao diện mới từng phụ thuộc đường dẫn chưa có trong tiến trình trung tâm cũ. Bản sửa dùng module dùng chung đã có sẵn: cập nhật mã rồi Ctrl+F5 trang trung tâm, không cần ngắt lệnh / ghép lại. Các thay đổi logic server chỉ nạp sau khi khởi động lại; chờ dọn tab xong trước khi làm việc đó. |
| Vẫn thấy phần RAM sau cập nhật | Khởi động lại đúng server dự án và Ctrl+F5 trang trung tâm. Không cần đổi ngưỡng / xác nhận ngoại lệ nữa. |
| Lệnh bị RAM chặn từ bản cũ | Bản mới tự bỏ chặn khi nạp dữ liệu. Đợi profile nhận lượt; không cần tạo lại lệnh. |
| Chờ lượt / chờ dọn tab | Xem **Kiểm tra tuần tự** để biết profile đang giữ lượt; mở lại profile đó cho bộ kết nối dọn tab. Không kill toàn bộ Chrome hoặc xóa file dữ liệu để ép bỏ khóa. |
| Chờ cập nhật extension | Bộ kết nối phải có giao thức trả lượt v2.3.0; Reload đúng extension, không cần ghép lại. |
| Family đủ số người nhưng vai trò vẫn chưa xác định | Đọc gợi ý dưới vai trò và xác nhận tab Kết nối/trạng thái của **từng profile** báo **v2.4.3**, rồi đồng bộ lại. V2.4.2 đã biết đọc thẻ nhưng còn bỏ sót trường hợp “Quynh Nhi” / “Nhi Quynh”. Mở **Chi tiết → Family** để xem lý do / hai tên đối chiếu. Báo cáo cũ không được tự đổi thành chủ nhóm; không sửa tay chỉ vì thấy một thẻ quản lý. |
| Google ghi quản lý “SUPPORT • Hoàng Nam GTA” nhưng bảng chưa đối chiếu được | Bản ghi xác nhận nút tài khoản là “Hoàng Nam GTA SUPPORT •”. Bộ đọc trước v2.4.12 từ chối dấu phân cách khi so tên đảo khối. Reload **v2.4.12** trong đúng profile rồi đồng bộ riêng dòng email; không lấy lại email hoặc sửa tay vai trò. Nếu vẫn chưa xác định, xem hai tên/lý do mới trong **Chi tiết → Family**. |
| Google có lời mời nhưng bảng ghi 0 | V2.4.3 từng bỏ sót thẻ “Lời mời sẽ hết hạn…”. Reload **v2.4.4** trong đúng profile rồi đồng bộ lại; xem thẻ lời mời trong **Chi tiết → Family**. Kết quả cũ không tự đổi thành 1 từ ảnh. Danh sách không đầy đủ phải hiện chưa xác định. |
| Google chỉ có “Gửi lời mời (còn 1 lời mời)” nhưng bảng ghi chưa xác định | Lỗi v2.4.4 đã coi chữ “lời mời” chung chung là thẻ bị bỏ sót. Reload **v2.4.5** và đồng bộ lại: danh sách đầy đủ không có thẻ lời mời sẽ ghi **0 lời mời chờ**. Số còn mời được không phải số đã mời đang chờ. |
| Chỉ thấy email, AI/Family chưa kiểm tra | Lệnh **Chỉ tìm email** không đọc AI/Family; dùng đúng nút **Đồng bộ AI/Family**. |
| Google One đã về miễn phí 15 GB nhưng bảng vẫn giữ Pro / Chưa xác định | Reload extension v2.4.0 trong đúng profile rồi đồng bộ lại. Bản cũ chưa đọc bố cục này. Bản mới vẫn không thay gói cũ nếu email không rõ, trang chưa tải xong hoặc có tín hiệu mâu thuẫn. |
| Hiện Không có gói nhưng không có nhãn Mất gói | Không có bản ghi gói trước đó của cùng email/profile. Phần mềm chỉ khẳng định trạng thái hiện tại, không tự bịa lịch sử. |
| Profile online nhưng thiếu quyền | Mở đúng profile → trạng thái extension → cấp đủ 4 miền Google. Online chỉ là liên lạc trung tâm. |
| Profile không liên lạc | Mở profile hoặc cho phép nền; nếu đã tạm dừng thì Tiếp tục. Dữ liệu/ghép nối không mất khi đóng profile. |
| Google yêu cầu xác minh / sai email | Dùng nút mở trang trong đúng profile, xử lý trực tiếp rồi kiểm tra lại. Không có cơ chế vượt xác minh. |
| Profile nhiều email nhưng chỉ thấy mail chính / hai nguồn đều empty | Dùng **v2.4.8 → popup → Cấp quyền đọc menu** (nếu chưa có) → **Bắt đầu chờ menu**. Chờ xác nhận lượt đã chạy rồi đóng popup, mở avatar Google trong 30 giây. Xem / xác nhận preview rồi chạy **Chỉ tìm email trên thẻ profile**. Nếu chưa đọc được, xem lỗi ngay cạnh nút và **Chẩn đoán nguồn đọc**. Không ghép mã riêng cho từng email. |
| Bấm đọc menu nhưng vẫn chỉ thấy câu mặc định, không có kết quả | V2.4.7 có thể mất phần bắt đầu đọc khi popup đóng lúc xin quyền. V2.4.8 tách cấp quyền / bắt đầu, có đếm ngược, hủy và lỗi rõ. Quyền đã cấp không có nghĩa lượt đọc đã bắt đầu; nút phải đổi trạng thái trước khi đóng popup. |
| Chẩn đoán báo “Mở trang Google…” / `attempts: 0` trước khi đọc | Đây là lỗi kiểm tra tab của popup, chưa phải lỗi iframe. Bấm **Mở trang Google để đọc menu**, rồi bấm **biểu tượng Gmail Center trên thanh công cụ của chính tab Google** và bắt đầu. Không mở `popup.html` như tab riêng. Popup sửa phân biệt URL bị Chrome ẩn (`url-unavailable`) với tab không được hỗ trợ (`unsupported-tab`); JSON cũ chưa đủ để xác định trường hợp nào. |
| Đọc đủ 30 lần, cây có `/widget/account` nhưng báo `menu-frame-not-visible` và DOM là `about:blank` | V2.4.9 ghép khung theo `src` nên có thể bỏ sót iframe đã điều hướng. Chờ dọn tab xong, Reload **v2.4.10**, đọc một lượt và giữ avatar Google trên trang mở. Bản mới chỉ đọc nội dung khi chính khung được trình duyệt xác nhận hiển thị; không suy ra lỗi quyền hoặc tự đọc khung ẩn. |
| Đã thử 30 lần, chẩn đoán frames vẫn là mảng rỗng | V2.4.8 chỉ ghi các iframe đã khớp nên thiếu thông tin khung bị bỏ qua. V2.4.9 giữ inventory và hỗ trợ vùng menu nằm trong trang. Đọc lại một lượt, rồi dùng **Sao chép chẩn đoán** nếu vẫn thiếu; không kết luận lỗi quyền hoặc yêu cầu cấp lại chỉ từ mảng rỗng cũ. |
| Không thấy profile sau quét | Kiểm tra **Profile đã xóa (N)**; profile tùy chỉnh có thể ghép thủ công. |
| Nút Xóa tài khoản bị khóa sau cập nhật | Server đang chạy chưa nạp API mới. Chờ dọn tab xong, khởi động lại Start-Center.ps1 rồi Ctrl+F5 trung tâm; không cần Reload extension hoặc ghép lại. |
| Tài khoản đã xóa không xuất hiện khi đồng bộ | Đây là lựa chọn được lưu theo email/profile. Mở **Tài khoản đã xóa** để khôi phục; nếu cả profile bị xóa, khôi phục profile trước. |
| Cổng 47831 bận | Có thể trung tâm đã chạy; mở trang. Không chạy server khác cùng dữ liệu. |

## 8. Kiểm thử / đóng gói

```powershell
npm.cmd test
npm.cmd run check
npm.cmd run test:browser -- --owner-plans
npm.cmd run test:browser
npm.cmd run package
```

- Nếu trình duyệt mặc định không nạp tiện ích thử nghiệm, đặt biến `BROWSER_PATH` trỏ đến tệp chạy Chromium hỗ trợ nạp tiện ích đã giải nén. Nếu phần mềm khác chèn tài nguyên vào trang thử, chạy `npm.cmd run test:browser -- --fixture-html`. Chế độ này đối chiếu HTML từ Hub thử với `hub/public/index.html` rồi đưa nguyên nội dung vào trình duyệt thử. Các kiểm tra tài nguyên ngoài vẫn được giữ nguyên.
- Unit tests dùng `node:test`: parser/identity, CSV, dữ liệu v1, API, CSRF/token, tài khoản và profile xóa/khôi phục, chống email tự hiện lại khi đồng bộ, cùng email ở nhiều profile, hàng đợi tuần tự/dọn tab, chuyển dữ liệu từng bị RAM chặn sang nhận lệnh bình thường, bố cục miễn phí 15 GB, tránh nhầm mức đã dùng/còn trống, theo dõi thay đổi gói và kiểm tra tab đọc menu (thiếu tab, URL bị ẩn, tab không hỗ trợ, không lộ dữ liệu URL).
- Browser test dùng hai profile thử nghiệm Chromium đủ quyền và một profile thiếu quyền, **profile thử nghiệm riêng** tại `.\.tmp`. Trang Google giả lập qua request interception; không dùng phiên Google thật. Kiểm tra layout 1920–320px, điều hướng bàn phím/mobile, bộ lọc, che email, xóa/khôi phục, thống kê slot Family, đóng tab kết nối vẫn nhận alarm, đánh thức worker, tuần tự một lượt, pause/resume, kết quả tập trung, không có UI RAM và chuyển từ Pro về miễn phí 15 GB theo bố cục đã gửi. Không bảo đảm mọi biến thể DOM Google thật đều đọc được.
- Server thử dùng cổng loopback ngẫu nhiên, bản sao extension trỏ cổng test; không dừng/dùng dữ liệu trung tâm thật. Node >=22 cần cho WebSocket của browser test; trung tâm/unit tests Node >=20.
- Browser test không bảo đảm mọi DOM Google thật được nhận diện và không phải benchmark bộ nhớ. Báo cáo/ảnh ở `.\artifacts`.
- Chạy `npm.cmd run test:manage` với Node.js 22 và Chromium để thử web trên dữ liệu mẫu và Telegram giả lập. Có thể đặt biến `BROWSER_PATH` tới tệp chạy của Chrome hoặc Edge.
- Chạy `npm.cmd run package` trong thư mục dự án để tạo bản đầy đủ. Chỉ khi cần thêm hai bản riêng mới chạy `npm.cmd run package -- -Separate`.

  ```text
  dist\gmail-center-full-v2.8.1.zip
  ```

  ZIP đầy đủ chứa mã nguồn Hub và tiện ích, `README.md`, script khởi động, script phát triển, kiểm thử, giao diện, font và giấy phép. Hub tạo thư mục `data` khi chạy lần đầu. Dữ liệu cá nhân và profile thử nghiệm nằm ngoài gói phát hành. Giải nén ZIP trước khi cài tiện ích.

## 9. Kiến trúc

```text
.
├── hub\server.mjs       # HTTP loopback + bảo vệ API
├── hub\web-server.mjs   # HTTP riêng cho web và bot
├── hub\management.mjs   # Nối API với các nguồn dữ liệu
├── hub\family-source.mjs         # Đọc kết quả đã đồng bộ
├── hub\subscription-import.mjs   # Kiểm tra CSV và JSON
├── hub\subscription-store.mjs    # Lưu dữ liệu riêng
├── hub\subscription-alerts.mjs   # Trạng thái và lịch nhắc theo giờ Việt Nam
├── hub\telegram.mjs              # Ghép người nhận và gửi tin
├── hub\store.mjs        # Dữ liệu, pairing, hàng đợi tuần tự
├── hub\owner-plans.mjs  # Kết quả gói và ngày nhập tay của chủ nhóm
├── extension\lib\owner-plans.js  # Gói trên Tài khoản Google
├── extension\lib\payments.js     # Danh sách Google Payments tùy chọn
├── hub\inventory.mjs    # Tên profile mặc định
├── hub\public\          # Trang trung tâm
├── extension\           # Bộ kết nối nền từng profile, parser, sync engine
├── Start-Center.ps1
├── tests\
└── scripts\
```

Công cụ độc lập, không liên kết với Google. Chỉ dùng với tài khoản của bạn hoặc tài khoản được phép quản lý.
