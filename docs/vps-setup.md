# VPSの設定（ホストが実行する）

目的：

1. SSHトンネルが **VPSの127.0.0.1だけ** で待ち受けるようにする（インターネットに直接公開しない）
2. 相方専用のユーザー `worldline-dev` を作り、**「VPSの127.0.0.1:11234（ホストのLM Studio）への転送」だけ** を許可する

> 作業中は、今つないでいるrootのSSHを **閉じずに** 残しておくこと。設定を間違えても、そのセッションから戻せる。

## 1. GatewayPorts を no にする（重要）

`GatewayPorts yes` だと、`ssh -R 127.0.0.1:...` と指定しても **0.0.0.0（全公開）** で待ち受けてしまう。
現状の設定を確認する：

```bash
sshd -T | grep -i gatewayports
grep -rn -i gatewayports /etc/ssh/
```

`gatewayports yes`（または `clientspecified`）なら、`grep` で見つかったファイルの該当行を `no` にする：

```bash
sed -i -E 's/^\s*GatewayPorts\s+.*/GatewayPorts no/I' <grepで見つかったファイル>
```

（どのファイルにも書かれていないのに yes なら、`echo 'GatewayPorts no' > /etc/ssh/sshd_config.d/10-gatewayports.conf`）

## 2. 相方用ユーザーを作る

```bash
adduser --disabled-password --gecos "" --shell /usr/sbin/nologin worldline-dev
install -d -m 700 -o worldline-dev -g worldline-dev /home/worldline-dev/.ssh
echo '<相方から受け取った worldline_dev.pub の1行>' > /home/worldline-dev/.ssh/authorized_keys
chown worldline-dev:worldline-dev /home/worldline-dev/.ssh/authorized_keys
chmod 600 /home/worldline-dev/.ssh/authorized_keys
```

パスワードは設定しない（鍵でしかログインできない）。シェルは `nologin`（ログインしてもコマンドは使えない）。

## 3. 相方は転送しかできないようにする

`sshd_config` の **末尾** に追記する（`Match` は末尾に置く。途中に置くと、それ以降の設定がこのユーザー専用になってしまう）：

```bash
cat >> /etc/ssh/sshd_config <<'EOF'

# WorldLine: 相方はVPSの127.0.0.1:11234（ホストのLM Studio）へのポートフォワードだけ許可
Match User worldline-dev
    AllowTcpForwarding local
    PermitOpen 127.0.0.1:11234
    X11Forwarding no
    AllowAgentForwarding no
    PermitTTY no
    PasswordAuthentication no
    ForceCommand /usr/sbin/nologin
EOF
```

## 4. 設定を検証して反映する

```bash
sshd -t && systemctl reload ssh
```

`sshd -t` で何か表示されたら **reload しない**（設定に誤りがある）。

反映後の確認：

```bash
# 相方：forwarding=local、permitopen=127.0.0.1:11234、permittty=no になっていること
sshd -T -C user=worldline-dev,host=x,addr=127.0.0.1 | grep -i -E '^(allowtcpforwarding|permitopen|permittty|gatewayports) '
# root：forwarding=yes、gatewayports=no になっていること（今まで通りトンネルを張れる）
sshd -T -C user=root,host=x,addr=127.0.0.1 | grep -i -E '^(allowtcpforwarding|gatewayports) '
```

## 5. トンネルを張り直して、待ち受けを確認する

ホストのPCで `npm run tunnel`（公開時）や `npm run llm:share` を **いったん止めて張り直し**、VPSで：

```bash
ss -tlnp | grep -E ':(3001|11234)\b'
```

`127.0.0.1:3001` / `127.0.0.1:11234` だけが表示されればOK。`0.0.0.0:` や `*:` が出たら、手順1が反映されていない。

## 6. ファイアウォール（推奨）

```bash
ufw status
```

`inactive` の場合、VPSで待ち受けているポートはすべて外から届く。KAGOYAのコントロールパネルのセキュリティグループ、または ufw で **22 / 80 / 443 以外を閉じる** のがおすすめ。
（ufwを有効にする前に必ず `ufw allow 22/tcp` を入れること。忘れるとSSHで入れなくなる）

## 相方の接続をやめさせるとき

```bash
: > /home/worldline-dev/.ssh/authorized_keys     # 鍵を消す（ユーザーごと消すなら deluser --remove-home worldline-dev）
```
