import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { PublicWorldState } from "@/contracts/schemas";
import { footYFor, pickBackground, pickCast, pickEffect, pickProp, placeProp, SCENE_IMAGES_READY, SCENE_PROP_SIZES, type SceneBackground } from "./scene";

type State = z.infer<typeof PublicWorldState>;
type EventRecord = State["eventHistory"][number];
type Character = State["characters"][number];

function event(overrides: Partial<EventRecord> = {}): EventRecord {
  return {
    id: "e-1",
    turn: 1,
    at: "2026-12-08T12:00:00+09:00",
    title: "出来事",
    summary: "何かが起きた",
    category: "daily",
    causeEventIds: [],
    outcome: null,
    ...overrides,
  };
}

function character(id: string, name: string, trust: number): Character {
  return {
    id,
    name,
    role: "友人",
    relationship: { description: "", recentChanges: [] },
    trust,
    registeredPersonId: null,
  };
}

const NOON = "2026-12-08T12:00:00+09:00";
const NIGHT = "2026-12-08T21:30:00+09:00";
const SPRING_NOON = "2027-04-02T12:00:00+09:00";

describe("pickBackground：ターンの終わりの場所（設計書 2026-12-19 試遊の修正 5）", () => {
  it("本文の最後の段落にある場所を先に使う", () => {
    const narrative = "自分の部屋で目を覚ました。\n\nそれから学生ラウンジのカウンターで、黒田がカップを置いた。";
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative })).toBe("campus");
  });

  it("最後の段落の場所は、最新の記録（行動の要約など）にある別の場所より先に使う", () => {
    const narrative = "講義のあと、隣の席の人に声をかけた。\n\nそれから学生ラウンジのカウンターで、黒田がカップを置いた。";
    const latest = event({ title: "講義のあと隣の席の人に話しかける", summary: "講義のあと隣の席の人に話しかける", outcome: "success", category: "relationship" });
    expect(pickBackground({ eventHistory: [latest], currentDate: NOON, narrative })).toBe("campus");
  });

  it("最後の段落に場所が無ければ、主人公の行動の記録を、そのあとの世界の出来事（主人公のいない場面のことがある）より先に使う", () => {
    const narrative = "あなたは図書館で課題を進めた。\n\nそのころカフェでは、黒田と白石が声をひそめていた。\n\nあなたはノートを閉じた。";
    const action = event({ id: "action-t2", title: "課題を進める", summary: "図書館で課題を進める", outcome: "success", category: "daily" });
    const world = event({ id: "e-2", title: "ふたりの密談", summary: "カフェで黒田と白石が密かに話す", outcome: null, category: "relationship" });
    expect(pickBackground({ eventHistory: [action, world], currentDate: NOON, narrative })).toBe("campus");
  });

  it("段落は空行で分ける（改行1つで続く台詞だけを最後の段落にしない）", () => {
    const narrative = "あなたは大学から部屋に戻った。\n「また明日な」";
    const latest = event({ title: "講義に出る", summary: "大学で講義を受ける", outcome: "success" });
    expect(pickBackground({ eventHistory: [latest], currentDate: NOON, narrative })).toBe("room");
  });

  it("「講義」「授業」のような活動の言葉より、はっきり書かれた場所を先に使う", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "あなたは自宅でオンライン講義を受けた。" })).toBe("room");
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "あなたは講義を受けた。" })).toBe("classroom");
  });

  it("最後の段落に場所の言葉が無ければ、今までどおり全体から探す", () => {
    const narrative = "自分の部屋で目を覚ました。\n\n「おはよう」と小さくつぶやいた。";
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative })).toBe("room");
  });

  it("学生ラウンジ・図書館・キャンパス・研究室・学食は campus、講義は classroom", () => {
    for (const w of ["学生ラウンジ", "図書館", "キャンパス", "研究室", "学食"]) {
      expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: `${w}で待った` }), w).toBe("campus");
    }
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "講義が始まった" })).toBe("classroom");
  });
});

