// 固定票・浮動票分離と、思想座標による票の移転率の検証
// 実行: node tests/transfer-fixed.test.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const engine = require("../js/engine.js");

const dataJs = readFileSync(new URL("../js/data.js", import.meta.url), "utf8");
const sandbox = { window: {} };
vm.runInNewContext(dataJs, sandbox);
const data = sandbox.window.SIM_DATA;

let ok = true;
function check(label, cond) {
  console.log(`${label}: ${cond ? "OK" : "NG"}`);
  if (!cond) ok = false;
}
function approx(a, b, eps = 0.01) {
  return Math.abs(a - b) <= eps;
}
function total(r) {
  return Object.values(r.tally).reduce((a, t) => a + t.total, 0);
}
function rowOf(r, districtId, candidateId) {
  const dr = r.districtResults.find((x) => x.district.districtId === districtId);
  return dr && dr.rows.find((row) => row.candidate.id === candidateId);
}

// 0. 無変更で史実再現（固定票・移転を入れても変わらない）
const base = engine.simulate(data, {});
check("無変更: 総480・民主308・自民119・公明21・共産9",
  total(base) === 480 && base.tally.dpj.total === 308 &&
  base.tally.ldp.total === 119 && base.tally.komei.total === 21 &&
  base.tally.jcp.total === 9);

// 1. 固定票割合の初期値（2009年・仮定）
check("固定票初期値: 自民50・民主35・公明75・共産70・社民60・みんな25",
  engine.FIXED_VOTE_DEFAULTS.ldp === 50 && engine.FIXED_VOTE_DEFAULTS.dpj === 35 &&
  engine.FIXED_VOTE_DEFAULTS.komei === 75 && engine.FIXED_VOTE_DEFAULTS.jcp === 70 &&
  engine.FIXED_VOTE_DEFAULTS.sdp === 60 && engine.FIXED_VOTE_DEFAULTS.your === 25);
check("固定票初期値: 国民新55・新党日本35・新党大地65・幸福実現60",
  engine.FIXED_VOTE_DEFAULTS.pnp === 55 && engine.FIXED_VOTE_DEFAULTS.nippon === 35 &&
  engine.FIXED_VOTE_DEFAULTS.daichi === 65 && engine.FIXED_VOTE_DEFAULTS.hrp === 60);
check("固定票初期値: 諸派全体50・無所属グループ70（比例・フォールバック用）",
  engine.FIXED_VOTE_DEFAULTS.shoha === 50 && engine.FIXED_VOTE_DEFAULTS.ind === 70);
check("無所属初期値: 現職70・前職60・元職55・新人40（新前元・仮定）",
  engine.independentFixedVoteDefault("現") === 70 &&
  engine.independentFixedVoteDefault("前") === 60 &&
  engine.independentFixedVoteDefault("元") === 55 &&
  engine.independentFixedVoteDefault("新") === 40 &&
  engine.independentFixedVoteDefault(null) === null);
check("諸派党派別初期値: 改革クラブ60・新党本質50・諸派その他50",
  engine.SHOHA_FIXED_VOTE_DEFAULTS.kaikakuClub === 60 &&
  engine.SHOHA_FIXED_VOTE_DEFAULTS.honshitsu === 50 &&
  engine.SHOHA_FIXED_VOTE_DEFAULTS.other === 50 &&
  engine.shohaFixedVoteDefault("dpj") === null);

// 2. 固定票の効き方: 得票倍率 = 固定 + 浮動 × 変化率
check("変化率1.0では全政党とも実効×1.00（史実再現）",
  engine.DISPLAY_GROUPS.every((g) =>
    engine.effectiveSupportFactor(g.id, 1.0) === 1.0));
check("民主（固定35%）変化率2倍 → 実効×1.65",
  approx(engine.effectiveSupportFactor("dpj", 2.0), 1.65));
