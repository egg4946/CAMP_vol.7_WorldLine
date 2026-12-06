import { spriteFor, type SpriteLook } from "@/lib/pixel/sprite";

export type PixelMood = "normal" | "troubled";

const SHOE = "#2b2b3a";
const EYE = "#221a1a";

/** 人物（16×24）を SVG の <g> として描く。場面の中で使う */
export function PixelPersonGlyph({
  look,
  mood = "normal",
  x = 0,
  y = 0,
  step = 0,
}: {
  look: SpriteLook;
  mood?: PixelMood;
  x?: number;
  y?: number;
  /** 歩くときの足の位置（0 か 1） */
  step?: 0 | 1;
}) {
  const { skin, hair, cloth, hairStyle } = look;
  return (
    <g transform={`translate(${x} ${y})`} shapeRendering="crispEdges">
      {/* 髪（後ろ） */}
      {hairStyle === 1 && <rect x={3} y={4} width={10} height={9} fill={hair} />}
      {/* 顔 */}
      <rect x={4} y={4} width={8} height={8} fill={skin} />
      {/* 髪（上） */}
      <rect x={3} y={1} width={10} height={3} fill={hair} />
      <rect x={3} y={4} width={1} height={3} fill={hair} />
      <rect x={12} y={4} width={1} height={3} fill={hair} />
      {hairStyle === 2 && (
        <>
          <rect x={4} y={0} width={2} height={1} fill={hair} />
          <rect x={8} y={0} width={2} height={1} fill={hair} />
          <rect x={11} y={0} width={1} height={1} fill={hair} />
        </>
      )}
      {hairStyle === 3 && <rect x={6} y={-1} width={4} height={2} fill={hair} />}
      {/* 目と口 */}
      {mood === "troubled" ? (
        <>
          <rect x={5} y={6} width={2} height={1} fill={EYE} />
          <rect x={9} y={6} width={2} height={1} fill={EYE} />
          <rect x={6} y={8} width={1} height={1} fill={EYE} />
          <rect x={9} y={8} width={1} height={1} fill={EYE} />
          <rect x={7} y={10} width={2} height={1} fill={EYE} />
          <rect x={6} y={11} width={1} height={1} fill={EYE} />
          <rect x={9} y={11} width={1} height={1} fill={EYE} />
        </>
      ) : (
        <>
          <rect x={6} y={7} width={1} height={2} fill={EYE} />
          <rect x={9} y={7} width={1} height={2} fill={EYE} />
          <rect x={7} y={10} width={2} height={1} fill={EYE} opacity={0.6} />
        </>
      )}
      {/* 体と腕 */}
      <rect x={3} y={12} width={10} height={8} fill={cloth} />
      <rect x={2} y={13} width={1} height={5} fill={skin} />
      <rect x={13} y={13} width={1} height={5} fill={skin} />
      {/* 足 */}
      <rect x={step === 1 ? 4 : 5} y={20} width={2} height={4} fill={SHOE} />
      <rect x={step === 1 ? 10 : 9} y={20} width={2} height={4} fill={SHOE} />
    </g>
  );
}

/** 人物を1人だけ表示する（左右の欄・エラー・一覧で使う） */
export function PixelPerson({
  id,
  look,
  mood = "normal",
  scale = 2,
  className,
  label,
}: {
  id: string;
  look?: SpriteLook;
  mood?: PixelMood;
  scale?: number;
  className?: string;
  /** 読み上げ用の名前。無ければ飾りとして扱う */
  label?: string;
}) {
  return (
    <svg
      viewBox="0 -1 16 25"
      width={16 * scale}
      height={25 * scale}
      className={className}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ imageRendering: "pixelated" }}
    >
      <PixelPersonGlyph look={look ?? spriteFor(id)} mood={mood} />
    </svg>
  );
}
