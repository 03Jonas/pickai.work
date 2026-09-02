# {{siteName}}

> {{tagline}}

JAI-work 自动生成的官网/落地页。技术栈：**纯静态站**（HTML + CSS + 原生 JS，零构建依赖）。

---

## 一、本地预览

需要 Node.js 18+（项目运行期间已通过 JAI-work 自带依赖，无需手动安装）。

```bash
npm install
npm start
# 浏览器打开 http://localhost:{{port}}
```

## 二、文件结构

```
{{siteNameSlug}}/
├── src/
│   ├── pages/                 # 入口 HTML
│   │   ├── home.html          # 首页
│   │   ├── about.html         # 关于
│   │   ├── service.html       # 服务
│   │   ├── contact.html       # 联系（含留言表单）
│   │   └── activity.html      # 动态
│   └── assets/
│       ├── styles.css         # 主题样式（CSS 变量驱动）
│       └── main.js            # 交互脚本
├── package.json
└── README.md
```

## 三、部署

### 方式一：Nginx（推荐）

把整个项目目录上传到服务器 `/var/www/{{siteNameSlug}}`，然后配置 Nginx：

```nginx
server {
  listen 80;
  server_name your-domain.com;
  root /var/www/{{siteNameSlug}}/src/pages;
  index home.html;

  location / {
    try_files $uri $uri/ =404;
  }
}
```

### 方式二：对象存储（OSS / S3 / COS）

把 `src/pages/` 目录下所有文件上传到对象存储，开启静态网站托管，默认首页设为 `home.html`。

### 方式三：Vercel / Netlify / Cloudflare Pages

把仓库推上去，build 留空，output 目录设为 `src/pages` 即可（部分平台叫 `public`）。

## 四、定制修改

| 改什么 | 在哪改 |
|---|---|
| 站名 / 标语 / 联系方式 | 全局搜索 `{{siteName}}` `{{tagline}}` `{{contactPhone}}` 等占位符（已无占位符，搜索实际文案） |
| 主题色 | 编辑 `src/assets/styles.css` 顶部 `:root` 里的 `--color-primary` |
| 字体 | 编辑 `--font-heading` / `--font-body` |
| 页面内容 | 直接编辑对应 HTML 文件 |
| 留言表单接收 | 编辑 `contact.html` 里 `form` 的 action，或挂接第三方表单服务（如 Tally / Formspree） |

## 五、联系信息

- 邮箱：{{contactEmail}}
- 电话：{{contactPhone}}
- 地址：{{contactAddress}}

---

由 **JAI-work** 自动生成 · 部署有问题可联系开发者协助。