check("公明（固定75%）変化率2倍 → 実効×1.25（民主より伸びにくい）",
  approx(engine.effectiveSupportFactor("komei", 2.0), 1.25));
check("公明（固定75%）変化率0.5倍 → 実効×0.875（減りにくい）",
  approx(engine.effectiveSupportFactor("komei", 0.5), 0.875));
check("共産（固定70%）変化率0.5倍 → 実効×0.85（減りにくい）",
  approx(engine.effectiveSupportFactor("jcp", 0.5), 0.85));
check("自民50%・社民60%・国民新55%・新党日本35%・新党大地65%・幸福60%の2倍時倍率",
  approx(engine.effectiveSupportFactor("ldp", 2.0), 1.50) &&
  approx(engine.effectiveSupportFactor("sdp", 2.0), 1.40) &&
  approx(engine.effectiveSupportFactor("pnp", 2.0), 1.45) &&
  approx(engine.effectiveSupportFactor("nippon", 2.0), 1.65) &&
  approx(engine.effectiveSupportFactor("daichi", 2.0), 1.35) &&
  approx(engine.effectiveSupportFactor("hrp", 2.0), 1.40) &&
  approx(engine.effectiveSupportFactor("your", 2.0), 1.75));
check("固定0%なら変化率そのまま、固定100%なら変化率によらず×1",
  approx(engine.effectiveSupportFactor("dpj", 2.0, { dpj: 0 }), 2.0) &&
  approx(engine.effectiveSupportFactor("dpj", 2.0, { dpj: 100 }), 1.0));

// 3. 固定票が小選挙区・比例の両方に効く
{
  const dpjId = "hokkaido-1-3"; // 横路孝弘（民主・北海道第1区）
  const baseShare = rowOf(base, "hokkaido-1", dpjId).share;
  const doubled = engine.simulate(data, { supportFactors: { dpj: 2.0 } });
  check("小選挙区: 民主支持率2倍で得票率が×1.65",
    approx(rowOf(doubled, "hokkaido-1", dpjId).share / baseShare, 1.65));
  const noFixed = engine.simulate(data, {
    supportFactors: { dpj: 2.0 }, fixedVoteShares: { dpj: 0 }
  });
  check("小選挙区: 固定0%に変えると得票率が×2.00",
    approx(rowOf(noFixed, "hokkaido-1", dpjId).share / baseShare, 2.0));
  const tokyoBase = base.blockResults.find((b) => b.block.id === "tokyo")
    .partyResults.dpj.votesShare;
  const tokyoDoubled = doubled.blockResults.find((b) => b.block.id === "tokyo")
    .partyResults.dpj.votesShare;
  check("比例: 民主支持率2倍で政党得票率が×1.65",
    approx(tokyoDoubled / tokyoBase, 1.65));
  // 固定票が高い公明は同じ2倍でも議席の伸びが鈍る方向に効く
  const komeiDoubled = engine.simulate(data, { supportFactors: { komei: 2.0 } });
  console.log(`  参考: 公明支持率2倍時 公明合計 ${komeiDoubled.tally.komei.total}議席（史実21）`);
  check("公明支持率2倍でも総480議席", total(komeiDoubled) === 480);
}

