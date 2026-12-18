import type { Metadata } from "next";
import { DotGothic16, Noto_Sans_JP } from "next/font/google";
import { ConsentProvider } from "@/components/consent/consent-provider";
import { consentVersion } from "@/lib/consent";
import { consentText } from "@/lib/copy";
import { aiProvider } from "@/server/ai/config";
import "./globals.css";

// 見出し・数値・ターン表示・ボタンはドット文字、本文は読みやすい日本語の文字（設計書 6.1）
const dotGothic = DotGothic16({
  variable: "--font-dotgothic",
  weight: "400",
  subsets: ["latin"],
});

const notoSansJp = Noto_Sans_JP({
  variable: "--font-noto-sans-jp",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "WorldLine",
  description: "自分はひとり。人生は無限。",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  // 同意の文言と版は、実際の送り先（AI_PROVIDER）から決める
  const provider = aiProvider();
  return (
    <html lang="ja" className={`${dotGothic.variable} ${notoSansJp.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <ConsentProvider version={consentVersion(provider)} text={consentText(provider)}>
          {children}
        </ConsentProvider>
      </body>
    </html>
  );
}
