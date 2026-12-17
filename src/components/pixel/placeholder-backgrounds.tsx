import type { SceneBackground } from "@/lib/pixel/scene";

/**
 * 背景のPNGがまだ無いあいだに使う仮の背景（320×128、地面は下から24px）。
 * 本番の背景は別のAIが描く（設計書 6.2）。
 */
export function PlaceholderBackground({ kind }: { kind: SceneBackground }) {
  switch (kind) {
    case "room":
    case "room_night":
      return (
        <g>
          <rect width={320} height={128} fill="#3a3354" />
          <rect x={0} y={0} width={320} height={12} fill="#2e2945" />
          <rect x={30} y={22} width={60} height={44} fill="#5b7fb0" />
          <rect x={30} y={22} width={60} height={2} fill="#26213a" />
          <rect x={59} y={22} width={2} height={44} fill="#26213a" />
          <rect x={232} y={40} width={56} height={64} fill="#6b4d3a" />
          <rect x={236} y={46} width={48} height={8} fill="#8a6a50" />
          <rect x={236} y={60} width={48} height={8} fill="#8a6a50" />
          <rect x={0} y={104} width={320} height={24} fill="#5a4638" />
          <rect x={0} y={104} width={320} height={1} fill="#7a5f4b" />
        </g>
      );
    case "campus":
    case "classroom":
      return (
        <g>
          <rect width={320} height={128} fill="#9fc6d8" />
          <rect x={20} y={30} width={280} height={74} fill="#c9c2b0" />
          <rect x={20} y={30} width={280} height={4} fill="#8f8775" />
          {[40, 80, 120, 180, 220, 260].map((x) => (
            <rect key={x} x={x} y={46} width={20} height={16} fill="#e8f1f0" />
          ))}
          <rect x={146} y={72} width={28} height={32} fill="#6b5a48" />
          <rect x={0} y={104} width={320} height={24} fill="#8c9a7a" />
          <rect x={0} y={104} width={320} height={1} fill="#6d7b5c" />
        </g>
      );
    case "indoor":
    case "hospital-waiting":
    case "bank-atm":
      return (
        <g>
          <rect width={320} height={128} fill="#4a3c3a" />
          <rect x={0} y={20} width={320} height={6} fill="#6b5450" />
          <rect x={24} y={44} width={70} height={36} fill="#f4cf63" opacity={0.35} />
          <rect x={226} y={44} width={70} height={36} fill="#f4cf63" opacity={0.35} />
          <rect x={110} y={84} width={100} height={6} fill="#8a6a50" />
          <rect x={0} y={104} width={320} height={24} fill="#6b4d3a" />
          <rect x={0} y={104} width={320} height={1} fill="#8a6a50" />
        </g>
      );
    case "night":
      return (
        <g>
          <rect width={320} height={128} fill="#1a2350" />
          <rect x={262} y={12} width={14} height={14} fill="#f4e9b0" />
          <rect x={267} y={12} width={9} height={9} fill="#1a2350" />
          {[
            [30, 14],
            [96, 8],
            [150, 20],
            [210, 10],
            [300, 30],
          ].map(([x, y]) => (
            <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#ffffff" />
          ))}
          <rect x={10} y={44} width={48} height={60} fill="#273066" />
          <rect x={66} y={30} width={36} height={74} fill="#2d3874" />
          <rect x={214} y={38} width={58} height={66} fill="#263063" />
          <rect x={18} y={54} width={6} height={6} fill="#f4cf63" />
          <rect x={74} y={44} width={6} height={6} fill="#f4cf63" />
          <rect x={240} y={52} width={8} height={6} fill="#f4cf63" />
          <rect x={0} y={104} width={320} height={24} fill="#20294f" />
          <rect x={0} y={104} width={320} height={1} fill="#3a4680" />
        </g>
      );
    case "unreal":
      return (
        <g>
          <rect width={320} height={128} fill="#241a4a" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <rect key={i} x={20 + i * 50} y={10 + (i % 3) * 18} width={30} height={2} fill="#7fd8c9" opacity={0.5} />
          ))}
          <rect x={120} y={40} width={80} height={60} fill="#e9a0d8" opacity={0.15} />
          <rect x={140} y={52} width={40} height={40} fill="#7fd8c9" opacity={0.15} />
          <rect x={0} y={104} width={320} height={24} fill="#2e2460" />
          <rect x={0} y={104} width={320} height={1} fill="#7fd8c9" />
        </g>
      );
    case "station":
    case "station-concourse":
    case "park":
    case "park_night":
    case "town":
      return (
        <g>
          <rect width={320} height={128} fill="#bfe0ea" />
          <rect x={256} y={10} width={16} height={16} fill="#f6d36b" />
          <rect x={20} y={16} width={36} height={6} fill="#ffffff" />
          <rect x={26} y={12} width={20} height={4} fill="#ffffff" />
          <rect x={10} y={46} width={48} height={58} fill="#9aa7a0" />
          <rect x={66} y={34} width={36} height={70} fill="#b4b9a8" />
          <rect x={214} y={40} width={58} height={64} fill="#a59c8c" />
          {[
            [18, 54],
            [36, 54],
            [74, 44],
            [88, 44],
            [224, 50],
            [248, 50],
          ].map(([x, y]) => (
            <rect key={`${x}-${y}`} x={x} y={y} width={8} height={8} fill="#e8f1f0" />
          ))}
          <rect x={0} y={104} width={320} height={24} fill="#8fae6a" />
          <rect x={0} y={104} width={320} height={1} fill="#6d8f4e" />
        </g>
      );
  }
}