// 3b. 無所属は候補者別（新前元初期値＋個別上書き）、諸派は党派別
{
  // 茨城第7区・中村喜四郎（無所属・前職）: 初期60% → 支持率2倍で×1.40
  const indId = "ibaraki-7-3", indDistrict = "ibaraki-7";
  const indBase = rowOf(base, indDistrict, indId).share;
  const indDoubled = engine.simulate(data, { supportFactors: { ind: 2.0 } });
  check("無所属・前職（初期60%）支持率2倍で得票率が×1.40",
    approx(rowOf(indDoubled, indDistrict, indId).share / indBase, 1.40));
  // 北海道第8区・佐藤健治（無所属・新人）: 初期40% → 2倍で×1.60
  const newId = "hokkaido-8-4";
  const newBase = rowOf(base, "hokkaido-8", newId).share;
  check("無所属・新人（初期40%）支持率2倍で得票率が×1.60",
    approx(rowOf(indDoubled, "hokkaido-8", newId).share / newBase, 1.60));
  // 候補者別上書き（前職候補を固定0%に）→ 2倍で×2.00、他の無所属は不変
  const indOverride = engine.simulate(data, {
    supportFactors: { ind: 2.0 }, indFixedVoteShares: { [indId]: 0 }
  });
  check("無所属候補者別上書き0%で得票率が×2.00（他候補は初期値のまま）",
    approx(rowOf(indOverride, indDistrict, indId).share / indBase, 2.0) &&
    approx(rowOf(indOverride, "hokkaido-8", newId).share / newBase, 1.60));
  check("無所属・比例は従来のグループ値70%（候補者別・新前元は使わない）",
    engine.fixedVoteShareFor("ind", { scope: "pr", status: "新",
      indFixedVoteShares: { x: 0 }, candidateId: "x" }) === 70 &&
    approx(engine.effectiveSupportFactor("ind", 2.0, null, { scope: "pr" }), 1.30));
  check("無所属・小選挙区は候補者別 > 新前元初期値 > グループ値の優先順位",
    engine.fixedVoteShareFor("ind", { status: "元" }) === 55 &&
    engine.fixedVoteShareFor("ind", { status: "元", candidateId: "x",
      indFixedVoteShares: { x: 10 } }) === 10 &&
    engine.fixedVoteShareFor("ind", {}) === 70);

  // 大阪第17区・西村真悟（改革クラブ・諸派）: 党派初期60% → 諸派2倍で×1.40
  const shohaId = "osaka-17-2";
  const shohaBase = rowOf(base, "osaka-17", shohaId).share;
  const shohaDoubled = engine.simulate(data, { supportFactors: { shoha: 2.0 } });
  check("諸派・改革クラブ（党派初期60%）支持率2倍で得票率が×1.40",
    approx(rowOf(shohaDoubled, "osaka-17", shohaId).share / shohaBase, 1.40));
  // 比例・新党本質（北海道ブロック、党派初期50%）→ 2倍で×1.50
  const honBase = base.blockResults.find((b) => b.block.id === "hokkaido")
    .partyResults.honshitsu.votesShare;
  const honDoubled = shohaDoubled.blockResults.find((b) => b.block.id === "hokkaido")
    .partyResults.honshitsu.votesShare;
  check("諸派・新党本質の比例（党派初期50%）支持率2倍で得票率が×1.50",
    approx(honDoubled / honBase, 1.50));
  // 党派別上書き（改革クラブを固定100%に）→ 2倍でも×1.00、本質は不変
  const shohaOverride = engine.simulate(data, {
    supportFactors: { shoha: 2.0 }, shohaFixedVoteShares: { kaikakuClub: 100 }
  });
  check("諸派党派別上書き100%で得票率が×1.00（他党派は初期値のまま）",
    approx(rowOf(shohaOverride, "osaka-17", shohaId).share / shohaBase, 1.0) &&
    approx(shohaOverride.blockResults.find((b) => b.block.id === "hokkaido")
      .partyResults.honshitsu.votesShare / honBase, 1.50));
  check("諸派全体グループ値の変更は党派初期値より優先されない（不明党派用）",
    engine.fixedVoteShareFor("kaikakuClub",
      { fixedVoteShares: { shoha: 0 } }) === 60 &&
    engine.fixedVoteShareFor("unknownParty",
      { fixedVoteShares: { shoha: 20 } }) === 20);
  check("無所属・諸派の支持率変更後も総480議席",
    total(indDoubled) === 480 && total(shohaDoubled) === 480);
}

