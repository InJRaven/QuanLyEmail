# Gmail Center Web v2.8.1

Theo dõi thời hạn của Google AI, Google One và YouTube. Bạn có thể dùng danh sách tự nhập độc lập hoặc xem thêm dữ liệu đã đồng bộ của chủ Family. Bản web chạy trên máy của bạn ở `127.0.0.1:47832`.

## 1. Khởi động

1. Giải nén toàn bộ ZIP. Nên dùng Node.js 22. Không cần cài gói npm.
2. Trên Windows, bấm đúp **Start-Web.cmd**. Nếu dùng dòng lệnh, mở PowerShell tại thư mục đã giải nén và chạy `node .\hub\web-server.mjs --open`.
3. Mở [Quản lý gói đăng ký](http://127.0.0.1:47832/manage.html). Nếu web đã chạy, lệnh trên sẽ dùng lại máy chủ ở cổng này.

Giữ máy tính thức, có mạng và giữ tiến trình web chạy để bot nhận lệnh, gửi tin. Có thể đóng tab web. Dùng Ctrl+C trong cửa sổ chạy web để dừng. Sau khi khởi động lại máy, mở **Start-Web.cmd**. Web tự đọc cấu hình lần trước.

Bản đầy đủ còn có `node .\hub\server.mjs --open` để chạy [Gmail Center](http://127.0.0.1:47831/) và web cùng lúc. Trong trường hợp này, nếu web do trung tâm khởi động, tắt tiến trình trung tâm cũng dừng web. Muốn chạy bot độc lập, hãy mở **Start-Web.cmd** trước. Liên kết **Xem Family** cần trung tâm đồng bộ đang chạy. Bản ZIP web chỉ đi kèm các tệp giao diện dùng chung trong thư mục `extension`.

## Mời thành viên trên web

Bấm **Mời thành viên** trên trang quản lý gói. Biểu mẫu mở trong [Gmail Center](http://127.0.0.1:47831/#family-invite) để dùng đúng kết nối với profile chủ nhóm. Tính năng này cần bản đầy đủ và tiện ích 2.8.1. Bạn có thể dùng mà không cần kết nối bot.

Đồng bộ tài khoản chủ nhóm, chọn đúng profile có chỗ trống, nhập email và xác nhận sau khi xem lại. Theo dõi hàng đợi để biết kết quả. Người nhận cần tự chấp nhận lời mời. Nếu kết quả chưa rõ, kiểm tra trên Google trước khi gửi lại. Khi họ đã tham gia, bạn có thể đặt lịch gỡ trong **Quản lý Family**.

## 2. Ghép bot Telegram

1. Mở [@BotFather](https://t.me/BotFather), gõ `/newbot`, đặt tên và sao chép token của bot riêng.
2. Mở [Thông báo Telegram](http://127.0.0.1:47832/manage.html#telegram), dán vào ô **Bot token** rồi bấm **Kết nối bot**. Không dán token vào chat hoặc tệp CSV.
3. Bấm **Mở Telegram** rồi **Start** trong cuộc trò chuyện riêng. [Liên kết mở bot](https://core.telegram.org/bots/features#deep-linking) mang mã ghép một lần và có hiệu lực 10 phút. Bot ghi nhận người nhận tự động. Không chuyển tiếp liên kết. Gõ `/start` trống trước khi ghép sẽ không chọn người nhận.
4. Chờ trạng thái **Đã bật thông báo**. Bot gửi bản tổng hợp đầu tiên. Có thể bấm **Gửi thử** hoặc gửi `/status` để xem các gói, `/help` để xem hướng dẫn.

**Tạm dừng** ngừng nhận lệnh và gửi thông báo tới khi bấm **Bật lại**. **Tạo liên kết mới** bỏ liên kết với người nhận cũ. **Ngắt kết nối** xóa cấu hình bot ở máy này và giữ danh sách gói. Nếu nghi token bị lộ, thu hồi token trong BotFather.

Bot dùng [getUpdates](https://core.telegram.org/bots/api#getupdates). Hãy dùng một bot riêng cho một máy chủ. Nếu bot có webhook, web sẽ báo lỗi và giữ nguyên webhook. Khi Telegram giới hạn tốc độ hoặc mất mạng, bot chờ trước khi thử lại.

## 3. Thông báo và mốc thời gian

- Bot lấy lần đọc đầu làm mốc so sánh. Khi trạng thái, loại ngày hoặc ngày của một mục đang theo dõi thay đổi, bot báo sau khi đọc được thay đổi. Lệnh `/status` liệt kê cả gói chưa có ngày.
- Từ **08:00 giờ Việt Nam**, bot nhắc trước 7, 3, 1 ngày, đúng ngày và một lần sau khi quá mốc. Nếu máy tắt lúc đến lịch, khi chạy lại sau 08:00 bot dùng mốc gần nhất và bỏ qua các mốc cũ hơn. Các nguồn trùng email, gói, loại ngày và ngày dùng chung một lần nhắc cho mỗi mốc.
- Bot bỏ qua nhắc theo ngày cho các dòng **Đã hết hạn**, **Không còn ghi nhận gói** hoặc chưa có ngày. Ngày gia hạn, ngày thu tiền, ngày hết hạn và ngày kết thúc dùng thử có ý nghĩa riêng. Qua ngày gia hạn chưa đủ để kết luận đã mất gói.
- Web dùng dữ liệu lưu trên máy. Muốn cập nhật từ Google, chạy Gmail Center và đồng bộ lại tài khoản chủ Family. Nút **Tải lại** chỉ đọc lại dữ liệu đã lưu. Dòng Google có dữ liệu cũ quá 48 giờ hoặc lỗi đồng bộ sẽ hiện **Cần đồng bộ lại**. Bot vẫn nhắc theo mốc đã lưu và kèm cảnh báo.
- Với gói Google chưa có ngày, bấm **Thêm ngày**, chọn loại ngày, kiểm tra trạng thái rồi lưu. Mục riêng giữ thông tin bạn nhập, kể cả khi dòng Google thay đổi. Dùng **Sửa** hoặc **Xóa** để cập nhật mục riêng. Ngày theo dõi và bot không mua, hủy, gia hạn gói hay gỡ thành viên.

## 4. Nhập và xuất dữ liệu

Tải [mẫu CSV](examples/subscriptions.csv) hoặc [mẫu JSON](examples/subscriptions.json). Bấm **Nhập CSV / JSON**, chọn tệp hoặc dán nội dung rồi bấm **Xem trước**. Kiểm tra số dòng mới, cập nhật, giữ nguyên và lỗi trước khi bấm **Xác nhận nhập**. Nếu dữ liệu đã thay đổi, cần xem trước lại.

```csv
owner,product,status,kind,date
owner@example.com,youtube-premium,active,renewal,2028-06-18
owner@example.com,google-ai-pro,cancelled-renewal,expiry,2028-07-01
```

| Trường | Giá trị |
| --- | --- |
| `owner` | Email chủ gói |
| `product` | `google-ai-plus`, `google-ai-pro`, `google-ai-ultra`, `google-one-other`, `youtube-premium`, `youtube-premium-lite`, `youtube-music-premium` |
| `status` | `active`, `trial`, `cancelled-renewal`, `expired`, `unknown` |
| `kind` | `expiry` hết hạn, `renewal` gia hạn, `payment` thanh toán, `trial` kết thúc dùng thử |
| `date` | `YYYY-MM-DD` hoặc `DD/MM/YYYY`, năm 2000–2099. Để trống cả `kind` và `date` khi chưa biết ngày. |

Tệp UTF-8, tối đa 1 MB và 1.000 mục mỗi lần nhập. Dùng đủ 5 trường. Mỗi cặp email và gói xuất hiện một lần trong tệp. Khi nhập lại, cặp đã có trong danh sách riêng sẽ được cập nhật. Mục vắng trong tệp được giữ nguyên. Nếu còn lỗi, cả lượt nhập chưa được ghi.

**Tải CSV** và **Tải JSON** xuất toàn bộ danh sách riêng với email đầy đủ. Tệp này không chứa dữ liệu gốc của Gmail Center, token hoặc chat ID. Tùy chọn **Ẩn email** chỉ che trên giao diện.

## 5. Tách backend và dữ liệu

| Thành phần | Đường dẫn mặc định | Mục đích |
| --- | --- | --- |
| Bộ đọc Family | `data\hub-state.json` | Đọc kết quả đồng bộ và mốc nhập tay của chủ nhóm. Web không ghi vào tệp này. |
| Dữ liệu riêng | `data\management\subscriptions.json` | Các gói thêm trên web và nhập từ CSV hoặc JSON |
| Cấu hình bí mật | `data\private\telegram-private.json` | Token, tài khoản nhận, trạng thái gửi và chống lặp |
| Nhật ký thay đổi | `data\private\subscription-events.json` | Mã băm để so sánh trạng thái qua các lần khởi động |

Tệp được tạo khi cần. Đặt biến môi trường trước khi khởi động để dùng các thư mục ngoài mã nguồn. Thay đường dẫn minh họa bên dưới bằng thư mục trên máy. `GMAIL_CENTER_DATA_DIR` trỏ đến thư mục chứa `hub-state.json`. Nếu chỉ dùng danh sách riêng, có thể bỏ dòng này.

```powershell
$env:GMAIL_CENTER_DATA_DIR = 'D:\GmailCenter\data'
$env:GMAIL_CENTER_IMPORT_DIR = 'D:\GmailCenter\imports'
$env:GMAIL_CENTER_PRIVATE_DIR = 'D:\GmailCenter\private'
node .\hub\web-server.mjs --open
```

Dừng máy chủ trước khi đổi thư mục. Để chuyển dữ liệu sang máy khác, xuất JSON và nhập lại, hoặc sao chép thư mục dữ liệu riêng khi web đã dừng. Tệp cấu hình Telegram lưu token dạng đọc được. Chỉ cấp quyền truy cập cho người được phép, giữ bí mật thư mục `private` và tránh đưa thư mục này vào bản chia sẻ mã nguồn. Bot gửi tên gói, trạng thái, mốc ngày và email che một phần đến Telegram. Không mở cổng web ra Internet. Web phục vụ người dùng trên máy và không có tài khoản đăng nhập riêng.

## 6. API dành cho phát triển

`hub/web-server.mjs` phục vụ HTTP và giao diện. `hub/management.mjs` nhận hai thành phần có thể thay thế là hàm `family(at)` chỉ đọc và kho `repository` có các phương thức `initialize`, `list`, `save`, `remove`, `preview`, `commit`. `hub/subscription-import.mjs` xử lý định dạng nhập, `hub/subscription-store.mjs` ghi dữ liệu và kiểm tra phiên bản. Có thể thêm bộ nhập hoặc thay kho lưu trữ mà vẫn giữ các API hiện có.

| Phương thức | Đường dẫn | Chức năng |
| --- | --- | --- |
| GET | `/api/manage` | Đọc danh sách, tình trạng nguồn Family, trạng thái Telegram và mã CSRF |
| GET | `/api/manage/export.csv`, `/api/manage/export.json` | Xuất danh sách riêng |
| POST | `/api/manage/save`, `/api/manage/remove` | Tạo, sửa hoặc xóa. Khi sửa hoặc xóa cần `id` và `previousUpdatedAt`. |
| POST | `/api/manage/preview` | Gửi `format` và `content` để xem trước và nhận `fingerprint` |
| POST | `/api/manage/import` | Gửi lại cùng nội dung, định dạng và `fingerprint` để ghi |
| POST | `/api/telegram/configure`, `/api/telegram/relink`, `/api/telegram/enabled`, `/api/telegram/test`, `/api/telegram/disconnect` | Cấu hình bot từ giao diện cục bộ |

Trang `/manage.html` tạo phiên HttpOnly. Thao tác ghi yêu cầu cùng nguồn, JSON và tiêu đề `X-Hub-CSRF` lấy từ `/api/manage`. Không gửi token qua URL. Tệp nhập không được chứa mật khẩu, token, dữ liệu đăng nhập hoặc bản sao toàn bộ `hub-state.json`.
