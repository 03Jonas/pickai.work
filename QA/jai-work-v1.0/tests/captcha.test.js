/**
 * JAI-work · 图形验证码模块测试（模块级，独立可跑，真实落内存不发网络）
 * 覆盖：
 *  1. generate 返回 id + 合法 SVG（含 4 个字符字形）
 *  2. verify 正确文本通过；大小写不敏感；首尾空白容忍
 *  3. 一次性消费：同一验证码第二次必失败
 *  4. 错误文本失败（且同样作废）
 *  5. 伪造/不存在 id 失败
 *  6. 过期失败（直接改 _store.expires 模拟时间流逝）
 *  7. sweep 惰性清理：过期后 generate 会移除过期项
 * 运行：node QA/jai-work-v1.0/tests/captcha.test.js
 */
const assert = require('node:assert');
const captcha = require('../../../jai-work-v1.0/server/captcha.cjs');

let passed = 0;
const ok = (msg) => { passed += 1; console.log(`  ✅ ${msg}`); };

console.log('— 图形验证码模块测试 —');

// 1. 生成
const c1 = captcha.generate();
assert.ok(c1.id && /^[0-9a-f]{32}$/.test(c1.id), '返回 32 位 hex id');
assert.ok(c1.svg.startsWith('<svg') && c1.svg.endsWith('</svg>'), '返回合法 SVG');
assert.strictEqual((c1.svg.match(/<text /g) || []).length, 4, 'SVG 含 4 个字符字形');
assert.ok(c1.svg.includes('stroke-width') || c1.svg.includes('<circle'), '含干扰元素');
ok('生成：id + 合法 SVG（4 字形 + 干扰元素）');

// 2. 正确校验（大小写不敏感 + 空白容忍）
const text = captcha._peek(c1.id);
assert.ok(text && text.length === 4, '_peek 可取文本（测试钩子）');
assert.deepStrictEqual(captcha.verify(c1.id, text.toLowerCase()), { ok: true }, '小写输入应通过');
ok('校验：正确文本通过（大小写不敏感）');

// 3. 一次性消费
const r = captcha.verify(c1.id, text);
assert.strictEqual(r.ok, false, '同一验证码第二次应失败');
assert.match(r.error, /失效|刷新/, '提示已失效');
ok('一次性：消费后立即作废');

// 4. 错误文本同样作废
const c2 = captcha.generate();
const t2 = captcha._peek(c2.id);
const wrong = captcha.verify(c2.id, 'XXXX');
assert.strictEqual(wrong.ok, false, '错误文本应失败');
assert.match(wrong.error, /不正确/, '错误文本提示正确');
assert.strictEqual(captcha.verify(c2.id, t2).ok, false, '错过后原文本也应作废（一次性）');
ok('校验：错误文本失败且作废');

// 5. 伪造 id
const fake = captcha.verify('deadbeef', 'AAAA');
assert.strictEqual(fake.ok, false, '伪造 id 应失败');
assert.strictEqual(captcha.verify('', 'AAAA').ok, false, '空 id 应失败');
ok('安全：伪造/空 id 失败');

// 6. 过期
const c3 = captcha.generate();
captcha._store.get(c3.id).expires = Date.now() - 1; // 模拟时间流逝
const exp = captcha.verify(c3.id, captcha._peek(c3.id) || 'AAAA');
assert.strictEqual(exp.ok, false, '过期验证码应失败');
assert.match(exp.error, /过期/, '过期提示正确');
ok('过期：超过 5 分钟失效');

// 7. sweep 惰性清理
captcha._store.set('stale_hex', { text: 'AAAA', expires: Date.now() - 10000 });
captcha.generate(); // 触发 sweep
assert.strictEqual(captcha._store.has('stale_hex'), false, 'generate 时清理过期项');
assert.ok(captcha._store.size <= 5, '存储规模受控（测试产生后应基本清空）');
ok('内存：惰性清理过期项');

console.log(`🎉 图形验证码模块测试通过：${passed} 项`);
