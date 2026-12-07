# Claude Remote

Điều khiển Claude Code trên máy tính **từ điện thoại**, dùng được với **model bên thứ ba / custom provider**
(OpenRouter, DeepSeek, Kimi, GLM, LiteLLM, claude-code-router…) — trường hợp mà tính năng Remote Control
có sẵn của Claude Desktop không hỗ trợ.

## Cách hoạt động

```
Điện thoại (trình duyệt / PWA)
      │  HTTPS (Tailscale)
      ▼
server.mjs trên máy tính  ──►  Claude Code (Agent SDK)  ──►  ANTHROPIC_BASE_URL của bạn
      │
      └── đọc/ghi phiên trong ~/.claude/projects  (chung với Claude Desktop)
```

- Chạy chính Claude Code với provider của bạn (đọc từ `.env`).
- Thấy được các dự án và **phiên cũ từ Claude Desktop** và tiếp tục chúng trên điện thoại.
- Có thẻ **duyệt quyền** (Cho phép / Luôn cho phép / Từ chối), trả lời câu hỏi của Claude, duyệt kế hoạch (plan mode).
- Đổi chế độ quyền, đổi model, nút **Dừng**, gửi **ảnh** từ điện thoại.
- Mất mạng thì tự kết nối lại, không mất tin nhắn. Phiên vẫn chạy trên máy dù bạn tắt điện thoại.
- Thông báo khi Claude xong việc hoặc cần duyệt (khi mở qua HTTPS).

## Cài đặt (1 lần)

1. Mở PowerShell trong thư mục này và chạy:

   ```powershell
   powershell -ExecutionPolicy Bypass -File start.ps1
   ```

   Lần đầu nó tạo file `.env` và mở Notepad.

2. Trong `.env`, điền provider giống như cấu hình Claude Code:

   ```
   ANTHROPIC_BASE_URL=https://...        # endpoint tương thích Anthropic
   ANTHROPIC_AUTH_TOKEN=sk-...           # hoặc ANTHROPIC_API_KEY
   ANTHROPIC_MODEL=ten-model
   ANTHROPIC_DEFAULT_HAIKU_MODEL=ten-model-nho
   ```

   Lưu lại rồi chạy lại `start.ps1`. Lần chạy đầu, `ACCESS_TOKEN` (mật khẩu đăng nhập) được tự tạo và ghi vào `.env`.

## Truy cập từ điện thoại

### Cách A — Tailscale (khuyên dùng: miễn phí, HTTPS, không lộ ra Internet)

1. Trên máy tính: mở Tailscale (đã cài sẵn) và đăng nhập.
2. Trên điện thoại: cài app Tailscale, đăng nhập **cùng tài khoản**.
3. Chạy `start.ps1`, script tự bật `tailscale serve`. Console in ra link dạng
   `https://ten-may.xxx.ts.net/#t=TOKEN`. Mở link đó trên điện thoại là đăng nhập luôn.
   (Lần đầu dùng `tailscale serve`, Tailscale có thể yêu cầu bật HTTPS cho tailnet: làm theo link nó in ra.)
4. Trên điện thoại: menu trình duyệt, chọn **Thêm vào màn hình chính** để dùng như app.

### Cách B — cùng Wi-Fi

Đặt `HOST=0.0.0.0` trong `.env`, rồi trên điện thoại mở `http://IP-máy-tính:8787` (Windows có thể hỏi mở firewall).
Không có HTTPS thì không có thông báo đẩy.

### Cách C — Cloudflare Tunnel (truy cập từ bất kỳ đâu, không cần app trên điện thoại)

```powershell
cloudflared tunnel --url http://127.0.0.1:8787
```

Cách này mở ra Internet công khai, chỉ được bảo vệ bằng `ACCESS_TOKEN`, nên hãy giữ token dài và bí mật.

## Tự chạy khi mở máy (tuỳ chọn)

```powershell
$a = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PWD\start.ps1`"" -WorkingDirectory "$PWD"
Register-ScheduledTask -TaskName "Claude Remote" -Action $a -Trigger (New-ScheduledTaskTrigger -AtLogOn) -RunLevel Limited
```

## Lưu ý

- **Đừng mở cùng một phiên ở Desktop và điện thoại cùng lúc.** Hai bên cùng ghi vào một file lịch sử thì hội thoại sẽ bị rẽ nhánh.
  Muốn chuyển qua điện thoại thì dừng phiên trên Desktop trước.
- Claude Code dùng `~/.claude/settings.json`, `CLAUDE.md`, MCP server và hooks của bạn y như khi chạy bình thường.
- `.env` chứa API key và token: không chia sẻ, không commit (đã có trong `.gitignore`).
- Đổi `ACCESS_TOKEN` thì mọi thiết bị đã đăng nhập sẽ bị đăng xuất.
- Phiên không dùng quá `IDLE_MINUTES` phút thì tiến trình Claude Code bị đóng. Lịch sử vẫn còn, mở lại là tiếp tục được.
- Chế độ "Bỏ qua quyền" cho Claude chạy mọi lệnh mà không hỏi. Chỉ dùng khi bạn tin tưởng tác vụ.
