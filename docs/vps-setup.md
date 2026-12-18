# VPSの設定（ホストが実行する）

> **この手順をすべて終えて「7. 最終確認」が通るまで、`npm run tunnel` と `npm run llm:share` を使わないこと。**
> （スクリプトも、`.env` に `TUNNEL_VPS_VERIFIED=yes` が無いと起動しないようにしてある）
>
> 理由：VPSの sshd が `GatewayPorts yes` だと、`ssh -R 127.0.0.1:...` と指定してもトンネルが **0.0.0.0（インターネット全体）** で待ち受ける。
> LM Studioは認証なしなので、誰でもLLMを使えてしまう。公開用の3001番も、Caddyを通さずに直接見えてしまう。

目的：

1. SSHトンネルが **VPSの127.0.0.1だけ** で待ち受けるようにする
2. 相方専用のユーザー `worldline-dev` を作り、**「VPSの127.0.0.1:11234（ホストのLM Studio）への転送」だけ** を許可する

前提：VPSは Ubuntu 22.04（OpenSSH 8.9）。以下はすべて root で実行する。
作業中は、今つないでいるrootのSSHを **閉じずに** 残しておくこと。設定を間違えても、そのセッションから戻せる。

## 1. トンネルを止める

ホストのPCで動いている `npm run tunnel` / `npm run llm:share`（や手で張ったSSHトンネル）をすべて止める。

## 2. GatewayPorts を no にする

```bash
sshd -T | grep -i gatewayports
grep -rn -i gatewayports /etc/ssh/
```

`gatewayports yes`（または `clientspecified`）なら、`grep` で見つかったファイルの該当行を `no` にする：

```bash
sed -i -E 's/^\s*GatewayPorts\s+.*/GatewayPorts no/I' <grepで見つかったファイル>
```

（どのファイルにも書かれていないのに yes なら：`echo 'GatewayPorts no' > /etc/ssh/sshd_config.d/10-gatewayports.conf`）

## 3. 相方の公開鍵を受け取って確かめる

相方からは **`worldline_dev.pub` のファイルそのもの** を受け取る（チャットに貼られた文字列をシェルのコマンドに埋め込まない）。
ホストのPCで、ファイルとして正しいか・相方の鍵か確かめる：

```powershell
ssh-keygen -lf worldline_dev.pub
```

`256 SHA256:xxxx… worldline-dev (ED25519)` のように1行だけ表示されればOK。
**この SHA256 の指紋を、相方の手元の表示（相方が `ssh-keygen -lf $HOME\.ssh\worldline_dev.pub` を実行）と、通話など別の手段で読み合わせて一致を確認する。**

確認できたら、ファイルのままVPSへ送る：

```powershell
scp -i <rootの鍵> worldline_dev.pub root@<VPSのIP>:/root/worldline_dev.pub
```

## 4. 相方用ユーザーを作り、鍵を登録する

```bash
adduser --disabled-password --gecos "" --shell /usr/sbin/nologin worldline-dev
ssh-keygen -lf /root/worldline_dev.pub        # VPS上でも、3. と同じ指紋か確認する
install -d -m 700 -o worldline-dev -g worldline-dev /home/worldline-dev/.ssh
install -m 600 -o worldline-dev -g worldline-dev /root/worldline_dev.pub /home/worldline-dev/.ssh/authorized_keys
rm /root/worldline_dev.pub
```

パスワードは設定しない（鍵でしかログインできない）。シェルは `nologin`（ログインしてもコマンドは使えない）。

## 5. 相方は転送しかできないようにする

`sshd_config` の **末尾** に追記する（`Match` は末尾に置く。途中に置くと、それ以降の設定がこのユーザー専用になってしまう）：

