/**
 * pickai.work · 数据路径的唯一来源（V2.0 多实例改造，2026-10-13）
 *
 * 背景：V2.0 要让「每套实例」独立部署（不同端口 / 不同数据目录 / 独立库）。
 * 而改造前数据路径在多处硬编码为 `path.join(__dirname, 'data')` —— 多实例会**全部写同一个库**。
 *
 * 这里收敛成唯一入口，并支持用环境变量 `JAI_DATA_DIR` 指定数据根目录：
 *   · **不设该变量时，行为与改造前完全一致**（默认仍是 `server/data`）→ 对既有部署（含生产）零影响；
 *   · 实例模式由终端平台注入 `JAI_DATA_DIR=<实例目录>/data`，从而各实例互不干扰。
 *
 * ⚠️ 本文件**不得** require 任何业务模块（否则形成循环依赖）。
 */

const path = require('node:path');
const os = require('node:os');

/** 数据根目录（库 / 上传 / .secret 都在其下） */
const DATA_DIR = process.env.JAI_DATA_DIR
  ? path.resolve(process.env.JAI_DATA_DIR)
  : path.join(__dirname, 'data');

/** 上传目录（品牌图 / 头像 / 工单附件） */
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

/** 内置资源（logo / 壁纸，随仓库部署；readUpload 的兜底来源） */
const BG_DIR = path.join(__dirname, '..', 'bg');

/**
 * 沙箱与交付产物的根目录。
 * 默认沿用系统临时目录（与改造前一致）；多实例部署时必须由终端平台注入隔离路径，
 * 否则两套实例的同名任务会互相覆盖产物。
 */
const DELIVER_ROOT = process.env.JAI_DELIVER_ROOT
  || path.join(os.tmpdir(), 'jai-work-deliver');
const GEN_ROOT = process.env.JAI_GEN_ROOT
  || path.join(os.tmpdir(), 'jai-gen');

module.exports = { DATA_DIR, UPLOADS_DIR, BG_DIR, DELIVER_ROOT, GEN_ROOT };
