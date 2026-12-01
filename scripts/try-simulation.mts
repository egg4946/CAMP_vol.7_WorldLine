/**
 * LM Studioの実機で、世界シミュレーション（LLM呼び出し①）が動くかを確かめる。
 * 使い方: npm run try:simulation [-- 回数]
 */
import "dotenv/config";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { SimulationOutput } from "@/lib/engine/schema";
import { buildSimulationOutputSchema } from "@/lib/engine/simulation-schema";
import { scoreCandidate, selectEvent } from "@/lib/engine/scoring";
import { validateCandidate } from "@/lib/engine/validate";
import { AiGateway } from "@/server/ai/gateway";
import { buildSimulationPrompt } from "@/server/simulation/prompts";

const runs = Number(process.argv[2] ?? 1);
const gateway = new AiGateway();
const state = sampleState();
const persona = samplePersona();
const prompt = buildSimulationPrompt(state, persona);

let ok = 0;
for (let i = 1; i <= runs; i++) {
  const started = Date.now();
  try {
    const output = await gateway.generateStructured(prompt, buildSimulationOutputSchema(state, persona)).then((o) => SimulationOutput.parse(o));
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`\n=== 試行 ${i}/${runs}: ${output.candidates.length}件 / ${seconds}秒 ===`);
    const valid = [];
    for (const c of output.candidates) {
      const issues = validateCandidate(state, persona, c);
      const score = scoreCandidate(c, state).toFixed(1);
      console.log(`- [${c.category}] ${c.title}（S=${score}）${issues.length ? " ✗ " + issues.map((x) => x.message).join(" / ") : " ✓"}`);
      console.log(`    ${c.description}`);
      if (c.effects.length) console.log(`    effects: ${c.effects.map((e) => e.type).join(", ")}`);
      if (issues.length === 0) valid.push(c);
    }
    const picked = selectEvent(valid, state);
    console.log(`→ 採用: ${picked ? picked.candidate.title : "なし（有効な候補がない）"}`);
    ok++;
  } catch (error) {
    console.error(`\n=== 試行 ${i}/${runs}: 失敗 ===`, error);
  }
}
console.log(`\n成功 ${ok}/${runs}`);
process.exit(ok === runs ? 0 : 1);
