# 表单收集站脚手架 · Form Scaffold

> B/C 类「表单收集」场景：落地页 + 表单提交页 + 提交完成页，纯静态，零后端。

## 适用场景

由 C2 PRD 引擎生成 `type=tool, F10=form` 时命中，常见用途：

- **联系咨询**：客户填写需求与联系方式 → 跳感谢页
- **活动报名**：活动落地 + 报名表单
- **意见反馈**：用户留下建议
- **订阅申请**：订阅通知/资料

## 页面结构（3 页固定）

| 页面 | 用途 | 关键元素 |
|---|---|---|
| `home.html` | 落地页 | hero + 三大优势 + FAQ 折叠 + CTA band |
| `form.html` | 表单页 | 标题 + 5 字段（姓名/手机/邮箱/留言/同意）+ 提交 + 隐私说明 |
| `thanks.html` | 提交完成 | 大 ✅ + 感谢文案 + 接下来三步 + 返回首页 |

## 表单字段

| 字段 | 类型 | 必填 | 校验 |
|---|---|---|---|
| 姓名 | text | ✅ | 非空 |
| 手机 | tel | ✅ | `^1\d{10}$`（11 位手机号） |
| 邮箱 | email | ❌ | 简单邮箱格式（不填跳过） |
| 留言 | textarea | ❌ | 最长 500 字 |
| 同意条款 | checkbox | ✅ | 必勾选 |

## 运行

```bash
cd src/pages
npx http-server -p 8080 -c-1   # 任意静态服务器都行
# 访问 http://localhost:8080/form.html
```

## 部署三方案

1. **Nginx / Apache** —— 把 `src/pages` 整目录上传，设 `form.html` 为主页
2. **对象存储**（阿里云 OSS / 腾讯云 COS / AWS S3）—— 开启静态网站托管
3. **Vercel / Netlify** —— `vercel --prod` 零配置

## 表单提交处理（重要！）

本脚手架**未包含后端**（C 类零后端哲学）。三种扩展路径：

1. **MVP 上线**：用第三方表单服务（[腾讯问卷](https://wj.qq.com) / [麦客](https://www.mikecrm.com) / [Tally](https://tally.so) / [Formspree](https://formspree.io)）嵌入，0 后端
2. **私有化部署**：在脚手架加一个 `submit.html` 接 form_submit 表，PHP/Node 后端处理（保留 C3 沙箱生成子流程，不影响本套脚手架）
3. **数据进 CRM**：表单 → webhook → 你的 CRM（飞书多维表格 / Salesforce / 自建），手机通知

提交时已 `localStorage.setItem('jai_lead_form', ...)` 暂存，可在控制台 `JSON.parse(localStorage.getItem('jai_lead_form'))` 看到结构。

## 占位符清单（25 个）

| 类别 | key | 来源 |
|---|---|---|
| 站点 | `siteName`/`tagline`/`currentYear` | 计算得出 |
| 联系 | `contactPhone`/`contactEmail`/`contactAddress`/`contactHours` | fieldMap 默认值 |
| Hero/CTA | `heroEyebrow`/`heroSubtitle`/`ctaTitle`/`ctaSub`/`ctaButton` | COPY_TEMPLATES.form 四风格 |
| 三大优势 | `benefit1Title`/`benefit1Desc`/`benefit2Title`/`benefit2Desc`/`benefit3Title`/`benefit3Desc` | COPY_TEMPLATES.form |
| FAQ | `faq1Q`/`faq1A`/`faq2Q`/`faq2A`/`faq3Q`/`faq3A` | COPY_TEMPLATES.form |
| 表单 | `formNameLabel`/`formPhoneLabel`/`formEmailLabel`/`formMessageLabel`/`formSubmitButton`/`formAgreeText`/`formPrivacyText` | COPY_TEMPLATES.form |
| 感谢 | `thanksTitle`/`thanksSub`/`thanksNextTitle`/`thanksStep1`/`thanksStep2`/`thanksStep3` | COPY_TEMPLATES.form |
| 设计 token | `primaryColor`/`primaryColorSoft`/...等 12 项 | STYLE_PRESETS |

## 文件清单

```
scaffolds/form/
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

由 JAI-work · S1.3 自动生成