describe("pickBackground", () => {
  it("「家族」は部屋の言葉として扱わない", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "家族と話した" })).toBe("town");
  });

  it("最新の出来事が world_change で、最後の段落に場所が書かれていなければ unreal（夜の時刻でも、前の段落に場所があっても）", () => {
    const narrative = "部屋で目を覚ました。\n\n空に大きな裂け目が走った。";
    expect(pickBackground({ eventHistory: [event({ category: "world_change" })], currentDate: NIGHT, narrative })).toBe("unreal");
  });

  it("最新の出来事が world_change でも、最後の段落にはっきり書かれた場所があれば、その場所にする", () => {
    const narrative = "空に大きな裂け目が走った。\n\nあなたは自室に戻った。\n「何だったんだ」";
    expect(pickBackground({ eventHistory: [event({ category: "world_change" })], currentDate: NOON, narrative })).toBe("room");
    // 活動の言葉（講義など）は、はっきりした場所として扱わない
    const lecture = "空に大きな裂け目が走った。\n\nあなたは講義のことを考えた。";
    expect(pickBackground({ eventHistory: [event({ category: "world_change" })], currentDate: NOON, narrative: lecture })).toBe("unreal");
  });

  it("19:00〜翌4:59 で屋外なら night、部屋の言葉があれば夜は room_night", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "駅前を歩いた" })).toBe("night");
    expect(pickBackground({ eventHistory: [], currentDate: "2026-12-08T04:59:00+09:00", narrative: "" })).toBe("night");
    expect(pickBackground({ eventHistory: [], currentDate: "2026-12-08T05:00:00+09:00", narrative: "" })).toBe("town");
    expect(pickBackground({ eventHistory: [], currentDate: "2026-12-08T19:00:00+09:00", narrative: "" })).toBe("night");
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "自分の部屋で考えた" })).toBe("room_night");
    expect(pickBackground({ eventHistory: [], currentDate: "2026-12-08T05:00:00+09:00", narrative: "自分の部屋で考えた" })).toBe("room");
  });

  it("駅・電車の言葉なら station（駅の絵は桜が咲いているので3〜4月だけ）、夜は屋外として night", () => {
    expect(pickBackground({ eventHistory: [], currentDate: SPRING_NOON, narrative: "駅のホームで電車を待った" })).toBe("station");
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "駅前を歩いた" })).toBe("night");
  });

  it("改札・駅の中の言葉なら駅の改札内（station-concourse）。窓の外に桜があるので3〜4月以外の昼は街、夜は屋外として night", () => {
    expect(pickBackground({ eventHistory: [event({ title: "改札で" })], currentDate: SPRING_NOON, narrative: "" })).toBe("station-concourse");
    expect(pickBackground({ eventHistory: [], currentDate: SPRING_NOON, narrative: "駅の中の売店に寄った" })).toBe("station-concourse");
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "改札を抜けた" })).toBe("town");
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "改札を抜けた" })).toBe("night");
  });

  it("教室・病院・銀行の言葉なら、それぞれ専用の背景（夜もそのまま。屋内なので）", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "放課後の教室に残った" })).toBe("classroom");
    expect(pickBackground({ eventHistory: [event({ title: "授業中の異変" })], currentDate: NOON, narrative: "" })).toBe("classroom");
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "病院の待合室で名前を呼ばれた" })).toBe("hospital-waiting");
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "銀行のATMに並んだ" })).toBe("bank-atm");
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "夜間の病院に駆け込んだ" })).toBe("hospital-waiting");
    // 大学・会社は、これまでどおり campus
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "大学の廊下を歩いた" })).toBe("campus");
  });

  it("専用の背景がある場所は、家の言葉より優先する（家に帰る、のような言い方で病院の場面が部屋にならない）", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "病院で診察を受け、家に帰った" })).toBe("hospital-waiting");
  });

  it("公園・川沿いの言葉なら park、夜は park_night", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "公園のベンチに座った" })).toBe("park");
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "川沿いを歩いた" })).toBe("park");
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "河川敷で話した" })).toBe("park_night");
  });

  it("名前に「川」が入っていても公園にしない", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "小川さんと話した" })).toBe("town");
  });

  it("夜でも、学校や店の言葉があればそちらを使う（夜にするのは部屋と屋外だけ）", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "会社に残った" })).toBe("campus");
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "カフェに入った" })).toBe("indoor");
  });

  it("言葉で選ぶ（最新の出来事のタイトル・要約と物語から探す）", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "部屋に戻った" })).toBe("room");
    expect(pickBackground({ eventHistory: [event({ title: "大学のゼミ" })], currentDate: NOON, narrative: "" })).toBe("campus");
    expect(pickBackground({ eventHistory: [event({ summary: "カフェで待ち合わせた" })], currentDate: NOON, narrative: "" })).toBe(
      "indoor",
    );
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "空を見上げた" })).toBe("town");
  });

  it("古い出来事の言葉は使わない（最新の出来事だけ）", () => {
    const history = [event({ id: "e-1", title: "大学で" }), event({ id: "e-2", title: "散歩" })];
    expect(pickBackground({ eventHistory: history, currentDate: NOON, narrative: "" })).toBe("town");
  });

  it("出来事が0件でも動く", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "" })).toBe("town");
  });

  it("日時の形が違えば夜とは判定しない", () => {
    expect(pickBackground({ eventHistory: [], currentDate: "ある夜", narrative: "" })).toBe("town");
  });
});

