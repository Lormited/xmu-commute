# 签到码 Worker

`friend-worker` 使用目标 Cloudflare 账号中的 `xmuc-attendance-code` D1。

首次在新环境部署：

```powershell
pnpm wrangler login
pnpm worker:db:migrate
pnpm worker:deploy
```

接口：

```text
POST /:rollcallId
GET  /:rollcallId
```

POST 请求体：

```json
{
  "courseName": "课程名称",
  "code": "0000",
  "attendanceStartAt": "2026-12-08T08:00:00Z"
}
```

三个字段均必填。首次提交返回 `204`，后续提交不会覆盖已有记录。
