/**
 * 测试辅助：适配强制图形验证码的 /auth/login
 * 用法：const login = makeCaptchaLogin({ post, get }); await login('admin', '<weak-default-pwd>');
 * 兼容 {status,data} 与 {status,body} 两种响应封装。
 */
const path = require('node:path');
const captcha = require(path.join(__dirname, '../../../../jai-work-v1.0/server/captcha.cjs'));

function makeCaptchaLogin({ post, get }) {
  return async function login(username, password) {
    const c = await get('/auth/captcha');
    const body = c.data || c.body || {};
    // 优先 devText（服务端 JAI_CAPTCHA_DEV=1，HTTP 场景）；_peek 兜底（同进程测试场景）
    const text = body.devText || captcha._peek(body.id);
    if (!text) throw new Error(`取验证码失败: ${JSON.stringify(body)}`);
    return post('/auth/login', { username, password, captchaId: body.id, captcha: text });
  };
}

module.exports = { makeCaptchaLogin, captcha };
