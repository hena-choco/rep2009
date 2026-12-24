// 固定票・浮動票分離と、思想座標による票の自動配分の検証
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

// 4. 思想座標の初期値（4軸: 経済・安全保障・価値観・エネルギー）
check("軸ラベル: 経済・安全保障・価値観・エネルギー",
  JSON.stringify(engine.COORDINATE_AXES.map((a) => a.label)) ===
    '["経済","安全保障","価値観","エネルギー"]' &&
  JSON.stringify(engine.COORDINATE_AXES.map((a) => [a.negative, a.positive])) ===
    '[["市場重視","再分配"],["護憲","改憲"],' +
    '["保守","リベラル"],["原発推進","脱原発"]]');
check("座標初期値: 自民(-1,+4,-3,-4)・民主(+3,-1,+2,-3)",
  JSON.stringify(engine.PARTY_COORDINATES.ldp) === "[-1,4,-3,-4]" &&
  JSON.stringify(engine.PARTY_COORDINATES.dpj) === "[3,-1,2,-3]");
check("座標初期値: 公明・共産・社民・みんな（エネルギー軸含む）",
  JSON.stringify(engine.PARTY_COORDINATES.komei) === "[2,-1,1,-2]" &&
  JSON.stringify(engine.PARTY_COORDINATES.jcp) === "[5,-5,4,3]" &&
  JSON.stringify(engine.PARTY_COORDINATES.sdp) === "[4,-5,5,5]" &&
  JSON.stringify(engine.PARTY_COORDINATES.your) === "[-4,2,0,-2]");
check("座標初期値: 国民新・新党日本・新党大地・幸福実現（エネルギー軸含む）",
  JSON.stringify(engine.PARTY_COORDINATES.pnp) === "[2,2,-3,-3]" &&
  JSON.stringify(engine.PARTY_COORDINATES.nippon) === "[3,-1,2,2]" &&
  JSON.stringify(engine.PARTY_COORDINATES.daichi) === "[2,-1,0,-2]" &&
  JSON.stringify(engine.PARTY_COORDINATES.hrp) === "[-4,5,-5,-5]");
check("全政党の座標が4軸である",
  Object.values(engine.PARTY_COORDINATES).every((c) => c.length === 4) &&
  engine.COORDINATE_AXES.length === 4);
// 旧設定の座標配列の読み込み: version 8〜10 の5要素配列は2番目の要素を
// 除き、version 7以前の4要素配列（エネルギー軸なし）は2番目の要素を除いて
// エネルギーに初期値を補う。現行4要素（version 11）はそのまま使う。
check("旧設定読み込み: 5要素配列は2番目の要素を除く（version 10）",
  JSON.stringify(engine.mergedCoordinates(
    { dpj: [1, 5, -2, 3, 4] }, 10).dpj) === "[1,-2,3,4]" &&
  JSON.stringify(engine.normalizeCoordinateOverride(
    [1, 5, -2, 3, 4], engine.PARTY_COORDINATES.dpj, 10)) === "[1,-2,3,4]" &&
  approx(engine.transferRate("dpj", "sdp", {
    coordinates: { dpj: [3, 1, -1, 2, -3], sdp: [4, 3, -5, 5, 5] },
    coordinatesVersion: 10
  }), engine.transferRate("dpj", "sdp")));
check("旧設定読み込み: エネルギー軸なしの4要素は2番目を除き初期値を補う（version 7）",
  JSON.stringify(engine.mergedCoordinates(
    { dpj: [1, 5, -2, 3], sdp: [4, 3, -5, 5] }, 7).dpj) === "[1,-2,3,-3]" &&
  JSON.stringify(engine.mergedCoordinates(
    { dpj: [3, 1, -1, 2], sdp: [4, 3, -5, 5] }, 7).sdp) === "[4,-5,5,5]" &&
  approx(engine.transferRate("dpj", "sdp", {
    coordinates: { dpj: [3, 1, -1, 2], sdp: [4, 3, -5, 5] },
    coordinatesVersion: 7
  }), engine.transferRate("dpj", "sdp")));