// 4. 思想座標の初期値（5軸）
check("軸ラベル: 経済・市場介入・安全保障・価値観・エネルギー",
  JSON.stringify(engine.COORDINATE_AXES.map((a) => a.label)) ===
    '["経済","市場介入","安全保障","価値観","エネルギー"]' &&
  JSON.stringify(engine.COORDINATE_AXES.map((a) => [a.negative, a.positive])) ===
    '[["市場重視","再分配"],["民間主導","国家主導"],["護憲","改憲"],' +
    '["保守","リベラル"],["原発推進","脱原発"]]');
check("座標初期値: 自民(-1,+2,+4,-3,-4)・民主(+3,+1,-1,+2,-3)",
  JSON.stringify(engine.PARTY_COORDINATES.ldp) === "[-1,2,4,-3,-4]" &&
  JSON.stringify(engine.PARTY_COORDINATES.dpj) === "[3,1,-1,2,-3]");
check("座標初期値: 公明・共産・社民・みんな（エネルギー軸含む）",
  JSON.stringify(engine.PARTY_COORDINATES.komei) === "[2,1,-1,1,-2]" &&
  JSON.stringify(engine.PARTY_COORDINATES.jcp) === "[5,4,-5,4,3]" &&
  JSON.stringify(engine.PARTY_COORDINATES.sdp) === "[4,3,-5,5,5]" &&
  JSON.stringify(engine.PARTY_COORDINATES.your) === "[-4,-5,2,0,-2]");
check("座標初期値: 国民新・新党日本・新党大地・幸福実現（エネルギー軸含む）",
  JSON.stringify(engine.PARTY_COORDINATES.pnp) === "[2,5,2,-3,-3]" &&
  JSON.stringify(engine.PARTY_COORDINATES.nippon) === "[3,2,-1,2,2]" &&
  JSON.stringify(engine.PARTY_COORDINATES.daichi) === "[2,4,-1,0,-2]" &&
  JSON.stringify(engine.PARTY_COORDINATES.hrp) === "[-4,-4,5,-5,-5]");
check("全政党の座標が5軸で、旧4軸上書きにはエネルギー初期値が補われる",
  Object.values(engine.PARTY_COORDINATES).every((c) => c.length === 5) &&
  approx(engine.transferRate("dpj", "sdp", {
    coordinates: { dpj: [3, 1, -1, 2], sdp: [4, 3, -5, 5] }
  }), engine.transferRate("dpj", "sdp")));
check("無所属・諸派には座標がない",
  !engine.PARTY_COORDINATES.ind && !engine.PARTY_COORDINATES.shoha);

// 5. 移転率の代表例
{
  const d = engine.transferRateDetail("dpj", "sdp");
  console.log(`  民主→社民: 距離${d.distance.toFixed(2)} 基礎${d.baseRate.toFixed(1)}% +連立${d.bonus} = ${d.rate.toFixed(1)}%`);
  check("民主→社民 約53%（5軸・連立ボーナス込み）", approx(d.rate, 53.00, 0.1));
  check("自民→公明 約65%（5軸・連立ボーナス込み）",
    approx(engine.transferRate("ldp", "komei"), 65.08, 0.1));
  check("自民→共産 約17%（5軸・ボーナスなし）",
    approx(engine.transferRate("ldp", "jcp"), 17.14, 0.1));
  check("民主→共産 約45%（ボーナスなし）",
    approx(engine.transferRate("dpj", "jcp"), 45.31, 0.1));
  check("自民→民主 約46%（距離が大きいほど低い）",
    approx(engine.transferRate("ldp", "dpj"), 45.63, 0.1));
  check("同政党内は90%", engine.transferRate("dpj", "dpj") === 90 &&
    engine.transferRate("hrp", "hrp") === 90);
  check("無所属・諸派が関わる場合は一律30%",
    engine.transferRate("ind", "dpj") === 30 &&
    engine.transferRate("dpj", "ind") === 30 &&
    engine.transferRate("other", "dpj") === 30 &&
    engine.transferRate("dpj", "kaikakuClub") === 30 &&
    engine.transferRate("ind", "ind") === 30);
  // 座標を同一に寄せると基礎75%+連立15で上限85%に張り付く
  const capped = engine.transferRate("dpj", "sdp", {
    coordinates: { sdp: engine.PARTY_COORDINATES.dpj }
  });
  check("連立ボーナス込みでも上限85%", capped === 85);
  // 推薦関係（プロフィールの推薦欄）でも+15
  check("推薦欄の解析: 「社民 / 国民」→ sdp・pnp",
    JSON.stringify(engine.recommendationGroups({ recommendation: "社民 / 国民" })) ===
    '["sdp","pnp"]');
  const plain = engine.transferRate("ldp", "your");
  const recommended = engine.transferRate("ldp", "your", {
    toProfile: { recommendation: "自民" }
  });
  check("推薦関係なら+15", approx(recommended - plain, 15));
}

