<div align="center">

# 厦课

### XMUCommute

把厦门大学分散的常用功能都做进一个好看的 app 里。

### 从 [GitHub Releases](https://github.com/Lormited/xmu-commute/releases/latest) 下载

[![Latest release](https://img.shields.io/github/v/release/Lormited/xmu-commute?label=release)](https://github.com/Lormited/xmu-commute/releases)
[![Platform](https://img.shields.io/badge/platform-Android-3DDC84?logo=android&logoColor=white)](#下载)

## 功能与计划

<div align="left">

### 功能

- 查看今日课程、设置课前通知提醒。
- 查看完整**课表**。
- 在app中提交完成签到（**支持全部签到方式**）、**通知提醒**正在签到。
- **快速切换多个账号**。
- 查看历史签到记录。
- 查看作业列表、作业详情与附件。
- 查看课程列表。
- 查看**考试安排**、设置**考试通知提醒**。

### 后续计划

- 成绩查询。
- 选课通知。
- 课程章节、课件与学习进度，重新设计学习页ui。
- 接入选课系统。
- 活动室预约。
- 图书馆座位预约。
- 体育场馆查询、预约与取消。
- ui风格优化。
- 还有更多......（向厦课提issue吧！）

</div>

## 截图

<table>
  <tr>
    <td align="center" width="33%">
      <img src="./.github/assets/screenshots/today.svg" alt="今日页面截图占位" width="180">
      <br><strong>今日</strong>
      <br><sub>当天课程、签到状态与待办事项</sub>
    </td>
    <td align="center" width="33%">
      <img src="./.github/assets/screenshots/schedule.svg" alt="课表页面截图占位" width="180">
      <br><strong>课表</strong>
      <br><sub>当前学期的周课表与冲突课程</sub>
    </td>
    <td align="center" width="33%">
      <img src="./.github/assets/screenshots/courses.svg" alt="课程页面截图占位" width="180">
      <br><strong>课程</strong>
      <br><sub>当前学期课程与课程详情</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="33%">
      <img src="./.github/assets/screenshots/homework.svg" alt="作业页面截图占位" width="180">
      <br><strong>作业</strong>
      <br><sub>作业列表、正文与附件</sub>
    </td>
    <td align="center" width="33%">
      <img src="./.github/assets/screenshots/exams.svg" alt="考试页面截图占位" width="180">
      <br><strong>考试</strong>
      <br><sub>考试安排与提前提醒</sub>
    </td>
    <td align="center" width="33%">
      <img src="./.github/assets/screenshots/attendance.svg" alt="签到页面截图占位" width="180">
      <br><strong>签到</strong>
      <br><sub>数字码、二维码与定位签到</sub>
    </td>
  </tr>
</table>

## 文件结构

<div align="left">

```text
xmuc-dev/
├── app/                       # Expo Router 页面与路由
├── src/                       # 学校请求、数据整理、状态和 UI
├── modules/
│   ├── school-reminder-job/   # 后台签到任务与原生通知
│   └── version-update/        # APK 下载、安装与更新
├── tests/                     # 业务自检和回归测试
├── .github/workflows/
│   ├── android-apk.yml        # 开发 APK 构建
│   └── android-release.yml    # 正式签名与 Release
├── app.config.ts              # 包名、版本和构建变体
├── package.json
└── pnpm-lock.yaml
```

</div>

## 致谢与许可

感谢 [虾大助手](https://github.com/democard/xmu_assistant) 和 [厦大课表](https://github.com/ArrogHie/XMUTimeTabel)
对厦课开发上的帮助

感谢 Lizii 设计的 app 图标

本项目采用 [Apache-2.0](/LICENSE) 许可。

</div>
