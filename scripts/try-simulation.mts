/**
 * 実機のLLMで、世界の出来事の生成（タネつきの proposeEvents）が使えるかを確かめる。
 * APIと同じ経路（getWorldLineAi() → WorldLineAi.proposeEvents）を通る。AI_PROVIDER=mock なら固定データで確認する。
 * タネは試行ごとに chooseWorldEventSeed で作る（身近な人2人を登場人物に加えた固定データ）。
 *
 *   npm run try:simulation [-- 回数]
 *
 * 失敗の条件：生成に失敗した、または検証を通る候補（採用できる候補）が1件も無かった試行があること。
 */
import "dotenv/config";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { charactersFromPeople } from "@/lib/engine/relations";
import { scoreCandidate, seededRng, selectEvent } from "@/lib/engine/scoring";
import { tidyEventCandidates } from "@/lib/engine/tidy";
import { validateCandidate } from "@/lib/engine/validate";
import { chooseWorldEventSeed } from "@/lib/engine/world-events";
import { AiError } from "@/server/ai/errors";
import { aiProvider, getWorldLineAi } from "@/server/ai/provider";

const runs = Number(process.argv[2] ?? 1);
const ai = getWorldLineAi();
const persona = samplePersona();
const state = sampleState();
state.characters.push(...charactersFromPeople(persona.people));
const lastEventId = state.eventHistory.at(-1)?.id ?? "";
const action = {
  intent: { kind: "talk" as const, targetCharacterId: "npc-a", factId: null, approach: "normal" as const, summary: "友人Aと話す" },
  level: "success" as const,
  eventId: lastEventId,
};
console.log(`AI_PROVIDER=${aiProvider()} / ${runs}回`);

let ok = 0;
for (let i = 1; i <= runs; i++) {
  const started = Date.now();
  const seed = chooseWorldEventSeed(state, persona, lastEventId, seededRng(i));
  try {
    const output = await ai.proposeEvents({ persona, state, seed, at: state.currentDate, action });
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`\n=== 試行 ${i}/${runs}: タネ ${seed.category}・人物${seed.characterIds.length}人 / ${output.candidates.length}件 / ${seconds}秒 ===`);
    const valid = [];
    // 本番（runTurn）と同じく、検証の前にプログラムで整えた候補を測る
    for (const c of tidyEventCandidates(state, output.candidates, state.turn + 1)) {
      const issues = validateCandidate(state, persona, c, { seed });
      const score = scoreCandidate(c, state, persona).toFixed(1);
      console.log(`- [${c.category}] ${c.title}（S=${score}）${issues.length ? " ✗ " + issues.map((x) => x.message).join(" / ") : " ✓"}`);
      if (issues.length === 0) valid.push(c);
    }
    const picked = selectEvent(valid, state, persona);
    if (!picked) {
      console.error("→ 失敗: 採用できる候補がありません");
      continue;
    }
    console.log(`→ 採用: ${picked.candidate.title}`);
    ok++;
  } catch (error) {
    // 例外をまるごと出すと、原因（cause）に上流の説明（入力や生成文を含みうる）が出るので、自分のメッセージだけを出す
    const code = error instanceof AiError ? error.code : error instanceof Error ? error.name : "UNKNOWN";
    const message = error instanceof AiError ? error.message : "予期しないエラー";
    console.error(`\n=== 試行 ${i}/${runs}: 失敗 === ${code}: ${message}`);
  }
}
console.log(`\n成功 ${ok}/${runs}`);
process.exit(ok === runs ? 0 : 1);