// 6. 撤退時に譲る相手へ票が移る（岩手第4区: 小沢一郎・民主 → 小原宣良・社民）
{
  const fromId = "iwate-4-1", toId = "iwate-4-2", districtId = "iwate-4";
  const fromShare = rowOf(base, districtId, fromId).share;
  const toShare = rowOf(base, districtId, toId).share;
  const noTransfer = engine.simulate(data, { withdrawn: { [fromId]: true } });
  check("譲らなければ相手の得票は増えない（票は消える）",
    approx(rowOf(noTransfer, districtId, toId).share, toShare));
  const moved = engine.simulate(data, {
    withdrawn: { [fromId]: true },
    voteTransfers: { [fromId]: { to: toId, rate: null } }
  });
  const row = rowOf(moved, districtId, toId);
  const expected = toShare + fromShare * engine.transferRate("dpj", "sdp") / 100;
  console.log(`  岩手第4区: 社民 ${toShare.toFixed(1)}% → ${row.share.toFixed(1)}%（移転分 ${row.transferIn.toFixed(1)}%）`);
  check("自動計算の移転率で相手に上乗せされる", approx(row.share, expected, 0.01));
  const dr = moved.districtResults.find((x) => x.district.districtId === districtId);
  check("移転記録が残る（自動計算・約53%）",
    dr.transfers.length === 1 && dr.transfers[0].auto === true &&
    approx(dr.transfers[0].rate, 53.00, 0.1));
  check("移転で当選者が社民候補に変わる", dr.winner && dr.winner.id === toId);
  check("移転後も総480議席", total(moved) === 480);

  // 手動上書き50%
  const manual = engine.simulate(data, {
    withdrawn: { [fromId]: true },
    voteTransfers: { [fromId]: { to: toId, rate: 50 } }
  });
  check("移転率を手動50%に上書きできる",
    approx(rowOf(manual, districtId, toId).share, toShare + fromShare * 0.5, 0.01));
  // 座標を動かすと自動計算が変わる（社民を民主と同一座標へ → 上限85%）
  const coordMoved = engine.simulate(data, {
    withdrawn: { [fromId]: true },
    voteTransfers: { [fromId]: { to: toId, rate: null } },
    partyCoordinates: { sdp: engine.PARTY_COORDINATES.dpj }
  });
  check("座標変更が自動計算に反映される（上限85%）",
    approx(rowOf(coordMoved, districtId, toId).share,
      toShare + fromShare * 0.85, 0.01));
  // 譲る相手も不出馬・別選挙区の相手・出馬中の候補者からの移転は効かない
  const bothOut = engine.simulate(data, {
    withdrawn: { [fromId]: true, [toId]: true },
    voteTransfers: { [fromId]: { to: toId, rate: null } }
  });
  check("譲る相手も不出馬なら移転しない",
    bothOut.districtResults.find((x) => x.district.districtId === districtId)
      .transfers.length === 0);
  const otherDistrict = engine.simulate(data, {
    withdrawn: { [fromId]: true },
    voteTransfers: { [fromId]: { to: "hokkaido-1-3", rate: null } }
  });
  check("別選挙区の相手へは移転しない",
    approx(rowOf(otherDistrict, "hokkaido-1", "hokkaido-1-3").share,
      rowOf(base, "hokkaido-1", "hokkaido-1-3").share));
  const stillRunning = engine.simulate(data, {
    voteTransfers: { [fromId]: { to: toId, rate: null } }
  });
  check("出馬中の候補者からは移転しない",
    approx(rowOf(stillRunning, districtId, toId).share, toShare) &&
    total(stillRunning) === 480);
}

