import type { z } from "zod";
import type { PublicWorldState } from "@/contracts/schemas";
import { footYFor, pickBackground, pickCast, pickEffect, pickProp, placeProp, SCENE_EFFECT_LABELS, SCENE_IMAGES_READY } from "@/lib/pixel/scene";
import { PROTAGONIST_SPRITE_ID, spriteFor } from "@/lib/pixel/sprite";
import { PixelPersonGlyph } from "./pixel-person";
import { PlaceholderBackground } from "./placeholder-backgrounds";

type State = z.infer<typeof PublicWorldState>;

const WIDTH = 320;
const HEIGHT = 128;
const PERSON_W = 16;
const PERSON_H = 24;
const GAP = 8;

/** ドット絵の場面（背景＋床の小物＋天候・異変の演出＋主人公＋並べる人物）。幅いっぱいに拡大し、ぼかさない。下の帯に、並んでいる人の名前を左から出す */
export function SceneView({ state, narrative, className }: { state: State; narrative: string; className?: string }) {
  const background = pickBackground({ eventHistory: state.eventHistory, currentDate: state.currentDate, narrative });
  const effect = pickEffect({ eventHistory: state.eventHistory, narrative, background });
  const cast = pickCast(state.characters, narrative);
  const people = [{ id: PROTAGONIST_SPRITE_ID }, ...cast];
  const total = people.length * PERSON_W + (people.length - 1) * GAP;
  const startX = Math.round(WIDTH / 2 - total / 2);
  const footY = footYFor(background);
  const prop = pickProp({ eventHistory: state.eventHistory, narrative, background });
  const propAt = prop ? placeProp({ prop, footY, peopleRight: startX + total }) : null;
  const names = ["あなた", ...cast.map((c) => c.name)];

  return (
    <div className={className}>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`場面${effect ? `（${SCENE_EFFECT_LABELS[effect]}）` : ""}：${names.join("・")}`}
        style={{ width: "100%", height: "auto", display: "block", imageRendering: "pixelated" }}
        shapeRendering="crispEdges"
      >
        {SCENE_IMAGES_READY[background] ? (
          <image href={`/scenes/${background}.png`} width={WIDTH} height={HEIGHT} preserveAspectRatio="none" style={{ imageRendering: "pixelated" }} />
        ) : (
          <PlaceholderBackground kind={background} />
        )}
        {/* 小物 → 演出 → 人物の順に重ねる（docs/scene-assets.md の重ね方） */}
        {prop && propAt && (
          <image
            href={`/scenes/props/${prop}.png`}
            x={propAt.x}
            y={propAt.y}
            width={propAt.width}
            height={propAt.height}
            style={{ imageRendering: "pixelated" }}
            data-prop={prop}
          />
        )}
        {effect && (
          <image
            href={`/scenes/overlays/${effect}.png`}
            width={WIDTH}
            height={HEIGHT}
            preserveAspectRatio="none"
            style={{ imageRendering: "pixelated" }}
            data-effect={effect}
          />
        )}
        {people.map((p, i) => (
          <PixelPersonGlyph key={p.id} look={spriteFor(p.id)} x={startX + i * (PERSON_W + GAP)} y={footY - PERSON_H} />
        ))}
      </svg>
      {/* 絵の中の人物は小さいので、誰が並んでいるかを文字でも出す（読み上げは絵の説明で足りる） */}
      <p className="flex flex-wrap gap-x-2 border-t border-border bg-card px-3 py-1.5 text-xs text-muted-foreground" aria-hidden>
        <span>左から</span>
        {names.map((name, i) => (
          <span key={i} className={i === 0 ? "font-dot text-primary" : "font-dot text-foreground/90"}>
            {name}
          </span>
        ))}
      </p>
    </div>
  );
}