check("現行設定読み込み: 4要素配列はそのまま使う（version 11・省略時）",
  JSON.stringify(engine.mergedCoordinates(
    { dpj: [1, -2, 3, 4] }, 11).dpj) === "[1,-2,3,4]" &&
  JSON.stringify(engine.mergedCoordinates(
    { dpj: [1, -2, 3, 4] }).dpj) === "[1,-2,3,4]");
check("無所属・諸派には座標がない",
  !engine.PARTY_COORDINATES.ind && !engine.PARTY_COORDINATES.shoha);

// 5. 配分の重み（移転率）の代表例
{
  const d = engine.transferRateDetail("dpj", "sdp");
  console.log(`  民主→社民: 距離${d.distance.toFixed(2)} 基礎${d.baseRate.toFixed(1)}% +連立${d.bonus} = ${d.rate.toFixed(1)}%`);
  check("民主→社民 48.5%（4軸・連立ボーナス込み）", approx(d.rate, 48.5, 0.1));
  check("自民→公明 60.8%（4軸・連立ボーナス込み）",
    approx(engine.transferRate("ldp", "komei"), 60.8, 0.1));
  check("自民→共産 約13.2%（4軸・ボーナスなし）",
    approx(engine.transferRate("ldp", "jcp"), 13.2, 0.1));
  check("民主→共産 約43.4%（ボーナスなし）",
    approx(engine.transferRate("dpj", "jcp"), 43.4, 0.1));
  check("自民→民主 約40.8%（距離が大きいほど低い）",
    approx(engine.transferRate("ldp", "dpj"), 40.8, 0.1));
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

// 6. 撤退時に残りの候補者全員へ自動配分される（合計80%が上限）
//    （岩手第4区: 小沢一郎・民主62.56%が撤退 → 社民・自民・幸福・共産へ）
{
  const fromId = "iwate-4-1", districtId = "iwate-4";
  const fromShare = rowOf(base, districtId, fromId).share;
  const moved = engine.simulate(data, { withdrawn: { [fromId]: true } });
  const dr = moved.districtResults.find((x) => x.district.districtId === districtId);
  const alloc = dr.allocations[0];
  const rateOf = (id) => alloc.shares.find((a) => a.toId === id).rate;
  console.log("  岩手第4区・民主撤退の自動配分: " +
    alloc.shares.map((a) => `${a.toParty} ${a.rate.toFixed(1)}%`).join(" / ") +
    ` / 棄権 ${alloc.abstainRate.toFixed(1)}%`);
  check("自動配分: 残りの候補者全員（4人）に配分される",
    alloc.manual === false && alloc.shares.length === 4 &&
    alloc.shares.every((a) => a.rate > 0));
  check("自動配分: 重み合計80%超は比例縮小して合計80%・棄権20%",
    alloc.normalized === true && approx(alloc.totalRate, 80, 0.001) &&
    alloc.totalRate <= 80.001 && alloc.abstainRate >= 20 - 0.001 &&
    approx(alloc.abstainRate, 20, 0.001) &&
    alloc.shares.reduce((a, x) => a + x.weight, 0) > 80);
  check("自動配分: 上限は80%（AUTO_ALLOCATION_CAP）",
    engine.AUTO_ALLOCATION_CAP === 80);
  // 配分比率（配分先同士の割合）は上限適用前（重み比）のまま
  const weightSum = alloc.shares.reduce((a, x) => a + x.weight, 0);
  check("自動配分: 配分比率は重み比のまま変わらない",
    alloc.shares.every((a) =>
      approx(a.rate / alloc.totalRate, a.weight / weightSum, 0.0001)));
  check("自動配分: 近い政党ほど配分が多い（社民25.0 > 共産22.4 > 自民21.0 > 幸福11.6・棄権20.0）",
    approx(rateOf("iwate-4-2"), 25.0, 0.1) &&
    approx(rateOf("iwate-4-3"), 21.0, 0.1) &&
    approx(rateOf("iwate-4-5"), 22.4, 0.1) &&
    approx(rateOf("iwate-4-4"), 11.6, 0.1) &&
    rateOf("iwate-4-2") > rateOf("iwate-4-5") &&
    rateOf("iwate-4-5") > rateOf("iwate-4-3") &&
    rateOf("iwate-4-3") > rateOf("iwate-4-4"));
  check("自動配分: 各配分先の得票に予測得票×配分割合が上乗せされる",
    alloc.shares.every((a) => approx(
      rowOf(moved, districtId, a.toId).share,
      rowOf(base, districtId, a.toId).share + fromShare * a.rate / 100, 0.01)));
  check("自動配分後も総480議席", total(moved) === 480);

  // 重み合計が80%以下の場合は重みどおり配分し、残り（20%以上）は棄権
  // （群馬第5区: 生方秀行・幸福が撤退 → 社民・自民へ）
  const small = engine.simulate(data, { withdrawn: { "gunma-5-2": true } });
  const smallAlloc = small.districtResults
    .find((x) => x.district.districtId === "gunma-5").allocations[0];
  check("自動配分: 重み合計80%以下は重みどおり（合計72.1%・棄権27.9%）",
    smallAlloc.normalized === false &&
    approx(smallAlloc.totalRate, 72.1, 0.1) &&
    approx(smallAlloc.abstainRate, 27.9, 0.1) &&
    approx(smallAlloc.shares.find((a) => a.toId === "gunma-5-3").rate,
      engine.transferRate("hrp", "ldp"), 0.01) &&
    approx(smallAlloc.shares.find((a) => a.toId === "gunma-5-1").rate,
      engine.transferRate("hrp", "sdp"), 0.01));

  // 重み合計60%のケース: 配分合計60%・棄権40%（無所属関与は一律30%×2人）
  const sixty = engine.voteAllocation("ind", [
    { id: "a", party: "dpj" }, { id: "b", party: "ldp" }
  ]);
  check("自動配分: 重み合計60%なら配分60%・棄権40%（重みどおり）",
    sixty.normalized === false && approx(sixty.totalRate, 60, 0.001) &&
    approx(sixty.abstainRate, 40, 0.001) &&
    sixty.allocations.every((a) => approx(a.rate, a.weight, 0.001)));
  // 配分関数の不変条件: どんな相手構成でも合計は80%以下・棄権20%以上
  const synthetic = engine.voteAllocation("dpj", [
    { id: "a", party: "sdp" }, { id: "b", party: "jcp" },
    { id: "c", party: "ldp" }, { id: "d", party: "komei" },
    { id: "e", party: "dpj" }, { id: "f", party: "ind" }
  ]);
  check("自動配分: 合計が80%を超えず棄権20%以上（同政党・無所属混在でも）",
    synthetic.totalRate <= 80.001 && synthetic.abstainRate >= 20 - 0.001 &&
    approx(synthetic.totalRate, 80, 0.001));
  const none = engine.voteAllocation("dpj", []);
  check("自動配分: 配分先がいなければ全て棄権",
    none.totalRate === 0 && none.abstainRate === 100);

  // 手動調整で他候補を0にして一本化できる
  const oneHot = engine.simulate(data, {
    withdrawn: { [fromId]: true },
    voteAllocations: { [fromId]: { manual: true, shares: { "iwate-4-2": 53 } } }
  });
  const oneHotAlloc = oneHot.districtResults
    .find((x) => x.district.districtId === districtId).allocations[0];
  check("手動配分: 社民へ53%に一本化でき、他は0%・棄権47%",
    oneHotAlloc.manual === true &&
    approx(oneHotAlloc.shares.find((a) => a.toId === "iwate-4-2").rate, 53) &&
    oneHotAlloc.shares.filter((a) => a.toId !== "iwate-4-2")
      .every((a) => a.rate === 0) &&
    approx(oneHotAlloc.abstainRate, 47));
  check("手動配分: 一本化で当選者が社民候補になる",
    oneHot.districtResults.find((x) => x.district.districtId === districtId)
      .winner.id === "iwate-4-2");
  // 手動配分は座標を変更しても上書きされない。自動配分は追従する。
  const manualCoord = engine.simulate(data, {
    withdrawn: { [fromId]: true },
    voteAllocations: { [fromId]: { manual: true, shares: { "iwate-4-2": 53 } } },
    partyCoordinates: { sdp: engine.PARTY_COORDINATES.dpj }
  });
  check("手動配分: 座標変更で上書きされない",
    approx(manualCoord.districtResults
      .find((x) => x.district.districtId === districtId)
      .allocations[0].shares.find((a) => a.toId === "iwate-4-2").rate, 53));
  const autoCoord = engine.simulate(data, {
    withdrawn: { [fromId]: true },
    partyCoordinates: { sdp: engine.PARTY_COORDINATES.dpj }
  });
  check("自動配分: 座標変更に追従する（社民の重み85%・配分が増える）",
    autoCoord.districtResults.find((x) => x.district.districtId === districtId)
      .allocations[0].shares.find((a) => a.toId === "iwate-4-2").rate >
      rateOf("iwate-4-2"));
  // 手動配分の合計が100%を超える設定は比例縮小して100%に収める
  const over = engine.voteAllocation("dpj",
    [{ id: "a", party: "sdp" }, { id: "b", party: "ldp" }],
    { manualShares: { a: 80, b: 80 } });
  check("手動配分: 合計100%超は比例縮小される（80+80 → 50+50）",
    approx(over.totalRate, 100, 0.001) &&
    over.allocations.every((a) => approx(a.rate, 50)));
  // 手動配分には上限80%が適用されず、合計100%まで（一本化100%も）可能
  const manualFull = engine.voteAllocation("dpj",
    [{ id: "a", party: "sdp" }, { id: "b", party: "ldp" }],
    { manualShares: { a: 60, b: 40 } });
  check("手動配分: 合計100%まで配分でき棄権0%にできる",
    manualFull.normalized === false &&
    approx(manualFull.totalRate, 100, 0.001) &&
    approx(manualFull.abstainRate, 0, 0.001));
  const manualOneHotFull = engine.simulate(data, {
    withdrawn: { [fromId]: true },
    voteAllocations: { [fromId]: { manual: true, shares: { "iwate-4-2": 100 } } }
  });
  const manualOneHotAlloc = manualOneHotFull.districtResults
    .find((x) => x.district.districtId === districtId).allocations[0];
  check("手動配分: 1人へ100%一本化できる",
    approx(manualOneHotAlloc.shares.find((a) => a.toId === "iwate-4-2").rate, 100) &&
    approx(manualOneHotAlloc.totalRate, 100, 0.001) &&
    approx(manualOneHotAlloc.abstainRate, 0, 0.001));

  // 複数候補の撤退はそれぞれ独立に配分して合算する
  // （岩手第4区: 民主・自民が撤退 → 社民は両方から受け取る）
  const multi = engine.simulate(data, {
    withdrawn: { "iwate-4-1": true, "iwate-4-3": true }
  });
  const multiDr = multi.districtResults.find((x) => x.district.districtId === districtId);
  const sdpIn = multiDr.allocations.reduce((sum, al) => sum +
    al.shares.filter((a) => a.toId === "iwate-4-2")
      .reduce((x, a) => x + a.amount, 0), 0);
  check("複数撤退: それぞれ独立に配分され、配分先で合算される",
    multiDr.allocations.length === 2 &&
    approx(rowOf(multi, districtId, "iwate-4-2").transferIn, sdpIn, 0.01) &&
    sdpIn > 0 && total(multi) === 480);
  check("複数撤退: 撤退候補同士では配分しない",
    multiDr.allocations.every((al) =>
      al.shares.every((a) => a.toId !== "iwate-4-1" && a.toId !== "iwate-4-3")));

  // 配分先が後から不出馬になった場合:
  // 自動配分は残りの候補者で再計算（上限80%適用）、
  // 手動配分は再正規化せず棄権扱い
  const autoRecipientOut = engine.simulate(data, {
    withdrawn: { [fromId]: true, "iwate-4-2": true }
  });
  const autoOutAlloc = autoRecipientOut.districtResults
    .find((x) => x.district.districtId === districtId)
    .allocations.find((al) => al.fromId === fromId);
  check("配分先の不出馬: 自動配分は残り3人で再計算し上限80%（合計80%・棄権20%）",
    autoOutAlloc.shares.length === 3 &&
    autoOutAlloc.totalRate <= 80.001 &&
    approx(autoOutAlloc.totalRate, 80, 0.001) &&
    approx(autoOutAlloc.abstainRate, 20, 0.001) &&
    autoOutAlloc.shares.every((a) => a.toId !== "iwate-4-2"));
  const manualRecipientOut = engine.simulate(data, {
    withdrawn: { [fromId]: true, "iwate-4-2": true },
    voteAllocations: { [fromId]: { manual: true,
      shares: { "iwate-4-2": 53, "iwate-4-3": 20 } } }
  });
  const manualOutAlloc = manualRecipientOut.districtResults
    .find((x) => x.district.districtId === districtId)
    .allocations.find((al) => al.fromId === fromId);
  check("配分先の不出馬: 手動分は再正規化せず棄権（自民20%のまま・棄権80%）",
    approx(manualOutAlloc.shares.find((a) => a.toId === "iwate-4-3").rate, 20) &&
    approx(manualOutAlloc.unappliedManualRate, 53) &&
    approx(manualOutAlloc.abstainRate, 80));

  // 出馬中の候補者からは配分されない
  const stillRunning = engine.simulate(data, {
    voteAllocations: { [fromId]: { manual: true, shares: { "iwate-4-2": 53 } } }
  });
  check("出馬中の候補者からは配分しない",
    stillRunning.districtResults.find((x) => x.district.districtId === districtId)
      .allocations.length === 0 && total(stillRunning) === 480);
}

// 6b. 旧設定（譲る相手指定）の移行: その相手への一本化配分になる
{
  const fromId = "iwate-4-1", districtId = "iwate-4";
  const legacyAuto = engine.simulate(data, {
    withdrawn: { [fromId]: true },
    voteTransfers: { [fromId]: { to: "iwate-4-2", rate: null } }
  });
  const legacyAlloc = legacyAuto.districtResults
    .find((x) => x.district.districtId === districtId).allocations[0];
  check("旧設定移行: 自動移転率のまま社民へ一本化（約48.5%・他0%・棄権51.5%）",
    legacyAlloc.manual === true &&
    approx(legacyAlloc.shares.find((a) => a.toId === "iwate-4-2").rate,
      engine.transferRate("dpj", "sdp"), 0.1) &&
    legacyAlloc.shares.filter((a) => a.toId !== "iwate-4-2")
      .every((a) => a.rate === 0) &&
    approx(legacyAlloc.abstainRate, 51.5, 0.1));
  const legacyManual = engine.simulate(data, {
    withdrawn: { [fromId]: true },
    voteTransfers: { [fromId]: { to: "iwate-4-2", rate: 50 } }
  });
  check("旧設定移行: 手動移転率50%はそのまま一本化配分50%になる",
    approx(legacyManual.districtResults
      .find((x) => x.district.districtId === districtId)
      .allocations[0].shares.find((a) => a.toId === "iwate-4-2").rate, 50));
  check("旧設定移行: migrateLegacyVoteTransfer が一本化配分を返す",
    JSON.stringify(engine.migrateLegacyVoteTransfer(
      { to: "x", rate: 50 }, 48.5)) ===
      '{"manual":true,"shares":{"x":50}}' &&
    JSON.stringify(engine.migrateLegacyVoteTransfer(
      { to: "x", rate: null }, 48.5)) ===
      '{"manual":true,"shares":{"x":48.5}}' &&
    engine.migrateLegacyVoteTransfer(null, 53) === null);
  // 新方式の手動調整があれば旧指定より優先される
  const both = engine.simulate(data, {
    withdrawn: { [fromId]: true },
    voteAllocations: { [fromId]: { manual: true, shares: { "iwate-4-3": 10 } } },
    voteTransfers: { [fromId]: { to: "iwate-4-2", rate: 50 } }
  });
  check("旧設定移行: 新方式の手動調整が旧指定より優先される",
    approx(both.districtResults.find((x) => x.district.districtId === districtId)
      .allocations[0].shares.find((a) => a.toId === "iwate-4-3").rate, 10));
}

// 7. 設定保存（version 12）に新項目が含まれ、旧設定でも壊れない形か（静的確認）
{
  const appJs = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
  const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  check("設定versionが12に上がっている（首班指名の参院議員指名）", /version: 12/.test(appJs));
  check("設定に固定票割合（政党別・諸派党派別・無所属候補者別）等が含まれる",
    appJs.includes("fixedVoteShares: state.fixedVoteShares") &&
    appJs.includes("shohaFixedVoteShares: state.shohaFixedVoteShares") &&
    appJs.includes("indFixedVoteShares: state.indFixedVoteShares") &&
    appJs.includes("partyCoordinates: state.partyCoordinates") &&
    appJs.includes("voteAllocations: state.voteAllocations"));
  check("旧設定（version 6以前）読み込みで初期値を補う処理がある",
    appJs.includes("state.fixedVoteShares = defaultFixedVoteShares()") &&
    appJs.includes("state.shohaFixedVoteShares = defaultShohaFixedVoteShares()") &&
    appJs.includes("state.indFixedVoteShares = {}") &&
    appJs.includes("state.partyCoordinates = defaultPartyCoordinates()") &&
    appJs.includes("state.voteAllocations = {}"));
  check("旧設定（譲る相手指定）を一本化配分へ移行する処理がある",
    appJs.includes("legacyVoteTransfers") &&
    appJs.includes("engine.migrateLegacyVoteTransfer(t, autoRate)") &&
    appJs.includes("その相手への一本化配分"));
  check("配分UI: 配分先ごとのスライダー・合計/棄権表示・自動配分に戻すボタン",
    appJs.includes("data-alloc-to") &&
    appJs.includes("data-alloc-summary") &&
    appJs.includes("棄権・白票") &&
    appJs.includes("自動配分に戻す") &&
    !appJs.includes("data-transfer-to") &&
    !indexHtml.includes("票を譲る相手"));
  check("配分UI: 合計100%を超える設定を制限する処理がある",
    appJs.includes("var maxAllowed = Math.max(0, 100 - others)") &&
    appJs.includes("合計100%まで"));
  check("画面説明: 自動配分の上限80%・再計算の扱いが明記されている",
    indexHtml.includes("残りの候補者全員へ思想座標の近さで自動配分され（合計80%まで）") &&
    indexHtml.includes("最低20%は棄権・白票扱い") &&
    indexHtml.includes("自動配分は残りの候補者で再計算し（上限80%）、手動調整分は再正規化せず棄権扱い") &&
    appJs.includes("自動配分は合計80%まで、残りは棄権・白票") &&
    appJs.includes("自動配分は合計80%までで") &&
    readme.includes("自動配分は合計80%を上限とし、最低20%は棄権・白票"));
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
  check("思想座標4軸の調整UIと暫定評価の明記がある",
    indexHtml.includes('id="ideology-sliders"') &&
    indexHtml.includes("思想座標（暫定評価）") &&
    indexHtml.includes("座標は公約に基づく暫定評価です") &&
    indexHtml.includes("4軸の座標は") &&
    appJs.includes("engine.COORDINATE_AXES.forEach"));
  check("旧設定の座標配列を現行4軸へ変換して読み込む処理がある",
    appJs.includes("engine.normalizeCoordinateOverride(") &&
    appJs.includes("c.partyCoordinates[g], state.partyCoordinates[g], c.version") &&
    appJs.includes("version 7以前（エネルギー軸なし）はエネルギーに初期値を補う") &&
    appJs.includes("state.partyCoordinates = defaultPartyCoordinates()") &&
    readme.includes("座標配列の2番目の要素を除いて"));
  const definition = "絶対に動かない票」ではなく";
  check("固定票の詳しい定義はREADMEにあり、画面は短い一文に留まる",
    readme.includes(definition) && readme.includes("地域/候補者関係・") &&
    indexHtml.includes("初期値は仮定です。自由に変更できます。") &&
    !indexHtml.includes(definition));
}

console.log(ok ? "\n固定票・票の自動配分検証: 全項目OK" : "\n固定票・票の自動配分検証: NGあり");
process.exit(ok ? 0 : 1);