describe("pickBackground の季節", () => {
  it("駅の絵は桜が咲いているので、3〜4月以外の昼は街（town）にする", () => {
    expect(pickBackground({ eventHistory: [], currentDate: "2027-03-01T12:00:00+09:00", narrative: "駅で" })).toBe("station");
    expect(pickBackground({ eventHistory: [], currentDate: "2027-04-30T12:00:00+09:00", narrative: "駅で" })).toBe("station");
    expect(pickBackground({ eventHistory: [], currentDate: "2027-01-16T09:00:00+09:00", narrative: "駅前の人混みを歩く" })).toBe("town");
    expect(pickBackground({ eventHistory: [], currentDate: "2027-05-01T12:00:00+09:00", narrative: "駅で" })).toBe("town");
  });

  it("夜は季節に関係なく night", () => {
    expect(pickBackground({ eventHistory: [], currentDate: "2027-04-02T21:00:00+09:00", narrative: "駅で" })).toBe("night");
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "駅で" })).toBe("night");
  });
});

describe("footYFor", () => {
  const all: SceneBackground[] = [
    "room", "room_night", "town", "campus", "indoor", "station", "park", "park_night", "night", "unreal",
    "classroom", "hospital-waiting", "bank-atm", "station-concourse",
  ];

  it("追加の背景の足元は、素材の説明（docs/scene-assets.md）の高さ", () => {
    expect(footYFor("classroom")).toBe(116);
    expect(footYFor("hospital-waiting")).toBe(115);
    expect(footYFor("bank-atm")).toBe(115);
    expect(footYFor("station-concourse")).toBe(116);
  });

  it("どの背景でも、人物（高さ24px）が場面（320×128）の中に収まる", () => {
    for (const background of all) {
      const y = footYFor(background);
      expect(Number.isInteger(y)).toBe(true);
      expect(y - 24).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(128);
    }
  });

  it("画像の無い背景は、仮の背景の地面（下から24px）に立つ", () => {
    for (const background of all) {
      if (!SCENE_IMAGES_READY[background]) expect(footYFor(background)).toBe(104);
    }
  });
});

describe("pickCast", () => {
  const people = [character("a", "タク", 40), character("b", "ミサキ", 90), character("c", "先生", 70), character("d", "店長", 10)];

  it("物語に名前が出てくる人を最大3人（登場人物の順）", () => {
    const cast = pickCast(people, "店長とタクとミサキと先生が集まった");
    expect(cast.map((c) => c.id)).toEqual(["a", "b", "c"]);
  });

  it("出てこなければ誰も並べない（主人公だけ。その場にいない人を描かない。設計書 2026-12-19 試遊の修正 5）", () => {
    expect(pickCast(people, "ひとりで考えた")).toEqual([]);
  });

  it("0人なら空", () => {
    expect(pickCast([], "タク")).toEqual([]);
  });
});

describe("pickEffect（天候・異変の演出）", () => {
  const pick = (narrative: string, background: SceneBackground = "town", history: EventRecord[] = []) =>
    pickEffect({ eventHistory: history, narrative, background });

  it("言葉が無ければ演出なし", () => {
    expect(pick("友人と話した")).toBeNull();
    expect(pick("")).toBeNull();
  });

  it("異変：時間停止・空の裂け目・浮遊物（屋内の背景でも出す）", () => {
    expect(pick("あなたが時間を止めると、雨粒が空中で止まった", "room")).toBe("time-stop");
    expect(pick("時が止まったように静かだった", "classroom")).toBe("time-stop");
    expect(pick("空に裂け目が走った")).toBe("sky-rift");
    expect(pick("紙片が宙に浮いた", "indoor")).toBe("floating-debris");
  });

  it("天候：雨・雪・霧は屋外の背景だけ（部屋の中に雨を降らせない）", () => {
    expect(pick("冷たい雨が降り出した")).toBe("rain");
    expect(pick("雪が舞う公園", "park")).toBe("snow");
    expect(pick("川沿いに霧が出ていた", "park_night")).toBe("fog");
    expect(pick("窓の外で雨が降っている", "room")).toBeNull();
    expect(pick("雨の中、病院に駆け込んだ", "hospital-waiting")).toBeNull();
  });

  it("時間を止められる（できる、という言い方）や能力の名前だけでは、時間停止にしない（その世界では毎ターン出てしまう）", () => {
    expect(pick("「明日から10秒間だけ時間を止められるようになる」――その言葉が頭に残る")).toBeNull();
    expect(pick("時間停止の力のことを考えた")).toBeNull();
    expect(pick("時間が止まった教室で、あなただけが動いていた", "classroom")).toBe("time-stop");
  });

  it("雨上がりは雨にしない", () => {
    expect(pick("雨上がりの道を歩いた")).toBeNull();
  });

  it("異変を天候より優先する（演出は1つだけ）", () => {
    expect(pick("雨の中で時間を止めた")).toBe("time-stop");
  });

  it("最新の出来事のタイトル・要約も見る（古い出来事は見ない）", () => {
    expect(pick("", "town", [event({ title: "空の裂け目" })])).toBe("sky-rift");
    expect(pick("", "town", [event({ id: "e-1", title: "空の裂け目" }), event({ id: "e-2", title: "散歩" })])).toBeNull();
  });
});

