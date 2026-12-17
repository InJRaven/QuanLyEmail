# Triển khai Gmail Center trên mini PC (chạy 24/24, truy cập từ xa)

Gmail Center **chạy trực tiếp trên Windows**, không chạy trong Docker, vì cần mở Chrome và các profile đã đăng nhập Gmail. Docker chỉ chạy Caddy và cloudflared, bằng `deploy/docker-compose.yml`.

```
Internet → Cloudflare (Access) → cloudflared → Caddy (Docker) → host.docker.internal:47831 / 47832 → Node trên Windows
```

## 1. Tự chạy cùng Windows

1. Settings → System → Power: **Sleep = Never**. Bật tự đăng nhập Windows (`netplwiz`). Trong BIOS bật **Restore on AC power loss = Power On**.
2. Mở PowerShell trong thư mục dự án và chạy:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\Install-AutoStart.ps1
   Start-ScheduledTask -TaskName GmailCenter
   ```
3. Task `GmailCenter` chạy `Start-MiniPC.ps1` mỗi lần đăng nhập. Script tự chạy lại Center sau 10 giây nếu bị tắt, ghi log `data\minipc.log`, mỗi ngày sao lưu `data\` vào `backups\data-YYYY-MM-DD\` và giữ 30 bản.
4. Gỡ: `.\scripts\Install-AutoStart.ps1 -Remove`. Dừng tạm thời: `Stop-ScheduledTask -TaskName GmailCenter`.

## 2. Docker: Caddy + cloudflared

Thư mục `deploy/` có sẵn `docker-compose.yml` chạy Caddy và cloudflared riêng cho Gmail Center. Stack này không mở cổng nào trên máy, nên chạy song song được với Caddy/cloudflared bạn đang có.

1. Cloudflare Zero Trust → Networks → Tunnels → **Create a tunnel** (loại Cloudflared), đặt tên `gmail-center`. Sao chép token (chuỗi dài sau `--token`). Nên dùng tunnel **mới**, không dùng chung tunnel cũ.
2. Trong tunnel mới, tab **Public Hostname**, thêm 2 dòng:
   - `center.<domain>` → Service `HTTP` · `caddy:80`
   - `plans.<domain>` → Service `HTTP` · `caddy:80`
3. Tạo file `.env`:
   ```powershell
   cd deploy
   copy .env.example .env
   notepad .env      # điền TUNNEL_TOKEN, CENTER_HOST, PLANS_HOST
   docker compose up -d
   docker compose logs -f cloudflared   # thấy "Registered tunnel connection" là được
   ```
4. Kiểm tra container tới được Node trên Windows (Center phải đang chạy):
   ```powershell
   docker compose exec caddy wget -qO- http://host.docker.internal:47832/health
   ```
   Kết quả JSON hoặc 403 "Host không hợp lệ" là được. Nếu báo **connection refused**, báo lại để thêm tùy chọn bind.

Docker Desktop cần bật "Start Docker Desktop when you sign in"; container có `restart: unless-stopped` nên tự chạy lại. `.env` chứa token, đã nằm trong `.gitignore`.

Caddy chặn `/connector/*` và `/batch-window/*` (chỉ dùng cho extension trên mini PC), và đổi `Host`/`Origin` về `127.0.0.1` để Node chấp nhận.

> Muốn dùng Caddy đang có thay vì stack này: dán phần site trong `Caddyfile.gmail-center` vào Caddyfile cũ (bỏ khối `{ auto_https off ... }` đầu file, thay `{$CENTER_HOST}`/`{$PLANS_HOST}` bằng domain thật).

## 3. Cloudflare Access

1. **Bắt buộc** tạo ứng dụng **Cloudflare Access** (Zero Trust → Access → Applications → Self-hosted) cho cả 2 hostname. Gmail Center không có màn hình đăng nhập riêng.
   - Policy 1, Action **Allow**: chỉ email của bạn.
   - Policy 2, Action **Service Auth**: chọn Service Token dành cho extension điều khiển (Access → Service Auth → Create Service Token, lưu lại Client ID và Client Secret).
   - Trong phần CORS settings của ứng dụng, bật **Bypass OPTIONS requests to origin** để extension gọi được API.
3. Mở `https://center.<domain>` từ điện thoại: Cloudflare hỏi email, xác nhận xong vào được dashboard.

## 4. Extension điều khiển trên máy khác

1. Trên dashboard Center, mục **Khóa điều khiển từ xa**, đặt tên thiết bị → **Tạo khóa** → sao chép khóa (chỉ hiện một lần).
2. Trên laptop: `chrome://extensions` → Developer mode → **Load unpacked** → chọn thư mục `remote-extension`.
3. Mở **Cài đặt** của extension: địa chỉ `https://center.<domain>`, khóa vừa tạo, Client ID/Secret của Service Token → **Lưu và kiểm tra** → cho phép truy cập địa chỉ đó.
4. Bấm biểu tượng extension: chọn chủ nhóm, **Gỡ ngay** thành viên hoặc **Mời** email mới. Mỗi thao tác có hộp xác nhận; kết quả hiện khi profile trên mini PC xử lý xong.
5. Mất laptop hoặc không dùng nữa: **Thu hồi** khóa trên dashboard.

## 5. Lệnh Telegram

Bot đã ghép (xem WEB.md) nhận thêm các lệnh, chỉ từ đúng tài khoản Telegram đã ghép:

| Lệnh | Tác dụng |
| --- | --- |
| `/family` | Chủ nhóm, số chỗ trống, thành viên |
| `/kick email` | Gỡ ngay thành viên. Bot hỏi nhóm (nếu email ở nhiều nhóm) và nút **Xác nhận gỡ** |
| `/invite email` | Mời vào nhóm còn chỗ. Bot hỏi chọn nhóm và nút **Xác nhận mời** |

Nút xác nhận dùng một lần, hết hạn sau 5 phút. Bot báo lại khi profile chủ nhóm xử lý xong. Bot không cần HTTPS hay mở cổng.

## Giới hạn

- Mọi thao tác gỡ hoặc mời vẫn do extension trong profile chủ nhóm **trên mini PC** thực hiện. Profile đó phải online, đủ quyền Google và đã đồng bộ Family.
- Google yêu cầu xác minh khi gỡ: bot báo, bạn xác minh trên tab Google ở mini PC trong 10 phút.
