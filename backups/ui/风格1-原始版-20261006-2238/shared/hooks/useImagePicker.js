/**
 * useImagePicker · 公共层
 *
 * 图片选择（校验 png/jpg/webp/gif + 体积上限 + 读成 dataUrl）。
 * 2026-10-04 起改为 useFilePicker 的图片专用薄封装（对外 API 不变，既有调用点零改动）。
 *
 * 用法：
 *   const picker = useImagePicker({ maxMB: 2, onPick: (dataUrl) => setPreview(dataUrl), onError: setError });
 *   <Button onClick={picker.open}>上传</Button>
 *   <input {...picker.inputProps} />
 */
import { useFilePicker } from './useFilePicker';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const TYPE_RE = /^image\/(png|jpeg|webp|gif)$/;

export function useImagePicker({ maxMB = 2, onPick, onError } = {}) {
  return useFilePicker({
    accept: ACCEPT,
    mode: 'dataUrl',
    maxMB,
    validate: (f) => (TYPE_RE.test(f.type) ? undefined : '仅支持 png / jpg / webp / gif 图片'),
    onPick,
    onError,
  });
}
