import type { Prompt } from "@/server/ai/gateway";
import type { UserPersona, WorldState } from "@/lib/engine/schema";
import { categoryCounts } from "@/lib/engine/scoring";

/** 直近何件のイベントをプロンプトに含めるか（古いものは件数だけ渡す） */
const RECENT_EVENTS = 8;

/**
 * LLM呼び出し①：世界の状態から「次に起こり得る出来事」の候補を複数提案させる。
 * 物語の結末は考えさせない。選択・検証・適用はプログラム側で行う。
 */
export function buildSimulationPrompt(state: WorldState, persona: UserPersona, candidateCount = 4): Prompt {
  const usablePersonaFacts = persona.facts.filter((f) => f.status !== "rejected");
  const rejected = persona.facts.filter((f) => f.status === "rejected");

  const system = `あなたは「WorldLine」の世界シミュレーターです。
現実のユーザーを主人公に、非現実的な出来事が起きた世界で「次に起こり得る出来事」の候補を${candidateCount}件提案します。

# 原則
- 物語の結末や最終的な成功・失敗を決めない。今の世界の状態から、次の一歩として自然に起こることだけを考える
- 世界の法則（rules）に違反しない
- 登場人物は主人公のためだけに動かない。各人物の目的（goals）と、知っている事実（knownFactIds）に基づいて行動する
- 人物が知らない事実を前提にする場合は、requiredKnowledgeに書く（知る経緯がなければその候補は不採用になる）
- 壮大な事件ばかりにしない。日常（授業・バイト・友人との時間）がどう変化するかも出来事になる
- 未解決の伏線（threads）や過去の出来事を原因に使う場合は、causeEventIdsに履歴のIDを書く
- 主人公の人物像（personaFacts）が関係する場合は、relatedPersonaFactIdsにIDを書く。本人が否定した内容は使わない
- 候補ごとにカテゴリを散らす。直近に多いカテゴリは避ける
- 主人公の重要な決断を勝手に決めない。決断が必要な場面はrequiresPlayerDecision=trueにする
- effectsには、この出来事で世界の状態がどう変わるかを、許可された種類だけで書く。新しい事実・伏線のIDは英数字で一意にする
- scoresは各候補の自己評価（0〜100）：personaRelevance=主人公らしさとの関連、causalConsistency=因果の自然さ、novelty=直近の展開との違い、pacing=今のテンポとの相性
- 文章は日本語`;

  // 字下げなし：空白や改行もトークンを使うため
  const user = JSON.stringify(
    {
      premise: state.premise,
      currentDate: state.currentDate,
      turn: state.turn,
      rules: state.rules,
      protagonist: state.protagonist,
      persona: {
        occupation: persona.occupation,
        interests: persona.interests,
        values: persona.values,
        dailyLife: persona.dailyLife,
        personaFacts: usablePersonaFacts.map(({ id, category, content, status }) => ({ id, category, content, status })),
        rejectedByUser: rejected.map((f) => f.content),
      },
      storyPreference: persona.storyPreference,
      characters: state.characters,
      facts: state.facts,
      openThreads: state.threads.filter((t) => !t.resolved),
      recentEvents: state.eventHistory.slice(-RECENT_EVENTS),
      olderEventCount: Math.max(0, state.eventHistory.length - RECENT_EVENTS),
      categoryCounts: categoryCounts(state.eventHistory),
    },
  );

  return { system, user: `# 現在の世界\n${user}\n\n次に起こり得る出来事の候補を${candidateCount}件、JSONで出力してください。` };
}
