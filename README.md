# Claude Remote

Điều khiển Claude Code trên máy tính **từ điện thoại**, dùng được với **model bên thứ ba / custom provider**
(OpenRouter, DeepSeek, Kimi, GLM, LiteLLM, claude-code-router…). Đây là trường hợp mà tính năng Remote Control
có sẵn của Claude Desktop không hỗ trợ.

## Cách hoạt động

```
Điện thoại (trình duyệt / PWA)
      │  HTTPS  (Cloudflare Tunnel hoặc Tailscale)
      ▼
server.mjs trên máy tính  ──►  Claude Code (Agent SDK)  ──►  ANTHROPIC_BASE_URL của bạn
      │
      └── đọc/ghi phiên trong ~/.claude/projects  (chung với Claude Desktop)
```

- Chạy chính Claude Code với provider của bạn (đọc từ `.env`).
- Hiện các dự án và **phiên cũ từ Claude Desktop**, mở tiếp được trên điện thoại.
- Có thẻ **duyệt quyền** (Cho phép / Luôn cho phép / Từ chối), trả lời câu hỏi của Claude, duyệt kế hoạch (plan mode).
- Đổi chế độ quyền, đổi model, nút **Dừng**, gửi **ảnh** từ điện thoại.
- Giao diện tối/sáng theo máy, cài được lên màn hình chính như một app.
- Mất mạng thì tự kết nối lại, không mất tin nhắn. Phiên vẫn chạy trên máy dù bạn tắt điện thoại.
- Dùng long-polling nên chạy được qua mọi proxy (Cloudflare Quick Tunnel không hỗ trợ SSE/WebSocket).

## Cài đặt

Cần **Node.js 20.12+** và **cloudflared** (hoặc Tailscale).

```powershell
git clone https://github.com/Hadeverl4/claude-remote.git
```

```powershell
cd claude-remote
```

```powershell
powershell -ExecutionPolicy Bypass -File start.ps1
```

Lần đầu, script tạo file `.env` và mở Notepad. Điền provider giống như cấu hình Claude Code:

```
ANTHROPIC_BASE_URL=https://...        # endpoint tương thích Anthropic
ANTHROPIC_AUTH_TOKEN=sk-...           # hoặc ANTHROPIC_API_KEY
ANTHROPIC_MODEL=ten-model
ANTHROPIC_DEFAULT_HAIKU_MODEL=ten-model-nho
```

Lưu lại rồi chạy lại `start.ps1`. Ở lần chạy đầu, `ACCESS_TOKEN` (mật khẩu đăng nhập) được tự tạo và ghi vào `.env`.

## Mở trên điện thoại

Server tự mở đường hầm HTTPS và bật trang **mã QR** (`connect.html`) trên máy tính.
**Quét mã bằng camera điện thoại** là vào và đăng nhập luôn. Sau đó chọn "Thêm vào màn hình chính" để dùng như app.

Chọn kiểu đường hầm bằng `TUNNEL` trong `.env`:

| `TUNNEL` | Link | Ưu điểm | Hạn chế |
|---|---|---|---|
| `cloudflare` (mặc định) | `https://xxx.trycloudflare.com` | Không cần tài khoản, vào được từ mọi nơi | **Link đổi mỗi lần server khởi động**, phải quét lại QR |
| `tailscale` | `https://ten-may.xxx.ts.net` | Link cố định, chỉ thiết bị của bạn vào được | Cần cài Tailscale và đăng nhập trên cả máy tính lẫn điện thoại |
| `none` | `http://IP-máy:8787` | Dùng trong mạng LAN (đặt `HOST=0.0.0.0`) | Không có HTTPS, không có thông báo |

## Tự chạy khi mở máy

```powershell
powershell -ExecutionPolicy Bypass -File install-autostart.ps1
```

Lệnh này tạo một tác vụ trong Task Scheduler để chạy ẩn mỗi khi bạn đăng nhập Windows (quyền người dùng thường).
Khi có link mới, trang mã QR sẽ tự mở. Log nằm ở `server.log`. Gỡ bằng tham số `-Uninstall`.

## Bảo mật

- Đăng nhập bằng `ACCESS_TOKEN` ngẫu nhiên (144 bit). Cookie đặt `HttpOnly`, `SameSite=Strict`, và `Secure` khi chạy qua HTTPS.
- Sai 8 lần trên một IP thì bị khoá 10 phút, tối đa 50 lần sai trên mọi IP trong 10 phút. Giới hạn này áp dụng cho cả form đăng nhập lẫn header `Authorization`.
- Chống CSRF bằng header bắt buộc, chống XSS bằng CSP chặn script inline, chống clickjacking bằng `frame-ancestors 'none'`.
- Địa chỉ IP gửi qua proxy chỉ được tin khi request đến từ proxy trên chính máy này (ưu tiên `cf-connecting-ip` của Cloudflare).
- Với `TUNNEL=cloudflare`, server **mở ra Internet công khai** và chỉ được bảo vệ bằng token. Không chia sẻ link `#t=...`, mã QR hay ảnh chụp trang QR.
- Đổi `ACCESS_TOKEN` (xoá dòng đó trong `.env` rồi khởi động lại) thì mọi thiết bị đã đăng nhập sẽ bị đăng xuất.

## Lưu ý

- **Đừng mở cùng một phiên ở Desktop và điện thoại cùng lúc.** Hai bên cùng ghi vào một file lịch sử thì hội thoại sẽ bị rẽ nhánh.
- Claude Code dùng `~/.claude/settings.json`, `CLAUDE.md`, MCP server và hooks của bạn y như khi chạy bình thường.
- Phiên không dùng quá `IDLE_MINUTES` phút thì tiến trình Claude Code bị đóng. Lịch sử vẫn còn, mở lại là tiếp tục được.
- Chế độ "Bỏ qua quyền" cho Claude chạy mọi lệnh mà không hỏi. Chỉ dùng khi bạn tin tưởng tác vụ.

## Giấy phép

[MIT](LICENSE)
