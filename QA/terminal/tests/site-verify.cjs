#!/usr/bin/env node
/**
 * 平台官网配置回归（V2.2 · G6）
 *
 * 数据目录用 `JAI_DATA_DIR` 指向**临时目录**（不启 HTTP、不碰真实 term.db），
 * 因而可反复执行、零副作用。覆盖 G1~G5 的关键契约：
 *   · schema 归一化：幂等 / 未知区块丢弃 / 补默认 / 越界收敛 / 超长截断 / id 合法化
 *   · 链接协议白名单：javascript: / data: 一律降级；http(s) / mailto / tel / 相对路径通过
 *   · 富文本清理：script 容器 / 事件属性 / 危险协议被剥离（前端 normalize 与服务端兜底两层）
 *   · 设计 CRUD：保存不改首页标记 / 首页唯一（事务）/ 首页不可删 / 第一套自动成为首页
 *   · 公开接口：字段白名单（只出 name/config/updatedAt）；无启用 → config: null
 *   · 图片名防穿越：路径分隔符 / 非白名单扩展名一律拒绝
 *   · 默认配置：右上角**只放一个「登录」按钮**（预设 login → /u；用户端/中台在官网弹窗里选）
 *   · 多页官网：一套设计 = 一个单页；「内部页面」链接（page → ?p=<设计id>）；首页唯一
 *   · 主域统一入口解析（S4-02）：slug / 实例名称 → 地址；重名不猜；失败文案统一；只回 url
 *
 * 用法：node QA/terminal/tests/site-verify.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// ---- 隔离数据目录（必须在 require 业务模块之前设置）----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-site-'));
process.env.JAI_DATA_DIR = TMP;

const db = require('../../../term-server/db.cjs');
const site = require('../../../term-server/site.cjs');
const media = require('../../../term-server/media.cjs');

let pass = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    pass += 1;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed += 1;
    console.error(`  ✗ ${name}\n      ${e.message}`);
  }
}
function ok(r, msg) {
  assert.equal(r && r.ok, true, `${msg}（实际：${JSON.stringify(r)}）`);
  return r;
}

(async () => {
  // schema 是 ESM（前后端共用同一份），CJS 测试用动态 import 取
  const S = await import('../../../shared/site/site-schema.js');

  console.log(`\n平台官网配置回归（数据目录：${TMP}）\n`);

  // =========================================================================
  console.log('[1] schema 归一化');
  const dft = S.normalizeConfig(S.defaultConfig());
  check('默认配置含 4 个示例区块', () => assert.equal(dft.blocks.length, 4));
  check('幂等：normalize∘normalize = normalize', () => {
    assert.equal(JSON.stringify(S.normalizeConfig(dft)), JSON.stringify(dft));
  });
  check('未知区块类型被丢弃', () => {
    const c = S.normalizeConfig({ blocks: [{ id: 'blk_x1y2z3', type: 'nope', props: {} }] });
    assert.equal(c.blocks.length, 0);
  });
  check('缺 id 自动生成且格式合法', () => {
    const c = S.normalizeConfig({ blocks: [{ type: 'hero', props: {} }] });
    assert.match(c.blocks[0].id, /^blk_[a-z0-9]{4,20}$/);
  });
  check('重复 id 被重新分配', () => {
    const c = S.normalizeConfig({ blocks: [
      { id: 'blk_a1b2c3', type: 'hero', props: {} },
      { id: 'blk_a1b2c3', type: 'features', props: {} },
    ] });
    assert.notEqual(c.blocks[0].id, c.blocks[1].id);
  });
  check('缺失字段补默认', () => {
    const c = S.normalizeConfig({ blocks: [{ type: 'hero', props: {} }] });
    const p = c.blocks[0].props;
    assert.equal(p.align, 'center');
    assert.equal(p.height, 480);
    assert.ok(Array.isArray(p.buttons));
  });
  check('number 越界收敛到区间', () => {
    const c = S.normalizeConfig({ blocks: [{ type: 'hero', props: { overlay: 999, height: 10 } }] });
    assert.equal(c.blocks[0].props.overlay, 90);
    assert.equal(c.blocks[0].props.height, 280);
  });
  check('select 非法值回退默认', () => {
    const c = S.normalizeConfig({ blocks: [{ type: 'hero', props: { align: 'zzz' } }] });
    assert.equal(c.blocks[0].props.align, 'center');
  });
  check('超长文本被截断', () => {
    const c = S.normalizeConfig({ blocks: [{ type: 'hero', props: { title: 'x'.repeat(1000) } }] });
    assert.equal(c.blocks[0].props.title.length, 80);
  });
  check('未知字段被丢弃', () => {
    const c = S.normalizeConfig({ blocks: [{ type: 'hero', props: { hack: 'x' } }] });
    assert.equal('hack' in c.blocks[0].props, false);
  });
  check('blocks 非数组 → 空', () => {
    assert.deepEqual(S.normalizeConfig({ blocks: 'nope' }).blocks, []);
  });

  // =========================================================================
  console.log('[2] 链接协议白名单');
  const L = (v) => S.normalizeLink(v);
  check('javascript: 降级为 none', () => assert.equal(L({ type: 'url', value: 'javascript:alert(1)' }).type, 'none'));
  check('vbscript: 降级为 none', () => assert.equal(L({ type: 'url', value: 'vbscript:msgbox' }).type, 'none'));
  check('data: 降级为 none', () => assert.equal(L({ type: 'url', value: 'data:text/html,<b>x' }).type, 'none'));
  check('https 保留', () => assert.equal(L({ type: 'url', value: 'https://example.com' }).value, 'https://example.com'));
  check('http 保留', () => assert.equal(L({ type: 'url', value: 'http://a.cn/x' }).value, 'http://a.cn/x'));
  check('mailto 保留', () => assert.equal(L({ type: 'url', value: 'mailto:a@b.com' }).value, 'mailto:a@b.com'));
  check('tel 保留', () => assert.equal(L({ type: 'url', value: 'tel:10086' }).value, 'tel:10086'));
  check('站内相对路径保留', () => assert.equal(L({ type: 'url', value: '/u' }).value, '/u'));
  check('协议相对 // 被拒', () => assert.equal(L({ type: 'url', value: '//evil.com/x' }).type, 'none'));
  check('anchor 空值 → none', () => assert.equal(L({ type: 'anchor', value: '' }).type, 'none'));
  check('preset 非法 key → none', () => assert.equal(L({ type: 'preset', value: '__bad__' }).type, 'none'));
  check('target 只认 _self / _blank', () => {
    assert.equal(L({ type: 'url', value: 'https://a.cn', target: 'x' }).target, '_self');
    assert.equal(L({ type: 'url', value: 'https://a.cn', target: '_blank' }).target, '_blank');
  });
  check('hrefOf：预设只剩 login / website / email / tel 四个', () => {
    assert.deepEqual(S.PRESET_KEYS, ['login', 'website', 'email', 'tel']);
  });
  check('hrefOf：preset 默认走相对路径', () => {
    assert.equal(S.hrefOf({ type: 'preset', value: 'login' }), '/u');
    assert.equal(S.hrefOf({ type: 'preset', value: 'website' }), '/');
  });
  check('hrefOf：preset 可被调用方覆盖', () => {
    assert.equal(S.hrefOf({ type: 'preset', value: 'login' }, { login: 'https://x.cn/u' }), 'https://x.cn/u');
  });
  check('已移除的预设 key（appLogin / consoleLogin）→ 直接返回空', () => {
    assert.equal(S.hrefOf({ type: 'preset', value: 'appLogin' }), '');
    assert.equal(S.hrefOf({ type: 'preset', value: 'consoleLogin' }), '');
  });
  // ---- 内部页面（V2.2 多页官网：一套设计 = 一个单页）----
  check('链接类型含「站内页面」', () => assert.ok(S.LINK_TYPES.includes('page')));
  check('hrefOf：page → ?p=<设计id>', () => {
    assert.equal(S.hrefOf({ type: 'page', value: 'site_abc123' }), '/?p=site_abc123');
  });
  check('normalizeLink：非法 page 值降级为 none', () => {
    assert.equal(S.normalizeLink({ type: 'page', value: 'x' }).type, 'none');
    assert.equal(S.normalizeLink({ type: 'page', value: 'a b' }).type, 'none');
    assert.equal(S.normalizeLink({ type: 'page', value: 'site_abc-1' }).value, 'site_abc-1');
  });

  // =========================================================================
  console.log('[3] 富文本清理（前端 normalize 层）');
  check('script 容器被剥离', () => {
    const s = S.sanitizeHtml('<p>hi</p><script>alert(1)</script>');
    assert.equal(/script/i.test(s), false);
    assert.ok(s.includes('hi'));
  });
  check('事件属性被剥离', () => {
    const s = S.sanitizeHtml('<img src="a.png" onerror="alert(1)">');
    assert.equal(/onerror/i.test(s), false);
  });
  check('javascript: 协议被剥离', () => {
    const s = S.sanitizeHtml('<a href="javascript:alert(1)">x</a>');
    assert.equal(/javascript:/i.test(s), false);
  });
  check('iframe 被剥离', () => assert.equal(/iframe/i.test(S.sanitizeHtml('<iframe src="x"></iframe>')), false));

  // =========================================================================
  console.log('[4] 服务端兜底');
  check('stripDanger 剥离 script', () => assert.equal(/script/i.test(site.stripDanger('<script>a</script>b')), false));
  check('config 非对象 → 400', () => {
    const r = site.saveSite({ name: 'x', config: 'nope' });
    assert.equal(r.ok, false);
    assert.equal(r.status, 400);
  });
  check('名称为空 → 400', () => assert.equal(site.saveSite({ name: '   ', config: {} }).status, 400));
  check('体积超限 → 413', () => {
    // ⚠️ 单个字符串字段会先被截断到 40KB，故必须用「多区块累计」触发整体超限
    const big = {
      blocks: Array.from({ length: 40 }, (_, i) => ({
        id: `blk_big${String(i).padStart(3, '0')}`,
        type: 'richText',
        props: { body: 'x'.repeat(40000) },
      })),
    };
    const r = site.saveSite({ name: 'big', config: big });
    assert.equal(r.ok, false);
    assert.equal(r.status, 413);
  });

  // =========================================================================
  console.log('[5] 设计 CRUD 与唯一 active');
  const a = ok(site.saveSite({ name: '设计 A', config: { blocks: [{ id: 'blk_aaaaaa', type: 'hero', props: { title: 'A' } }] } }), '保存 A');
  check('第一套设计自动成为首页（库为空时）', () => assert.equal(a.site.isActive, true));
  check('保存不改首页标记（编辑已有页面不换线上首页）', () => {
    const again = ok(site.saveSite({ id: a.site.id, name: '设计 A2', config: a.site.config }), '再存 A');
    assert.equal(again.site.isActive, true);
  });
  const b = ok(site.saveSite({ name: '设计 B', config: { blocks: [] } }), '保存 B');

  check('把 A 设为首页', () => assert.equal(ok(site.activateSite(a.site.id)).site.isActive, true));
  check('把 B 设为首页后 A 自动取消', () => {
    ok(site.activateSite(b.site.id));
    const list = site.listSites().sites;
    assert.equal(list.filter((s) => s.isActive).length, 1, '只允许一条 active');
    assert.equal(list.find((s) => s.id === b.site.id).isActive, true);
    assert.equal(list.find((s) => s.id === a.site.id).isActive, false);
  });
  check('启用中的不可删 → 409', () => assert.equal(site.removeSite(b.site.id).status, 409));
  check('非启用可删', () => assert.equal(site.removeSite(a.site.id).ok, true));
  check('删除不存在 → 404', () => assert.equal(site.removeSite('site_nope').status, 404));
  check('列表不含 config 本体（省流量）', () => {
    const one = site.listSites().sites[0];
    assert.equal('config' in one, false);
  });
  const dup = ok(site.duplicateSite(b.site.id), '复制');
  check('副本名称带「副本」且不启用', () => {
    assert.ok(dup.site.name.includes('副本'));
    assert.equal(dup.site.isActive, false);
  });
  check('详情含 config', () => assert.ok(site.getSite(dup.site.id).site.config !== undefined));
  check('详情不存在 → 404', () => assert.equal(site.getSite('site_nope').status, 404));

  // =========================================================================
  console.log('[6] 公开接口字段白名单');
  const pub = site.publicSite();
  check('只输出 ok / name / config / updatedAt', () => {
    assert.deepEqual(Object.keys(pub).sort(), ['config', 'name', 'ok', 'updatedAt']);
  });
  check('输出的是当前启用那套', () => assert.equal(pub.name, '设计 B'));
  check('不含内部 id / 时间戳等元信息', () => {
    assert.equal('id' in pub, false);
    assert.equal('isActive' in pub, false);
  });
  // 清空启用态
  db.deleteSiteConfig(dup.site.id);
  db.deleteSiteConfig(b.site.id);
  check('无启用设计 → config: null', () => {
    const p = site.publicSite();
    assert.equal(p.config, null);
    assert.equal(p.name, '');
  });

  // =========================================================================
  console.log('[7] 图片名防穿越与白名单');
  check('路径分隔符被拒', () => assert.equal(media.readUpload('../../package.json'), null));
  check('子路径被拒', () => assert.equal(media.readUpload('a/../b.png'), null));
  check('反斜杠被拒', () => assert.equal(media.readUpload('..\\..\\package.json'), null));
  check('svg 被拒（安全：SVG 可内嵌脚本）', () => assert.equal(media.readUpload('evil.svg'), null));
  check('不存在的合法名 → null', () => assert.equal(media.readUpload('site-abc123.png'), null));

  // =========================================================================
  console.log('[8] 默认配置的登录入口（需求明确项：官网只有一个「登录」按钮）');
  const loginLinks = dft.nav.loginLinks;
  check('默认只放一条登录入口', () => assert.equal(loginLinks.length, 1));
  check('标签为「登录」，走预设 login → /u（用户端/中台在弹窗里选）', () => {
    assert.equal(loginLinks[0].label, '登录');
    assert.equal(loginLinks[0].link.type, 'preset');
    assert.equal(loginLinks[0].link.value, 'login');
    assert.equal(S.hrefOf(loginLinks[0].link), '/u');
  });
  check('预设入口里已没有「用户端登录 / 中台登录」两个 key', () => {
    assert.ok(!S.PRESET_KEYS.includes('appLogin'));
    assert.ok(!S.PRESET_KEYS.includes('consoleLogin'));
  });

  // =========================================================================
  console.log('[8b] 多页官网：一套设计 = 一个单页 + 首页唯一');
  const home1 = ok(site.saveSite({ name: '首页页', config: S.defaultConfig() }), '建页 A');
  const page2 = ok(site.saveSite({ name: '定价页', config: S.defaultConfig() }), '建页 B');
  check('默认第一条是首页（列表里唯一 isActive）', () => {
    const act = site.listSites().sites.filter((x) => x.isActive);
    assert.equal(act.length, 1);
    assert.equal(act[0].id, home1.site.id);
  });
  const home2 = ok(site.activateSite(page2.site.id), '把 B 设为首页');
  check('设为首页 → 全局唯一（A 的标记被取消）', () => {
    assert.equal(site.getSite(home1.site.id).site.isActive, false);
    assert.equal(site.getSite(page2.site.id).site.isActive, true);
    assert.equal(site.listSites().sites.filter((x) => x.isActive).length, 1);
  });
  check('公开首页 = 当前首页那一页', () => {
    assert.equal(site.publicSite().name, '定价页');
  });
  check('公开按 id 取页（?p= 用）', () => {
    assert.equal(site.publicSiteById(home1.site.id).name, '首页页');
    assert.equal(site.publicSiteById('site_nope').config, null);
  });
  check('首页不可删（409）', () => assert.equal(site.removeSite(page2.site.id).status, 409));
  check('非首页可删', () => assert.equal(site.removeSite(home1.site.id).ok, true));
  check('页面列表按更新时间倒序', () => {
    const list = site.listSites().sites;
    assert.equal(list.length, 1);
    assert.equal(list[0].id, page2.site.id);
  });
  check('页脚默认自动读品牌版权/备案号', () => {
    const footer = S.normalizeConfig(S.defaultConfig()).blocks.find((x) => x.type === 'footer');
    assert.equal(footer.props.autoBrand, true);
  });

  // =========================================================================
  console.log('[9] 主域统一入口的实例解析（S4-02 · `/u` 与 `/admin`）');
  // 直连形态（本机开发）地址可预期 → 便于断言；`directPorts()` 每次调用都读环境变量，故此处设置即生效
  process.env.JAI_INSTANCE_DIRECT_PORTS = '1';
  const api = require('../../../term-server/term-api.cjs');
  const NOW = new Date().toISOString();
  const mkInst = (id, name, slug, port) => db.saveInstance({
    id, name, slug, status: 'running', app_port: port, created_at: NOW,
  });
  mkInst('inst-r1', '华东销售部', 'east0001', 4199);
  mkInst('inst-r2', '重名实例', 'east0002', 4200);
  mkInst('inst-r3', '重名实例', 'east0003', 4201);

  check('slug → 用户端地址（/u）', () => {
    assert.equal(api.resolveInstanceUrl('east0001', 'app').url, 'http://127.0.0.1:4199/u');
  });
  check('slug → 中台地址（/admin/；直连形态为 app_port+100）', () => {
    assert.equal(api.resolveInstanceUrl('east0001', 'console').url, 'http://127.0.0.1:4299/admin/');
  });
  check('slug 大小写不敏感', () => {
    assert.equal(api.resolveInstanceUrl('EAST0001', 'app').url, 'http://127.0.0.1:4199/u');
  });
  check('target 缺省 = 用户端', () => {
    assert.equal(api.resolveInstanceUrl('east0001').url, 'http://127.0.0.1:4199/u');
  });
  check('实例名称（中文）可解析', () => {
    assert.equal(api.resolveInstanceUrl('华东销售部', 'app').url, 'http://127.0.0.1:4199/u');
  });
  check('首尾空格容错', () => {
    assert.equal(api.resolveInstanceUrl('  east0001  ', 'app').url, 'http://127.0.0.1:4199/u');
  });
  check('重名 → 不猜（409，提示改用实例标识）', () => {
    const r = api.resolveInstanceUrl('重名实例', 'app');
    assert.equal(r.ok, false);
    assert.equal(r.status, 409);
  });
  check('不存在 → 与「算不出地址」同一文案', () => {
    const r = api.resolveInstanceUrl('nope-nope', 'app');
    assert.equal(r.ok, false);
    assert.equal(r.status, 404);
    assert.equal(r.error, '未找到该实例');
  });
  check('空 / 超长输入 → 同一文案（不泄露差别）', () => {
    assert.equal(api.resolveInstanceUrl('', 'app').error, '未找到该实例');
    assert.equal(api.resolveInstanceUrl('x'.repeat(200), 'app').error, '未找到该实例');
  });
  check('软删除的实例不可解析', () => {
    db.db.prepare("UPDATE instances SET status='deleted' WHERE id='inst-r1'").run();
    assert.equal(api.resolveInstanceUrl('east0001', 'app').error, '未找到该实例');
  });
  check('成功响应只含 { ok, url }（不泄露 id / 名称 / 状态）', () => {
    db.db.prepare("UPDATE instances SET status='running' WHERE id='inst-r1'").run();
    assert.deepEqual(Object.keys(api.resolveInstanceUrl('east0001', 'app')).sort(), ['ok', 'url']);
  });

  // =========================================================================
  console.log(`\n结果：${pass} 通过 / ${failed} 失败\n`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
  process.exit(failed ? 1 : 0);
})();
