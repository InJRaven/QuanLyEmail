# 🎨 NanLux Dark Cyber UI Theme - Starter Kit & Design System

Bộ giao diện **Dark Cyberpunk / Cinematic Glassmorphism** được đóng gói hoàn chỉnh, độc lập và tương thích với mọi dự án web (**HTML thuần, React, Vue, Svelte, Next.js, Laravel, Tailwind CSS**).

---

## 📦 Danh Sách Tệp Đã Đóng Gói

```
theme-package/
├── theme.css           # Toàn bộ CSS Design System (Font, Colors, Glassmorphism, Inputs, Buttons, Modals, Tables)
├── demo.html           # Trang hiển thị mẫu trực quan đầy đủ tính năng (Nhấp đúp chuột để mở ngay trên trình duyệt)
├── tailwind.config.js  # Cấu hình mở rộng màu & font nếu dự án mới dùng Tailwind CSS
└── README.md           # Tài liệu hướng dẫn tích hợp chi tiết
```

---

## 🚀 Cách Tích Hợp Vào Dự Án Mới

### Cách 1: Sử dụng với HTML thuần / PHP / NodeJS (Express/EJS)
1. Copy file `theme.css` vào thư mục `css/` hoặc `assets/` của dự án mới.
2. Chèn vào thẻ `<head>` của trang:
   ```html
   <link rel="stylesheet" href="./css/theme.css">
   <!-- Bộ icon Lucide khuyên dùng -->
   <script src="https://unpkg.com/lucide@latest"></script>
   ```
3. Mở file `demo.html` để copy các thẻ HTML mẫu bạn cần (Card, Button, Form, Modal, Badges, Table).

---

### Cách 2: Sử dụng với React / Next.js / Vue
1. Copy file `theme.css` vào thư mục `src/styles/` (hoặc `app/globals.css`).
2. Import vào file chính:
   ```javascript
   // Trong App.jsx, index.js hoặc app/layout.tsx:
   import './styles/theme.css';
   ```
3. Cài đặt thư viện icon Lucide React / Vue:
   ```bash
   npm install lucide-react   # Đối với React
   npm install lucide-vue-next # Đối với Vue
   ```

---

### Cách 3: Sử dụng với Tailwind CSS
Nếu dự án mới của bạn sử dụng Tailwind CSS:
1. Mở file `tailwind.config.js` của dự án bạn.
2. Copy các thuộc tính `colors`, `fontFamily`, `boxShadow` từ file `theme-package/tailwind.config.js` vào file config của bạn.
3. Vẫn import `theme.css` để nhận hiệu ứng background glow và style cho datepicker/scrollbars.

---

## 💎 Các Thành Phần Giao Diện Sẵn Có Trong Bộ

| Thành phần | Tên class chính | Ghi chú |
| :--- | :--- | :--- |
| **Glass Card** | `.glass-card`, `.glass-card-interactive` | Thẻ kính mờ sâu, viền hairline tinh tế |
| **Card Nóc Đỏ** | `.glass-card-accent` | Viền nóc đỏ Netflix phát sáng |
| **Nút Đỏ Neon** | `.btn .btn-primary` | Nút kích hoạt / gửi form chính với hiệu ứng Red Glow |
| **Nút Xanh Cyan** | `.btn .btn-cyan` | Nút công nghệ, xuất file, copy mã |
| **Nút Kính Mờ** | `.btn .btn-secondary` | Nút phụ, hủy bỏ, đóng popup |
| **Nút Chip Nhanh** | `.btn-chip`, `.btn-chip-green`, `.btn-chip-red` | Nút tăng giảm số ngày (+7n, -30n, v.v.) |
| **Ô Nhập Liệu** | `.admin-input`, `.admin-select`, `.admin-textarea` | Nền kính đen mờ, focus viền cyan |
| **Chọn Ngày Lịch** | `input[type="date"].admin-input` | Tự động đồng bộ theme tối (Dark Mode Scheme) |
| **Huy Hiệu Trạng Thái** | `.badge-green`, `.badge-cyan`, `.badge-purple`, `.badge-red` | Pill badges bo tròn với màu tương phản cao |
| **Bảng Kính Mờ** | `.glass-table-wrap`, `.glass-table` | Bảng hiển thị danh sách với font Monospace |
| **Hộp Thoại Popup** | `.modal-overlay`, `.modal-dialog` | Hiệu ứng mờ nền sâu 20px, viền đỏ nóc |

---

## ⚡ Xem Thử Giao Diện Trực Tiếp
Bạn chỉ cần mở thư mục `theme-package/` và **nhấp đúp chuột vào file `demo.html`** trên máy tính là có thể trải nghiệm ngay lập tức toàn bộ hiệu ứng động, mở modal, date picker và toast thông báo mà không cần chạy bất kỳ lệnh server nào!
