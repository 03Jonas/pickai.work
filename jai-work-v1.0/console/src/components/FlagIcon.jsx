/**
 * 小国旗图标（内联 SVG，零依赖）
 * 为什么不用 emoji 国旗 🇨🇳：Windows 的 Segoe UI Emoji 不渲染旗帜序列，会退化成 "CN" 字母。
 * 三面旗为简化绘制（20x14，仅用于菜单识别）。
 */
import React from 'react';
import { Box } from '@mui/material';

const FLAGS = {
  // 中国：红底 + 左上大金星
  zh: (
    <>
      <rect width="20" height="14" fill="#DE2910" />
      <polygon
        points="3.5,2.5 3.97,3.85 5.4,3.88 4.26,4.75 4.68,6.12 3.5,5.3 2.32,6.12 2.74,4.75 1.6,3.88 3.03,3.85"
        fill="#FFDE00"
      />
    </>
  ),
  // 美国：红白条纹 + 蓝色星区（条纹与星区简化）
  en: (
    <>
      <rect width="20" height="14" fill="#fff" />
      {[0, 2, 4, 6, 8, 10, 12].map((y) => (
        <rect key={y} y={y} width="20" height="2" fill="#B22234" />
      ))}
      <rect width="9" height="8" fill="#3C3B6E" />
    </>
  ),
  // 泰国：红-白-蓝-白-红 五横带（蓝带双倍高）
  th: (
    <>
      <rect width="20" height="14" fill="#A51931" />
      <rect y="2.33" width="20" height="9.34" fill="#F4F5F8" />
      <rect y="4.67" width="20" height="4.66" fill="#2D2A4A" />
    </>
  ),
};

export default function FlagIcon({ code, size = 18, sx }) {
  return (
    <Box
      component="svg"
      viewBox="0 0 20 14"
      aria-hidden
      sx={{
        width: size, height: size * 0.7, borderRadius: '2px', flexShrink: 0,
        boxShadow: '0 0 0 1px rgba(128,128,128,0.35)', display: 'inline-block',
        ...sx,
      }}
    >
      {FLAGS[code] || FLAGS.zh}
    </Box>
  );
}
