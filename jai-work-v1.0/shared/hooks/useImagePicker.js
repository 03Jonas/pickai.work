/**
 * useImagePicker · 公共层
 *
 * 原先 ProfileDialog（头像）与 BackgroundDialog（背景图）各写一遍完全相同的逻辑：
 * 校验 png/jpg/webp/gif + 体积上限 + FileReader 读成 dataUrl + 失败文案。
 *
 * 用法：
 *   const picker = useImagePicker({ maxMB: 2, onPick: (dataUrl) => setPreview(dataUrl), onError: setError });
 *   <Button onClick={picker.open}>上传</Button>
 *   <input {...picker.inputProps} />
 */
import { useRef } from 'react';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const TYPE_RE = /^image\/(png|jpeg|webp|gif)$/;

export function useImagePicker({ maxMB = 2, onPick, onError } = {}) {
  const fileRef = useRef(null);
  const cbRef = useRef({ onPick, onError });
  cbRef.current = { onPick, onError };

  const fail = (msg) => { if (cbRef.current.onError) cbRef.current.onError(msg); };

  const open = () => { if (fileRef.current) fileRef.current.click(); };

  const handleChange = (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = ''; // 允许重复选择同一文件
    if (!f) return;
    if (!TYPE_RE.test(f.type)) {
      fail('仅支持 png / jpg / webp / gif 图片');
      return;
    }
    if (f.size > maxMB * 1024 * 1024) {
      fail(`图片不能超过 ${maxMB}MB，请压缩后再上传`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => { if (cbRef.current.onPick) cbRef.current.onPick(String(reader.result || '')); };
    reader.onerror = () => fail('图片读取失败，请重试');
    reader.readAsDataURL(f);
  };

  return {
    fileRef,
    open,
    inputProps: { ref: fileRef, type: 'file', accept: ACCEPT, hidden: true, onChange: handleChange },
  };
}
