/**
 * useFilePicker · 公共层
 *
 * 通用文件选择 + FileReader 读取 hook：统一「fileRef + open() + inputProps」三件套，
 * 收编两端 8+ 处手写的 ref/FileReader/readAs* 重复（选图片、读 markdown、传附件…）。
 *
 * @param {object}   opts
 * @param {string}   [opts.accept]     input accept（如 'image/*'、'.md,.txt'）
 * @param {'dataUrl'|'text'} [opts.mode] 读取方式：dataUrl=base64（图片/上传），text=utf-8 文本（markdown）
 * @param {number}   [opts.maxMB]      体积上限（MB），0 = 不限制
 * @param {function} [opts.validate]   (file) => string|undefined：自定义校验，返回错误文案则中断
 * @param {function} [opts.onPick]     (result, file) => void：读取成功（dataUrl 字符串或文本）
 * @param {function} [opts.onError]    (msg) => void：校验/读取失败
 *
 * 用法：
 *   const picker = useFilePicker({ accept: '.md,.txt', mode: 'text', onPick: (text) => setContent(text) });
 *   <Button onClick={picker.open}>上传</Button>
 *   <input {...picker.inputProps} />
 */
import { useRef } from 'react';

export function useFilePicker({
  accept = '', mode = 'dataUrl', maxMB = 0, validate, onPick, onError,
} = {}) {
  const fileRef = useRef(null);
  const cbRef = useRef({ onPick, onError, validate });
  cbRef.current = { onPick, onError, validate };

  const fail = (msg) => { if (cbRef.current.onError) cbRef.current.onError(msg); };

  const open = () => { if (fileRef.current) fileRef.current.click(); };

  const handleChange = (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = ''; // 允许重复选择同一文件
    if (!f) return;
    const custom = cbRef.current.validate && cbRef.current.validate(f);
    if (custom) { fail(custom); return; }
    if (maxMB > 0 && f.size > maxMB * 1024 * 1024) {
      fail(`文件不能超过 ${maxMB}MB，请压缩后再上传`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (cbRef.current.onPick) cbRef.current.onPick(String(reader.result || ''), f);
    };
    reader.onerror = () => fail('文件读取失败，请重试');
    if (mode === 'text') reader.readAsText(f, 'utf-8');
    else reader.readAsDataURL(f);
  };

  return {
    fileRef,
    open,
    inputProps: { ref: fileRef, type: 'file', accept: accept || undefined, hidden: true, onChange: handleChange },
  };
}
