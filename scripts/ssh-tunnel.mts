/**
 * VPS経由のSSHトンネル（Windows / Mac / Linux 共通）。切断されたら10秒後に自動で再接続する。Ctrl+C で終了。
 *
 *   npm run tunnel       … [ホスト用] 公開：VPSの127.0.0.1:3001 → 自分のNext.js(127.0.0.1:3000)
 *                          ※ デモ・ユーザーテストのときだけ。開発サーバーを公開しないこと
 *   npm run llm:share    … [ホスト用] LLM共有：VPSの127.0.0.1:11234 → 自分のLM Studio(127.0.0.1:1234)
 *   npm run llm:connect  … [相方用]   LLM接続：自分の127.0.0.1:1234 → VPSの127.0.0.1:11234（→ホストのLM Studio）
 *
 * 接続先は .env に書く（VPSのアドレスや鍵の場所はGitに入れない）：
 *   TUNNEL_SSH_KEY   … SSHの秘密鍵のパス
 *   TUNNEL_SSH_HOST  … ホストは root@<VPS>、相方は worldline-dev@<VPS>
 */
import "dotenv/config";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";

type Mode = "web" | "llm-share" | "llm-connect";

const mode = process.argv[2] as Mode;
const env = (name: string, fallback?: string) => process.env[name]?.trim() || fallback;

const key = env("TUNNEL_SSH_KEY");
const host = env("TUNNEL_SSH_HOST");
const webRemote = env("TUNNEL_REMOTE_PORT", "3001");
const webLocal = env("TUNNEL_LOCAL_PORT", "3000");
const llmRemote = env("LLM_SHARE_REMOTE_PORT", "11234");
const llmLocal = new URL(env("LM_STUDIO_BASE_URL", "http://127.0.0.1:1234")!).port || "1234";

const forwards: Record<Mode, { args: string[]; description: string }> = {
  web: {
    args: ["-R", `127.0.0.1:${webRemote}:127.0.0.1:${webLocal}`],
    description: `公開: VPS 127.0.0.1:${webRemote} → このPC 127.0.0.1:${webLocal}`,
  },
  "llm-share": {
    args: ["-R", `127.0.0.1:${llmRemote}:127.0.0.1:${llmLocal}`],
    description: `LLM共有: VPS 127.0.0.1:${llmRemote} → このPCのLM Studio 127.0.0.1:${llmLocal}`,
  },
  "llm-connect": {
    args: ["-L", `127.0.0.1:${llmLocal}:127.0.0.1:${llmRemote}`],
    description: `LLM接続: このPC 127.0.0.1:${llmLocal} → VPS 127.0.0.1:${llmRemote}（ホストのLM Studio）`,
  },
};

if (!(mode in forwards)) {
  console.error("使い方: tsx scripts/ssh-tunnel.mts <web | llm-share | llm-connect>");
  process.exit(1);
}
if (!key || !host) {
  console.error(".env に TUNNEL_SSH_KEY と TUNNEL_SSH_HOST を設定してください（.env.example 参照）。");
  process.exit(1);
}
if (!existsSync(key)) {
  console.error(`SSH鍵が見つかりません: ${key}`);
  process.exit(1);
}

const time = () => new Date().toLocaleTimeString("ja-JP");
let child: ChildProcess | null = null;
let stopping = false;

function stop() {
  stopping = true;
  child?.kill();
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

function connect() {
  console.log(`[${time()}] ${forwards[mode].description}`);
  child = spawn(
    "ssh",
    [
      "-i",
      key!,
      "-N",
      ...forwards[mode].args,
      "-o",
      "ServerAliveInterval=30",
      "-o",
      "ServerAliveCountMax=3",
      "-o",
      "ExitOnForwardFailure=yes",
      host!,
    ],
    { stdio: "inherit" },
  );
  child.on("exit", (code) => {
    if (stopping) return;
    console.log(`[${time()}] 切断されました（終了コード ${code}）。10秒後に再接続します。`);
    setTimeout(connect, 10_000);
  });
}

connect();
