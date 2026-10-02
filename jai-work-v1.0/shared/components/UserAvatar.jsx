/**
 * 用户头像（带首字母回退）· 公共层
 *
 * 为什么抽出来：用户端 7 处手写 `<Avatar src={user?.avatarUrl}>首字母</Avatar>`，
 * 尺寸 / 字号 / 底色 / 首字母取值各写一遍，极易不一致：
 *   顶栏 30px·primary、会话气泡 32px、评论者 30px·品牌青 #33CCCC、个人中心 96px。
 *
 * 默认字号按尺寸推算（size × 0.4），需要精确复刻既有视觉时用 fontSize 覆盖。
 *
 * @param {object} user      用户对象（取 avatarUrl / nickname / username）
 * @param {string} name      显式首字母来源（评论场景传评论者名；不传则取 user 的昵称/用户名）
 * @param {string} src       显式头像地址（优先于 user.avatarUrl）
 * @param {number} size      边长（px，默认 30）
 * @param {string} color     底色（默认 primary.main；评论者头像用品牌青 '#33CCCC'）
 */
import React from 'react';
import { Avatar } from '@mui/material';

export default function UserAvatar({
  user,
  name,
  src,
  size = 30,
  fontSize,
  color,
  sx,
  ...rest
}) {
  const url = src || user?.avatarUrl || undefined;
  const label = name ?? user?.nickname ?? user?.username ?? '?';
  return (
    <Avatar
      src={url}
      sx={{
        width: size,
        height: size,
        flexShrink: 0,
        bgcolor: color || 'primary.main',
        color: '#fff',
        fontSize: fontSize ?? Math.round(size * 0.4),
        fontWeight: 700,
        ...sx,
      }}
      {...rest}
    >
      {label.slice(0, 1)}
    </Avatar>
  );
}
