/**
 * 已上提公共层（2026-10-14）：实现见 shared/components/FormDialog.jsx
 *
 * 终端 FormShell 与中台 FormDialog 已合并为公共件。公共件默认 maxWidth='xs'，
 * 而终端历史上默认 'sm'，故用薄壳覆写默认值 —— 未显式传 maxWidth 的调用点行为不变
 * （显式传的 maxWidth 仍由 {...props} 覆盖）。
 */
import React from 'react';
import FormDialog from '@shared/components/FormDialog';

export default function FormShell(props) {
  return <FormDialog maxWidth="sm" {...props} />;
}
