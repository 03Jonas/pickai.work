# 预约站脚手架 · Booking Scaffold

> B 类「在线预约」场景：落地页 + 预约表单页（服务/日期/时段选择）+ 预约成功页，纯静态，零后端。

## 适用场景

由 C2 PRD 引擎生成 `type=tool, F10=reserve` 时命中，常见用途：

- **服务预约**：咨询/评估/上门服务等按时段预约
- **到店预约**：体验课/下午茶/工作室到访
- **专家预约**：一对一专业服务排期

## 页面结构（3 页固定）

| 页面 | 用途 | 关键元素 |
|---|---|---|
| `home.html` | 落地页 | hero + 三大优势 + FAQ 折叠 + CTA band |
| `form.html` | 预约页 | 服务项目下拉 + 日期选择（min=今天）+ 时间段四选一 + 联系信息 + 提交 |
| `thanks.html` | 预约成功 | 大 ✅ + 成功文案 + 接下来三步 + 返回首页 |

## 预约字段

| 字段 | 类型 | 必填 | 校验 |
|---|---|---|---|
| 服务项目 | select | ✅ | 必选（bkSvc1-4Name） |
| 日期 | date | ✅ | 必选且 ≥ 今天 |
| 时间段 | 按钮组单选 | ✅ | 必选（bkSlot1-4） |
| 姓名 | text | ✅ | 非空 |
| 手机 | tel | ✅ | `^1\d{10}$` |
| 补充说明 | textarea | ❌ | 最长 500 字 |
| 同意条款 | checkbox | ✅ | 必勾选 |

## 运行

```bash
cd src/pages
npx http-server -p 8080 -c-1   # 任意静态服务器都行
# 访问 http://localhost:8080/form.html
```

## 部署三方案

1. **Nginx / Apache** —— 把 `src/pages` 整目录上传，设 `home.html` 为主页
2. **对象存储**（阿里云 OSS / 腾讯云 COS / AWS S3）—— 开启静态网站托管
3. **Vercel / Netlify** —— `vercel --prod` 零配置

## 预约数据处理（重要！）

本脚手架**未包含后端**（零后端哲学）。三种扩展路径：

1. **MVP 上线**：提交暂存 localStorage（`jai_booking`），配合企业微信/短信人工跟进
2. **私有化部署**：加后端接口写预约表，配合日历（钉钉/飞书/Google Calendar）同步
3. **通知触达**：预约 → webhook → 短信/微信通知客户确认

## 占位符清单

| 类别 | key | 来源 |
|---|---|---|
| 站点 | `siteName`/`tagline`/`currentYear` | 计算得出 |
| 联系 | `contactPhone`/`contactEmail`/`contactAddress`/`contactHours` | fieldMap 默认值 |
| Hero/CTA | `heroEyebrow`/`heroSubtitle`/`ctaTitle`/`ctaSub`/`ctaButton` | COPY_TEMPLATES.booking 四风格 |
| 三大优势 | `benefit1Title`/`benefit1Desc`/... | COPY_TEMPLATES.booking |
| FAQ | `faq1Q`/`faq1A`/`faq2Q`/`faq2A`/`faq3Q`/`faq3A` | COPY_TEMPLATES.booking |
| 预约 | `formServiceLabel`/`formDateLabel`/`formTimeLabel`/`formNameLabel`/`formPhoneLabel`/`formMessageLabel`/`formSubmitButton`/`formAgreeText`/`formPrivacyText` | COPY_TEMPLATES.booking |
| 服务/时段 | `bkSvc1Name`~`bkSvc4Name`/`bkSlot1`~`bkSlot4` | COPY_TEMPLATES.booking |
| 感谢 | `thanksTitle`/`thanksSub`/`thanksNextTitle`/`thanksStep1`~`thanksStep3` | COPY_TEMPLATES.booking |
| 设计 token | `primaryColor`/... 等 12 项 | STYLE_PRESETS |

## 文件清单

```
scaffolds/booking/
├── package.json
├── README.md（本文）
└── src/pages/
    ├── home.html
    ├── form.html
    ├── thanks.html
    └── assets/
        ├── styles.css
        └── main.js
```

由 JAI-work · T1 自动生成