// 7. 設定保存（version 9）に新項目が含まれ、旧設定でも壊れない形か（静的確認）
{
  const appJs = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
  const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  check("設定versionが9に上がっている（思想座標5軸化・組閣自動提案）", /version: 9/.test(appJs));
  check("設定に固定票割合（政党別・諸派党派別・無所属候補者別）等が含まれる",
    appJs.includes("fixedVoteShares: state.fixedVoteShares") &&
    appJs.includes("shohaFixedVoteShares: state.shohaFixedVoteShares") &&
    appJs.includes("indFixedVoteShares: state.indFixedVoteShares") &&
    appJs.includes("partyCoordinates: state.partyCoordinates") &&
    appJs.includes("voteTransfers: state.voteTransfers"));
  check("旧設定（version 6以前）読み込みで初期値を補う処理がある",
    appJs.includes("state.fixedVoteShares = defaultFixedVoteShares()") &&
    appJs.includes("state.shohaFixedVoteShares = defaultShohaFixedVoteShares()") &&
    appJs.includes("state.indFixedVoteShares = {}") &&
    appJs.includes("state.partyCoordinates = defaultPartyCoordinates()") &&
    appJs.includes("state.voteTransfers = {}"));
  check("旧初期値のままの政党別固定票割合を新初期値へ移行する処理がある",
    appJs.includes("OLD_FIXED_VOTE_DEFAULTS") &&
    appJs.includes("c.fixedVoteShares[g.id] === OLD_FIXED_VOTE_DEFAULTS[g.id]"));
  check("旧設定で変えていた諸派・無所属グループ値を引き継ぐ移行処理がある",
    appJs.includes("c.fixedVoteShares.shoha !== 50") &&
    appJs.includes("c.fixedVoteShares.ind !== 70"));
  check("無所属候補者別・諸派党派別の調整UIがある",
    appJs.includes("data-ind-fixed") &&
    indexHtml.includes('id="fixed-vote-sliders"') &&
    appJs.includes("engine.SHOHA_PARTIES.forEach"));
  check("思想座標5軸の調整UIと暫定評価の明記がある",
    indexHtml.includes('id="ideology-sliders"') &&
    indexHtml.includes("思想座標（暫定評価）") &&
    indexHtml.includes("座標は公約に基づく暫定評価です") &&
    appJs.includes("engine.COORDINATE_AXES.forEach"));
  check("旧設定（4軸）読み込みでエネルギー軸の初期値を補う処理がある",
    appJs.includes("旧設定（version 7以前・4軸）には5軸目がないため") &&
    appJs.includes("state.partyCoordinates = defaultPartyCoordinates()"));
  const definition = "絶対に動かない票」ではなく";
  check("固定票の詳しい定義はREADMEにあり、画面は短い一文に留まる",
    readme.includes(definition) && readme.includes("地域/候補者関係・") &&
    indexHtml.includes("初期値は仮定です。自由に変更できます。") &&
    !indexHtml.includes(definition));
}

console.log(ok ? "\n固定票・移転率検証: 全項目OK" : "\n固定票・移転率検証: NGあり");
process.exit(ok ? 0 : 1);