describe("pickProp（床の小物）", () => {
  const pick = (narrative: string, background: SceneBackground = "town", history: EventRecord[] = []) =>
    pickProp({ eventHistory: history, narrative, background });

  it("言葉が無ければ小物なし", () => {
    expect(pick("友人と話した")).toBeNull();
  });

  it("物語の言葉で床の小物を1つ選ぶ", () => {
    expect(pick("キャリーケースを引いて駅へ向かった", "station")).toBe("suitcase");
    expect(pick("引っ越しの準備を始めた", "room")).toBe("cardboard-boxes");
    expect(pick("段ボールを開けると、中は空だった", "room")).toBe("cardboard-boxes-open");
    expect(pick("玄関に小包が届いていた", "room")).toBe("parcel");
    expect(pick("買い物の帰りに声をかけられた")).toBe("paper-bag");
    expect(pick("リュックを背負い直した", "classroom")).toBe("backpack");
    expect(pick("通行止めの先で何かが起きている")).toBe("barricade");
    expect(pick("工事中の道を避けた")).toBe("traffic-cone");
    expect(pick("自転車で川沿いを走った", "park")).toBe("bicycle");
  });

  it("傘は屋外なら開いた傘、屋内なら閉じた傘", () => {
    expect(pick("傘を置いて空を見上げた", "park")).toBe("umbrella");
    expect(pick("傘を置いて空を見上げた", "hospital-waiting")).toBe("umbrella-folded");
  });

  it("屋外にしか置かない小物（規制柵・コーン・自転車）は、屋内の背景では置かない", () => {
    expect(pick("通行止めのニュースを見た", "room")).toBeNull();
    expect(pick("自転車の鍵を探した", "room")).toBeNull();
  });

  it("「コーンスープ」はコーンにしない", () => {
    expect(pick("コーンスープを飲んだ")).toBeNull();
  });

  it("最新の出来事のタイトル・要約も見る", () => {
    expect(pick("", "room", [event({ title: "見知らぬ小包" })])).toBe("parcel");
  });
});

describe("placeProp（小物の置き場所）", () => {
  it("小物の下辺を足元にそろえ、並んだ人物の右に間をあけて置く", () => {
    const p = placeProp({ prop: "suitcase", footY: 115, peopleRight: 180 });
    expect(p).toEqual({ x: 188, y: 115 - SCENE_PROP_SIZES.suitcase.height, ...SCENE_PROP_SIZES.suitcase });
  });

  it("右にはみ出すなら、場面（320）の中に収める", () => {
    const p = placeProp({ prop: "barricade", footY: 112, peopleRight: 300 });
    expect(p.x + p.width).toBeLessThanOrEqual(320);
  });

  it("小物の大きさは素材の原寸", () => {
    expect(SCENE_PROP_SIZES.barricade).toEqual({ width: 38, height: 17 });
    expect(SCENE_PROP_SIZES.parcel).toEqual({ width: 15, height: 11 });
    expect(SCENE_PROP_SIZES["umbrella-folded"]).toEqual({ width: 22, height: 17 });
  });
});

describe("pickBackground：最後の段落は文の後ろから探す（設計書 2026-12-19 試遊2回目 6）", () => {
  it("否定で出た場所より、最後の文の場所を使う（カフェの場面が学校にならない）", () => {
    const narrative = "大学の講義もいつもの通学もないあなたは、初めて入るカフェの窓際に腰を下ろしていた。あなたは、聞こえた言葉を抱えたまま、店内の様子をもう一度見渡す。";
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative })).toBe("indoor");
  });

  it("最後の文に場所が無ければ、前の文を後ろから探す", () => {
    const narrative = "あなたは大学を出た。そのあと病院の待合室にいた。名前が呼ばれるのを待つ。";
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative })).toBe("hospital-waiting");
  });

  it("異変のあとも、最後の段落を文の後ろから探す", () => {
    const narrative = "大学の講義はない。あなたはカフェの席で、窓の外を見ていた。";
    const latest = event({ category: "world_change" });
    expect(pickBackground({ eventHistory: [latest], currentDate: NOON, narrative })).toBe("indoor");
  });
});
