import type { z } from "zod";
import type { PublicWorldState } from "@/contracts/schemas";
import { pickBackground, pickCast, SCENE_IMAGES_READY } from "@/lib/pixel/scene";
import { PROTAGONIST_SPRITE_ID, spriteFor } from "@/lib/pixel/sprite";
import { PixelPersonGlyph } from "./pixel-person";
import { PlaceholderBackground } from "./placeholder-backgrounds";

type State = z.infer<typeof PublicWorldState>;

const WIDTH = 320;
const HEIGHT = 128;
/** 地面の線（下から24px）に足が着く位置 */
const GROUND_Y = HEIGHT - 24;
const PERSON_W = 16;
const PERSON_H = 24;
const GAP = 8;

/** ドット絵の場面（背景＋主人公＋並べる人物）。幅いっぱいに拡大し、ぼかさない */
export function SceneView({ state, narrative, className }: { state: State; narrative: string; className?: string }) {
  const background = pickBackground({ eventHistory: state.eventHistory, currentDate: state.currentDate, narrative });
  const cast = pickCast(state.characters, narrative);
  const people = [{ id: PROTAGONIST_SPRITE_ID }, ...cast];
  const total = people.length * PERSON_W + (people.length - 1) * GAP;
  const startX = Math.round(WIDTH / 2 - total / 2);

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className={className}
      role="img"
      aria-label={`場面：${["あなた", ...cast.map((c) => c.name)].join("・")}`}
      style={{ width: "100%", height: "auto", display: "block", imageRendering: "pixelated" }}
      shapeRendering="crispEdges"
    >
      {SCENE_IMAGES_READY[background] ? (
        <image href={`/scenes/${background}.png`} width={WIDTH} height={HEIGHT} preserveAspectRatio="none" style={{ imageRendering: "pixelated" }} />
      ) : (
        <PlaceholderBackground kind={background} />
      )}
      {people.map((p, i) => (
        <PixelPersonGlyph key={p.id} look={spriteFor(p.id)} x={startX + i * (PERSON_W + GAP)} y={GROUND_Y - PERSON_H} />
      ))}
    </svg>
  );
}
