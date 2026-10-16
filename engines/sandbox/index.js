/**
 * pickai.work · 统一沙箱接口（适配层）
 *
 * 【为什么需要】项目有两套沙箱实现，契约却不一样：
 *   simple（c3-build/src/sandbox.js）：本地 child_process 起静态 server
 *        —— 失败 throw；成功返回 { pid, port, proc }
 *   docker（c4-docker）：nginx 容器隔离，只读挂载产物
 *        —— 失败返回 { ok:false, error }；成功返回 { ok:true, pidHandle, port, previewUrl }
 * 本层把两者收敛成同一接口，并负责「Docker 不可用 → 自动降级简式沙箱」。
 *
 * 【统一契约】
 *   startSandbox({ workdir, projectId, port, prefer }) → { ok:true, provider, port, previewUrl, pidHandle } | { ok:false, error }
 *   stopSandbox(pidHandle)                             → Promise<boolean>
 *   providerStatus()                                   → Promise<{ preferred, dockerAvailable }>
 *
 * 【选择策略】prefer 参数 或 JAI_SANDBOX 环境变量：
 *   'simple' 强制简式（本机开发默认形态）
 *   'docker' 强制容器（不可用则直接报错，不静默降级 —— 部署时要把问题暴露出来）
 *   'auto'   Docker 可用走容器，否则简式（默认；auto 下容器启动失败会回退简式）
 *
 * 注意：本层不改变任何现有默认行为 —— 当前 Docker 未安装时，auto 一律走 simple。
 */
const simple = require('../c3-build/src/sandbox');
const docker = require('../c4-docker/src');

function defaultMode() {
  const m = String(process.env.JAI_SANDBOX || 'auto').toLowerCase();
  return ['simple', 'docker', 'auto'].includes(m) ? m : 'auto';
}

/** 解析该用哪个 provider（auto 时探测 Docker） */
async function resolveProvider(prefer) {
  const mode = prefer || defaultMode();
  if (mode === 'simple') return 'simple';
  if (mode === 'docker') return 'docker';
  try {
    return (await docker.isDockerAvailable()) ? 'docker' : 'simple';
  } catch {
    return 'simple';
  }
}

/** 简式沙箱：抹平 throw 契约，统一成 { ok, ... } */
async function startSimple({ workdir, port }) {
  try {
    const s = await simple.startServer({ workdir, port });
    return {
      ok: true,
      provider: 'simple',
      port: s.port,
      previewUrl: `http://localhost:${s.port}`,
      pidHandle: s.pid,
      proc: s.proc,
    };
  } catch (e) {
    return { ok: false, provider: 'simple', error: e.message };
  }
}

/**
 * 启动沙箱（自动选择实现）。
 * @param {string} workdir    静态文件根目录（绝对路径）
 * @param {string} [projectId] 项目 ID（容器名后缀用）
 * @param {number} [port]      指定端口（不传则自动探测）
 * @param {string} [prefer]    覆盖选择策略：'simple' | 'docker' | 'auto'
 */
async function startSandbox({ workdir, projectId, port, prefer, runtime = 'static' } = {}) {
  const mode = prefer || defaultMode();
  const provider = await resolveProvider(mode);

  if (provider === 'docker') {
    const r = await docker.startContainer({ workdir, projectId, port, runtime });
    if (r.ok) {
      return {
        ok: true,
        provider: 'docker',
        port: r.port,
        previewUrl: r.previewUrl,
        pidHandle: r.pidHandle,
        containerId: r.containerId,
        name: r.name,
      };
    }
    // 强制 docker：不降级，直接把问题抛给调用方
    if (mode === 'docker') return { ok: false, provider: 'docker', error: r.error };
    // 带后端产物（runtime=node）必须真跑容器 —— 简式沙箱是静态 http server，执行不了 server.js
    if (runtime === 'node') return { ok: false, provider: 'docker', error: `带后端产物需要容器沙箱：${r.error}` };

    // auto：容器起不来 → 回退简式，保证构建主流程不被沙箱问题中断
    const fb = await startSimple({ workdir, port });
    return fb.ok
      ? { ...fb, fallbackFrom: 'docker', fallbackReason: r.error }
      : { ok: false, provider: 'simple', error: fb.error, fallbackFrom: 'docker', fallbackReason: r.error };
  }

  return startSimple({ workdir, port });
}

/** 停止沙箱（按句柄自动识别实现：容器句柄带 type='docker'） */
async function stopSandbox(pidHandle) {
  if (!pidHandle) return false;
  if (typeof pidHandle === 'object' && pidHandle.type === 'docker') {
    return docker.stopContainer(pidHandle);
  }
  return simple.stopServer(pidHandle);
}

/** 当前沙箱可用性（部署自检 / 排障用） */
async function providerStatus() {
  let dockerAvailable = false;
  try { dockerAvailable = await docker.isDockerAvailable(); } catch { /* 视为不可用 */ }
  const mode = defaultMode();
  return {
    mode,
    dockerAvailable,
    preferred: mode === 'simple' ? 'simple' : (mode === 'docker' ? 'docker' : (dockerAvailable ? 'docker' : 'simple')),
  };
}

module.exports = {
  startSandbox, stopSandbox, resolveProvider, providerStatus,
  simple, docker,
};
