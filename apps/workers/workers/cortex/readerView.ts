import type { ReaderViewAssessment } from "../utils/html/readerViewAssessment";

// 自己送進來的頁面（預先擷取的封存：擴充功能的區塊擷取、外部匯入的貼文）內容就是要讀的東西。
// 上游的判定看段落長短，社群貼文每行都短會被判成「不像文章」，預覽就預設成螢幕截圖；這裡直接當成可閱讀。
export function trustPrecrawled<T extends ReaderViewAssessment | null | undefined>(
  assessment: T,
  precrawledArchiveAssetId: string | undefined,
): T {
  return assessment && precrawledArchiveAssetId
    ? { ...assessment, status: "readable" }
    : assessment;
}