```bash
cat >> /etc/ssh/sshd_config <<'EOF'

# WorldLine: 相方はVPSの127.0.0.1:11234（ホストのLM Studio）へのTCP転送だけ許可
Match User worldline-dev
    AllowTcpForwarding local
    PermitOpen 127.0.0.1:11234
    PermitListen none
    AllowStreamLocalForwarding no
    X11Forwarding no
    AllowAgentForwarding no
    PermitTTY no
    PermitUserRC no
    PasswordAuthentication no
    ForceCommand /usr/sbin/nologin
EOF
```

`11234` は `.env` の `LLM_SHARE_REMOTE_PORT` と同じ値にする（変えるなら両方変える）。

## 6. 設定を検証して反映する

```bash
sshd -t && systemctl reload ssh
```

`sshd -t` で何か表示されたら **reload しない**（設定に誤りがある）。反映後の確認：

```bash
# 相方：allowtcpforwarding local / permitopen 127.0.0.1:11234 / permitlisten none /
#       allowstreamlocalforwarding no / permittty no になっていること
sshd -T -C user=worldline-dev,host=x,addr=127.0.0.1 | grep -i -E '^(allowtcpforwarding|permitopen|permitlisten|allowstreamlocalforwarding|permittty|gatewayports) '
# root：allowtcpforwarding yes / gatewayports no になっていること（今まで通りトンネルを張れる）
sshd -T -C user=root,host=x,addr=127.0.0.1 | grep -i -E '^(allowtcpforwarding|gatewayports) '
```

## 7. 最終確認（すべて満たしたら TUNNEL_VPS_VERIFIED=yes）

1. 万一まだ公開されていても中身が見えないように、**ホストのLM StudioとNext.jsを止めておく**（`lms server stop`）。
2. ホストのPCで、確認のためだけに安全確認を外して2本のトンネルを張る（別々のターミナルで）：

   ```powershell
   $env:TUNNEL_VPS_VERIFIED = "yes"; npm run llm:share
   ```

   ```powershell
   $env:TUNNEL_VPS_VERIFIED = "yes"; npm run tunnel
   ```

3. VPSで、待ち受けが127.0.0.1だけか確認する：

   ```bash
   ss -tlnp | grep -E ':(3001|11234)\b'
   ```

   `127.0.0.1:3001` と `127.0.0.1:11234` だけが表示されればOK。**`0.0.0.0:` や `*:` や `[::]:` が出たら、すぐトンネルを止めて手順2をやり直す。**

4. ホストのPC（VPSの外）から、直接つながらないことを確認する（トンネルを張ったまま）：

   ```powershell
   Test-NetConnection <VPSのIP> -Port 11234
   Test-NetConnection <VPSのIP> -Port 3001
   ```

   どちらも `TcpTestSucceeded : False` ならOK。確認が済んだらトンネルを止める。

5. ファイアウォールも確認する（推奨）：

   ```bash
   ufw status
   ```

   `inactive` なら、KAGOYAのコントロールパネルのセキュリティグループか ufw で **22 / 80 / 443 以外を閉じる**。
   ufwを有効にする前に必ず `ufw allow 22/tcp` を入れること（忘れるとSSHで入れなくなる）。
   セキュリティグループでも 22・80・443 は許可しておく（80・443 が無いと Caddy が証明書を取れない。編集のときに 22 を外さない）。

すべてOKなら、ホストの `.env` に `TUNNEL_VPS_VERIFIED=yes` を書く。

## 8. 相方に伝えること

- VPSのIPアドレス
- **VPSのホスト鍵の指紋**（相方が初回接続で照合する。チャットとは別の手段でも読み合わせる）：

  ```bash
  ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
  ```

## 相方の接続をやめさせるとき

```bash
: > /home/worldline-dev/.ssh/authorized_keys     # 鍵を消す（新しい接続を拒否）
pkill -KILL -u worldline-dev                      # すでにつながっている接続も切る
```

ユーザーごと消すなら `deluser --remove-home worldline-dev`（その前に `pkill` で接続を切る）。
