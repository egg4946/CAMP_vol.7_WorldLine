# ターン画面のドット絵素材

320×128 px の背景と、同じピクセル単位で重ねられる透過PNGの演出・小物です。

## 追加の背景

人物を置く奥行きの目安として、背景ごとの足元のY座標を載せています。座標は各画像の上端を0とします。

| 背景 | 描写 | 足元Y |
|---|---|---:|
| [bank-atm.png](../public/scenes/bank-atm.png) | 銀行のATMコーナー。ATM、ガラス越しの窓口、入口 | 115 |
| [classroom.png](../public/scenes/classroom.png) | 放課後の教室。黒板、机、夕日の差す窓 | 116 |
| [hospital-waiting.png](../public/scenes/hospital-waiting.png) | 病院の待合室。受付、待合椅子、ガラスの自動ドア | 115 |
| [station-concourse.png](../public/scenes/station-concourse.png) | 駅の改札内。改札機、精算機、ホームが見える窓 | 116 |

![左上に銀行ATM、右上に教室、左下に病院の待合室、右下に駅の改札内。各背景に人物や小物を配置した見本。](images/scene-assets/new-locations.png)

<details>
<summary>背景を制作したときのImageGenへの指示</summary>

4点とも組み込みのImageGenを使用。共通の指示に各場面の指示を加え、記載の既存背景を参照画像に使いました。

```text
Use case: stylized-concept. Asset type: WorldLine 2D game stage background. Create a finished, single ultra-wide image at 5:2 width:height, 1600 × 640 or any integrated 5:2 raster. The attached WorldLine PNGs are style and composition references for this new location. Match their detailed late-16-bit Japanese game scenery, cool slate-indigo pixel outlines, restrained local colors, warm highlights as appropriate, and small square clusters. Target the screen image as true pixel art at an effective 320 × 128 grid, pixel-sharp with one-unit outlines, with fine details that read at that final size. An orthographic side-on panorama with the back wall parallel to the image, architecture extending edge to edge. A straight horizontal ground or floor extends across the bottom 21–24 percent, with a continuous walkable open central strip for 16×24 character sprites. Place major props and foreground objects at the edges and recess other elements against the back wall. Keep business logic and all people out of the artwork. The location should read through architecture and props, with no legible text, no logo, no frame, no black bars, no watermark, no vignette, no soft gradients, no isometric or deep single-point perspective.
```

**bank-atm**（参照画像 campus.png、indoor.png）

```text
Primary request: a small modern Japanese bank ATM lobby lit by a side window. On the left show two recessed charcoal green ATMs with pale aqua screens, card slots and keypad clusters. In the middle, lightly tinted bank glass and muted reflections. On the right, a short bench and potted plant near the glass entrance. A quiet floor of desaturated slate and warm grey; subtle mint highlights distinguish this from a classroom.
```

**classroom**（参照画像 campus.png、room.png）

```text
Primary request: a Japanese classroom after class in late afternoon. One wide deep sage chalkboard with chalk ledge and eraser, softly lit tall windows on the right, a few small wooden desks and stacked chairs pushed towards the left and right edges to keep the middle clear. A long quiet sienna-brown linoleum or wooden floor. Pale warm sunlight bands and deep cool shadows. This is a view across the broad wall, not looking down the room.
```

**hospital-waiting**（参照画像 campus.png、indoor.png）

```text
Primary request: a Japanese neighborhood hospital lobby and waiting area. Long pale mint and subdued cream walls, two short rows of muted blue-green seats against the rear wall, a glass reception hatch and a small illuminated blank display tucked to one edge, glass doorway on the opposite edge. Soft fluorescent light with no glow. Calm light grey and celadon tile floor, gently aged edges, centered passable aisle.
```

**station-concourse**（参照画像 station.png、campus.png）

```text
Primary request: the ticket-gate concourse of a small Japanese railway station in daytime. Two low dark-teal ticket gates with aqua indicator pixels towards the left, recessed fare machines towards the far right, window and distant platform seen through the rear glass, blocky blank overhead signs and steel columns. Tactile yellow curb stripe hugging the back of the open grey floor. Show a quiet street-side station interior with deliberate cool and warm grades.
```

</details>

## 天候・異変

全素材が 320×128 px です。[演出素材のフォルダ](../public/scenes/overlays/)

| 素材 | 描写 |
|---|---|
| [rain.png](../public/scenes/overlays/rain.png) | 斜めに降る雨と、地面に広がる小さな水しぶき |
| [snow.png](../public/scenes/overlays/snow.png) | 手前と奥で大きさの違う雪片 |
| [fog.png](../public/scenes/overlays/fog.png) | 地面や線路の近くをたなびく青灰色の霧 |
| [time-stop.png](../public/scenes/overlays/time-stop.png) | 空中で静止した水滴と、時計の輪郭 |
| [sky-rift.png](../public/scenes/overlays/sky-rift.png) | 青緑と紫の光が走る空の裂け目 |
| [floating-debris.png](../public/scenes/overlays/floating-debris.png) | 空中に浮き上がった紙片と小石 |

## 小物

一覧画像は小物を3倍に拡大しています。並びは表と同じで、左上から横に読みます。[小物素材のフォルダ](../public/scenes/props/)

![上段に規制柵、立て看板、段ボール箱。下段にキャリーケース、置き時計、スマートフォン。](images/scene-assets/props.png)

