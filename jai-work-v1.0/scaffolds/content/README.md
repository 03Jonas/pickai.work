# {{siteName}}

> {{tagline}}

JAI-work 自动生成的**信息展示站**（B 类样板：公司动态 / 公告 / 内容专栏）。技术栈：**纯静态站**（HTML + CSS + 原生 JS，零构建依赖，内容写死在 `data.js`，无需后台）。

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
│   │   ├── home.html          # 首页（hero + 分类入口 + 最新 4 条）
│   │   ├── list.html          # 列表页（分类筛选 + 分页）
│   │   └── detail.html        # 详情页（正文 + 上一篇/下一篇）
│   └── assets/
│       ├── styles.css         # 主题样式（CSS 变量驱动）
│       ├── data.js            # ★ 全部内容数据（改这里 = 更新网站内容）
│       └── main.js            # 三页共用的渲染脚本
├── package.json
└── README.md
```

## 三、怎么更新内容（不需要后台）

这个站的内容全部集中在 `src/pages/assets/data.js` 的 `window.SITE_DATA` 里：

| 想改什么 | 在哪改 |
|---|---|
| 分类（如把"站内动态"改成"行业资讯"） | `categories` 数组 |
| 新增/删除一篇文章 | `items` 数组增删对象（id 唯一即可） |
| 文章标题/摘要/正文 | 对应 item 的 `title / summary / body`（body 是段落数组） |
| 封面 | 每个 item 的 `emoji` + `grad`（渐变背景，无需图片文件） |
| 站名/联系方式 | 页面底部联系信息（或重新生成） |

> 如果内容开始频繁变动（每周都要加），建议向 JAI-work 要一个**带后台的版本**（C/D 类样板），而不是继续手改 `data.js`。

## 四、部署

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

## 五、联系信息

- 邮箱：{{contactEmail}}
- 电话：{{contactPhone}}
- 地址：{{contactAddress}}

---

*由 JAI-work 自动生成 · © {{currentYear}} {{siteName}}*
