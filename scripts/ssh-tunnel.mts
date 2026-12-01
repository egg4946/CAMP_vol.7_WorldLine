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
 *
 * ホスト用（tunnel / llm:share）は、VPSがトンネルを127.0.0.1だけで待ち受けることを確認するまで起動しない。
 * docs/vps-setup.md の確認をすべて終えたら、.env に TUNNEL_VPS_VERIFIED=yes を書く。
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
if ((mode === "web" || mode === "llm-share") && env("TUNNEL_VPS_VERIFIED") !== "yes") {
  console.error(
    [
      "VPSの安全確認が済んでいないので、トンネルを起動しません。",
      "VPSの設定（GatewayPorts no など）によっては、トンネルがインターネットに直接公開されてしまいます。",
      "docs/vps-setup.md の手順をすべて終えて確認できたら、.env に TUNNEL_VPS_VERIFIED=yes を書いてください。",
    ].join("\n"),
  );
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

/** 接続してすぐ（この秒数以内に）終わった回数。続く場合は設定の問題なので、再接続をやめて原因を表示する */
const FAST_FAILURE_MS = 15_000;
const MAX_FAST_FAILURES = 3;
let fastFailures = 0;

function diagnose(code: number | null) {
  console.error(
    [
      `\nSSHの接続が続けて失敗したので終了します（終了コード ${code}）。上に表示されたSSHのメッセージを確認してください：`,
      "- Permission denied (publickey) … 鍵が違う / VPSに公開鍵が登録されていない（TUNNEL_SSH_KEY は .pub でない方）",
      "- Host key verification failed … VPSのホスト鍵を未確認。docs/setup.md の「初回接続」の手順で指紋を照合する",
      "- remote port forwarding failed / Address already in use … VPS側でそのポートが使用中（古いトンネルが残っている）",
      "- administratively prohibited / open failed … VPSの PermitOpen と LLM_SHARE_REMOTE_PORT が一致していない",
      "- bind: Address already in use（llm:connect） … 自分のPCの1234番を他のもの（LM Studioなど）が使っている",
    ].join("\n"),
  );
  process.exit(1);
}

function connect() {
  console.log(`[${time()}] ${forwards[mode].description}`);
  const startedAt = Date.now();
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
  child.on("error", (error: NodeJS.ErrnoException) => {
    // ssh コマンドそのものを起動できなかった（再接続しても直らない）
    stopping = true;
    console.error(
      error.code === "ENOENT"
        ? "ssh コマンドが見つかりません。OpenSSHクライアントをインストールしてください（Windows：設定 → システム → オプション機能 → OpenSSH クライアント）。"
        : `ssh を起動できませんでした: ${error.message}`,
    );
    process.exit(1);
  });
  child.on("exit", (code) => {
    if (stopping) return;
    fastFailures = Date.now() - startedAt < FAST_FAILURE_MS ? fastFailures + 1 : 0;
    if (fastFailures >= MAX_FAST_FAILURES) diagnose(code);
    console.log(`[${time()}] 切断されました（終了コード ${code}）。10秒後に再接続します。`);
    setTimeout(connect, 10_000);
  });
}

connect();