| 素材 | 原寸 | 配置例 |
|---|---|---|
| [barricade.png](../public/scenes/props/barricade.png) | 38×17 px | 通行止めの道路や異変の現場 |
| [signboard.png](../public/scenes/props/signboard.png) | 17×18 px | 店先や臨時の案内。表示面は無地 |
| [cardboard-boxes.png](../public/scenes/props/cardboard-boxes.png) | 27×17 px | 引っ越し中の部屋や届いた荷物 |
| [suitcase.png](../public/scenes/props/suitcase.png) | 13×21 px | 駅での出発や帰宅 |
| [desk-clock.png](../public/scenes/props/desk-clock.png) | 11×10 px | 部屋の机や時間の異変が起きる場面 |
| [phone.png](../public/scenes/props/phone.png) | 7×10 px | 通知が光るスマートフォンを机や棚の上に置く |

### 追加の小物

画像は原寸の3倍に拡大しています。表の順に左上から横に並んでいます。

![1段目はノートPC、封筒、マグカップ、リュック。2段目は紙袋、傘、交通コーン、街灯。3段目は自転車、紙幣の束、小包、ベンチ。](images/scene-assets/props-expansion.png)

| 素材 | 原寸 | 配置例 |
|---|---|---|
| [laptop.png](../public/scenes/props/laptop.png) | 18×12 px | 机の上のノートPC |
| [envelope.png](../public/scenes/props/envelope.png) | 11×6 px | 届いた手紙や机に残された封筒 |
| [mug.png](../public/scenes/props/mug.png) | 8×8 px | テーブルの上の飲み物 |
| [backpack.png](../public/scenes/props/backpack.png) | 12×15 px | 教室や玄関に置いたリュック |
| [paper-bag.png](../public/scenes/props/paper-bag.png) | 12×15 px | 買い物帰りや贈り物の紙袋 |
| [umbrella.png](../public/scenes/props/umbrella.png) | 22×17 px | 雨上がりに置いた傘 |
| [traffic-cone.png](../public/scenes/props/traffic-cone.png) | 10×13 px | 通行できる範囲を示す交通コーン |
| [streetlamp.png](../public/scenes/props/streetlamp.png) | 18×38 px | 道沿いの消灯中の街灯 |
| [bicycle.png](../public/scenes/props/bicycle.png) | 28×17 px | 家や駅の近くに停めた自転車 |
| [cash-stack.png](../public/scenes/props/cash-stack.png) | 15×8 px | 机や窓口カウンターに置いた紙幣の束 |
| [parcel.png](../public/scenes/props/parcel.png) | 15×11 px | 玄関に届いた小包 |
| [bench.png](../public/scenes/props/bench.png) | 32×15 px | 公園や通路に置く木製ベンチ |

### 小物の状態違い

元の素材と同じ寸法・基準位置です。同じ座標で画像を差し替えると、通知・点灯・開封・破損などの変化を描けます。

![スマートフォンの通知・消灯・画面割れ、街灯の消灯・点灯・破損、ノートPC・傘・段ボール箱・置き時計の状態違い。](images/scene-assets/prop-states.png)

| 元の素材 | 状態違い |
|---|---|
| [スマートフォン](../public/scenes/props/phone.png) | [消灯](../public/scenes/props/phone-off.png)・[画面割れ](../public/scenes/props/phone-cracked.png) |
| [街灯](../public/scenes/props/streetlamp.png) | [点灯](../public/scenes/props/streetlamp-on.png)・[破損](../public/scenes/props/streetlamp-broken.png) |
| [ノートPC](../public/scenes/props/laptop.png) | [スリープ](../public/scenes/props/laptop-sleep.png) |
| [傘](../public/scenes/props/umbrella.png) | [閉じた状態](../public/scenes/props/umbrella-folded.png) |
| [段ボール箱](../public/scenes/props/cardboard-boxes.png) | [開封済み](../public/scenes/props/cardboard-boxes-open.png) |
| [置き時計](../public/scenes/props/desk-clock.png) | [文字盤のひび](../public/scenes/props/desk-clock-cracked.png) |

## 重ね方

1. 背景を 320×128 px の原点 `(0, 0)` に置く。
2. 小物を原寸で置く。画像の下辺中央を、道や机などの接地位置に合わせる。道や床では、画面に登録済みの背景は `footYFor`、追加の背景は上の表の足元Yが高さの目安になる。
3. 演出を原寸で `(0, 0)` に重ね、その上に 16×24 px の人物を置く。画面幅に合わせて場面全体を拡大するときは `image-rendering: pixelated` を使う。

## 合成見本

各画像は 320×128 px です。最初の2枚は背景・小物・人物をそろえています。

**街・雨**

![雨の街。規制柵のそばに4人が立ち、足元に水しぶきが見える。](images/scene-assets/town-rain.png)

**街・時間停止**

![同じ街。時計の輪郭が現れ、雨粒が空中で止まっている。](images/scene-assets/town-time-stop.png)

**公園・雪と立て看板**

![雪が降る川沿いの公園。人物の左側に立て看板がある。](images/scene-assets/park-snow.png)

**駅・霧とキャリーケース**

![駅の足元を霧が流れる。人物の右に赤いキャリーケースがある。](images/scene-assets/station-fog.png)

**夜の街・空の裂け目**

![夜の街の上空に青緑と紫の裂け目が走る。](images/scene-assets/night-sky-rift.png)

**部屋・浮遊物と小物**

![紙片と小石が浮いた部屋。机に置き時計とスマートフォン、床に段ボール箱がある。](images/scene-assets/room-floating-debris.png)
