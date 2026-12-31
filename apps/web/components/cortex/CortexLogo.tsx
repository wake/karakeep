// cortex: 頁首與登入頁的標誌與字樣。原始圖在 cortex/brand/mark-blocks.svg，改圖時兩邊一起改。
import { DM_Mono } from "next/font/google";

// DM Mono 最粗只到 500。
const mono = DM_Mono({ weight: "500", subsets: ["latin"] });

// 淺色頁面用原色；深色頁面整組提亮一階，最深的兩階才不會沉進底色。
const COLORS = `
.cx-logo{--cx-1:#FBD0D4;--cx-2:#F4A3AD;--cx-3:#DE6E80;--cx-4:#A8435A}
/* 每格下方一點點同色系的陰影；深色頁面看不出來，不加 */
.cx-logo svg{overflow:visible;filter:drop-shadow(0 .04em .035em rgba(168,67,90,.32))}
.dark .cx-logo svg{filter:none}
.dark .cx-logo{--cx-1:#FFE1E4;--cx-2:#F9B8C0;--cx-3:#E88495;--cx-4:#C45D74}`;

// [x, y, 色階]，1024 座標系，每格 96
const CELLS = [
  [344, 232, 2],
  [456, 232, 2],
  [568, 232, 3],
  [232, 344, 2],
  [344, 344, 1],
  [456, 344, 2],
  [568, 344, 3],
  [680, 344, 3],
  [232, 456, 2],
  [344, 456, 2],
  [456, 456, 3],
  [568, 456, 4],
  [680, 456, 3],
  [344, 568, 3],
  [456, 568, 3],
  [568, 568, 4],
  [568, 680, 4],
  [680, 568, 2],
];

export default function CortexLogo({ height }: { height: number }) {
  return (
    <span
      className={`cx-logo flex items-center text-foreground ${mono.className}`}
      // 頁首傳進來的 height 是 38：圖高約 27px、字 24px。
      style={{ gap: height * 0.24, fontSize: height * 0.63, lineHeight: 1, letterSpacing: "-0.04em" }}
    >
      <style>{COLORS}</style>
      <svg viewBox="232 232 544 544" height={height * 0.71} aria-hidden="true">
        {CELLS.map(([x, y, c]) => (
          <rect key={`${x}-${y}`} x={x} y={y} width="96" height="96" rx="26" fill={`var(--cx-${c})`} />
        ))}
      </svg>
      cortex
    </span>
  );
}
