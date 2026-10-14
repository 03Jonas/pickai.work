/**
 * 已上提公共层（2026-10-14）：实现见 shared/components/RichTextEditor.jsx
 *
 * 本文件为薄壳：注入本端图片上传接口，使中台既有
 * `<RichTextEditor value={...} onChange={...} />` 的调用点零改动。
 */
import React from 'react';
import SharedRichTextEditor from '@shared/components/RichTextEditor';
import { api } from '../api';

export default function RichTextEditor(props) {
  return <SharedRichTextEditor uploadImage={api.uploadBrandImage} {...props} />;
}
