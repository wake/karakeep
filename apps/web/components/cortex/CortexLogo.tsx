// cortex: 頁首與登入頁的標誌與字樣。原始圖在 cortex/brand/mark-lobes.svg，改圖時兩邊一起改。
import { useId } from "react";

// 淺色頁面用原色；深色頁面整組提亮一階，最深的兩階才不會沉進底色。
const COLORS = `
.cx-logo{--cx-1:#BDB3FF;--cx-2:#8B7BFF;--cx-3:#4B3BD6;--cx-4:#2A1F8F}
.dark .cx-logo{--cx-1:#DAD4FF;--cx-2:#A99DFF;--cx-3:#7566F0;--cx-4:#5142D8}`;

export default function CortexLogo({ height }: { height: number }) {
  const clip = useId();
  return (
    <span
      className="cx-logo flex items-center font-semibold text-foreground"
      // 頁首傳進來的 height 是 38：圖高約 27px、字 24px。
      style={{ gap: height * 0.24, fontSize: height * 0.63, lineHeight: 1, letterSpacing: "-0.02em" }}
    >
      <style>{COLORS}</style>
      <svg viewBox="165 245 650 570" height={height * 0.71} fill="none" aria-hidden="true">
        <clipPath id={clip}>
          <circle cx="275" cy="520" r="104" />
          <circle cx="316" cy="423" r="104" />
          <circle cx="424" cy="363" r="104" />
          <circle cx="556" cy="363" r="104" />
          <circle cx="664" cy="423" r="104" />
          <circle cx="705" cy="520" r="104" />
          <ellipse cx="490" cy="530" rx="215" ry="150" />
        </clipPath>
        <path d="M548 640L586 770" stroke="var(--cx-4)" strokeWidth="76" strokeLinecap="round" />
        <circle cx="676" cy="640" r="86" fill="var(--cx-3)" />
        <g clipPath={`url(#${clip})`}>
          <rect x="150" y="200" width="724" height="560" fill="var(--cx-2)" />
          <circle cx="540" cy="300" r="175" fill="var(--cx-3)" />
          <circle cx="770" cy="510" r="150" fill="var(--cx-4)" />
          <ellipse cx="440" cy="650" rx="175" ry="92" fill="var(--cx-1)" />
        </g>
      </svg>
      cortex
    </span>
  );
}
