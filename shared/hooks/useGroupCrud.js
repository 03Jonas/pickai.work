/**
 * 分组新建 / 改名 · 公共 hook
 *
 * 收编前中台 3 页（知识库 / Skill / 工作流）各写一份**逐字相同**的样板：
 *   三个 state（groupDialog / groupError / groupSaving）+ 三个函数（openGroupAdd / openGroupRename / saveGroup）。
 * 差别只有三处：保存接口名、名称必填的提示文案、保存成功后刷什么。
 *
 * 本 hook 统一前两项 + 流程，刷新动作由调用方给 `onSaved`。
 *
 * @param {object}   o
 * @param {(p:{id?:string,name:string}) => Promise<any>} o.saveGroup 保存接口
 * @param {string}   o.nameRequiredMsg  名称为空时的提示文案
 * @param {() => (void|Promise<void>)} [o.onSaved] 保存成功后的刷新（列表 / 分组计数）
 *
 * 用法：
 *   const { groupDialog, setGroupDialog, groupError, setGroupError, groupSaving,
 *           openGroupAdd, openGroupRename, saveGroup } = useGroupCrud({ ... });
 */
import { useState } from 'react';

export default function useGroupCrud({ saveGroup: saveApi, nameRequiredMsg, onSaved }) {
  const [groupDialog, setGroupDialog] = useState(null);   // { id, name }（id 为空 = 新建）
  const [groupError, setGroupError] = useState('');
  const [groupSaving, setGroupSaving] = useState(false);

  const openGroupAdd = () => { setGroupDialog({ id: null, name: '' }); setGroupError(''); };
  const openGroupRename = (g) => { setGroupDialog({ id: g.id, name: g.name }); setGroupError(''); };

  const saveGroup = async () => {
    const nm = String((groupDialog && groupDialog.name) || '').trim();
    if (!nm) { setGroupError(nameRequiredMsg || ''); return; }
    setGroupSaving(true);
    try {
      await saveApi({ id: (groupDialog && groupDialog.id) || undefined, name: nm });
      setGroupDialog(null);
      if (onSaved) await onSaved();
    } catch (e) {
      setGroupError(e.message || String(e));
    } finally {
      setGroupSaving(false);
    }
  };

  return {
    groupDialog, setGroupDialog,
    groupError, setGroupError,
    groupSaving,
    openGroupAdd, openGroupRename, saveGroup,
  };
}
