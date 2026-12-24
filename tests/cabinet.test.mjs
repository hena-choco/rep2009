// 内閣布陣（選挙結果に影響しない）・特性タグ・構成サマリーと首班指名選挙の検証
// 実行: node tests/cabinet.test.mjs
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
function check(label, cond, detail = "") {
  console.log(`${label}: ${cond ? "OK" : "NG"} ${detail}`);
  if (!cond) ok = false;
}

// 政党カラー・表示名
const expectedColors = {
  dpj: "#BC3533", ldp: "#357945", komei: "#F06292", jcp: "#7957DA",
  sdp: "#4FC3F7", your: "#4598DA", pnp: "#FFA500", nippon: "#EA392D",
  daichi: "#2E7D32", hrp: "#479CD6", shoha: "#757575", ind: "#BDBDBD",
};
check("政党カラー統一",
  engine.DISPLAY_GROUPS.every((g) => g.color === expectedColors[g.id]));
check("政党カラー背景の文字色は全て白",
  engine.DISPLAY_GROUPS.every((g) => g.text === "#fff"));
check("新党日本・幸福実現党の表示名",
  engine.DISPLAY_GROUPS.find((g) => g.id === "nippon").name === "新党日本" &&
  engine.DISPLAY_GROUPS.find((g) => g.id === "hrp").name === "幸福実現党");

// 史実内閣がデフォルトで、補正は全政党ちょうど1.0
// 兼務ポストは1ポスト1行に分割され、全29ポストを18人が兼任する
check("史実内閣は29ポスト・18人",
  engine.HISTORICAL_CABINET.length === 29 &&
  engine.HISTORICAL_MINISTER_COUNT === 18 &&
  engine.uniqueMinisters(engine.HISTORICAL_CABINET).length === 18,
  `(${engine.HISTORICAL_CABINET.length}ポスト・${engine.HISTORICAL_MINISTER_COUNT}人)`);
const postCountByName = {};
for (const e of engine.HISTORICAL_CABINET) {
  postCountByName[e.name] = (postCountByName[e.name] || 0) + 1;
}
check("史実内閣の兼任者（佐藤2・与謝野2・河村2・林幹雄3・甘利3・野田聖子4・小渕2）",
  postCountByName["佐藤勉"] === 2 && postCountByName["与謝野馨"] === 2 &&
  postCountByName["河村建夫"] === 2 && postCountByName["林幹雄"] === 3 &&
  postCountByName["甘利明"] === 3 && postCountByName["野田聖子"] === 4 &&
  postCountByName["小渕優子"] === 2 &&
  Object.values(postCountByName).filter((n) => n > 1).length === 7,
  JSON.stringify(Object.fromEntries(
    Object.entries(postCountByName).filter(([, n]) => n > 1))));
check("分割後のポスト名に結合表記（・）が残っていない",
  engine.HISTORICAL_CABINET.every((e) => !e.post.includes("・")),
  engine.HISTORICAL_CABINET.map((e) => e.post).join(" / "));

// 旧形式の結合ポストは兼任形式へ展開できる（担当者を保持）
const expandedOld = engine.expandCabinetPosts([
  { post: "副総理・内閣府特命担当大臣（行政刷新）", name: "岡田克也", group: "dpj" },
  { post: "総務大臣・内閣府特命担当大臣（沖縄及び北方対策）国家公安委員会委員長・内閣府特命担当大臣（消費者）",
    name: "小平忠正", group: "dpj" },
  { post: "内閣府特命担当大臣（金融・新しい公共・少子化対策・男女共同参画）",
    member: "中塚一宏" },
  { post: "内閣府特命担当大臣（経済財政政策・科学技術政策）・国家戦略担当大臣",
    name: "前原誠司", group: "dpj" },
  { post: "内閣府特命担当大臣（防災）・郵政民営化担当大臣", name: "下地幹郎", group: "pnp" },
]);
check("旧形式の結合ポストを分割展開できる",
  expandedOld.length === 2 + 4 + 4 + 3 + 2 &&
  expandedOld.filter((e) => e.name === "岡田克也").length === 2 &&
  expandedOld.filter((e) => e.name === "小平忠正").length === 4 &&
  expandedOld.filter((e) => e.member === "中塚一宏").length === 4 &&
  expandedOld.every((e) => !e.post.includes("・")),
  expandedOld.map((e) => `${e.post}:${e.name || e.member}`).join(" / "));
// 能力値・内閣補正は廃止されている
check("能力値・内閣補正のAPIが存在しない",
  engine.candidateAbility === undefined &&
  engine.memberAbility === undefined &&
  engine.ministerAbility === undefined &&
  engine.cabinetFactors === undefined &&
  engine.ministerDistrictFactors === undefined);

// 無変更で史実議席を完全再現
const base = engine.simulate(data, { cabinetLineup: engine.HISTORICAL_CABINET });
const expected = { dpj: 308, ldp: 119, komei: 21, jcp: 9, sdp: 7, your: 5,
  pnp: 3, nippon: 1, daichi: 1, hrp: 0, shoha: 0, ind: 6 };
check("史実内閣・無変更で史実議席を完全再現",
  Object.entries(expected).every(([g, n]) => base.tally[g].total === n),
  JSON.stringify(Object.fromEntries(Object.entries(base.tally).map(([g, t]) => [g, t.total]))));

// 布陣を変更しても議席は変わらない（内閣補正の廃止）。
// 旧形式設定に残る ability 項目があっても結果に影響しない
const extraConcurrent = [
  ...engine.HISTORICAL_CABINET,
  { post: "内閣府特命担当大臣（兼任テスト）", name: "佐藤勉", group: "ldp",
    candidateId: "tochigi-4-1" },
  { post: "内閣府特命担当大臣（兼任テスト2）", name: "野田聖子", group: "ldp",
    candidateId: "gifu-1-2" },
];
const extraResult = engine.simulate(data, { cabinetLineup: extraConcurrent });
check("兼任ポスト追加のみでは史実議席のまま",
  Object.entries(expected).every(([g, n]) => extraResult.tally[g].total === n),
  JSON.stringify(Object.fromEntries(
    Object.entries(extraResult.tally).map(([g, t]) => [g, t.total]))));
const changedLineups = [
  // 全閣僚を新人・他党に差し替え、旧形式の ability 項目も付ける
  engine.HISTORICAL_CABINET.map((m) => ({ ...m, name: "新人", group: "dpj", ability: 200 })),
  engine.HISTORICAL_CABINET.map((m) => ({ ...m, ability: 50 })),
  [], // 空の布陣
  [{ post: "内閣総理大臣", name: "鳩山由紀夫", group: "dpj", ability: 999 }],
];
check("布陣変更で議席が変わらない",
  changedLineups.every((lineup) => {
    const r = engine.simulate(data, { cabinetLineup: lineup });
    return Object.entries(expected).every(([g, n]) => r.tally[g].total === n) &&
      r.cabinetFactors === undefined;
  }));
check("布陣変更で候補者得票率も変わらない",
  changedLineups.every((lineup) => {
    const r = engine.simulate(data, { cabinetLineup: lineup });
    return Object.keys(base.candResult).every((id) =>
      Math.abs(r.candResult[id].share - base.candResult[id].share) < 1e-9);
  }));

// 特性タグ: 与謝野馨には閣僚経験・党役員経験・財務分野・経産分野が付く
const yosanoTraits = engine.extractTraits(data.profiles["tokyo-1-2"]);
check("与謝野馨に閣僚経験等のタグが付く",
  ["cabinet", "partyExec", "finance", "industry"]
    .every((id) => yosanoTraits.includes(id)),
  yosanoTraits.map((id) => engine.TRAIT_LABEL[id]).join("・"));
// 「党次の内閣○○相」は閣僚経験に数えない
check("次の内閣の大臣は閣僚経験に数えない",
  !engine.extractTraits({ career: "党次の内閣財務相〈元〉県議" }).includes("cabinet") &&
  engine.extractTraits({ career: "党次の内閣財務相〈元〉県議" }).includes("finance"));
// 略歴未収録の人にはタグを付けない
check("略歴未収録ではタグなし",
  engine.extractTraits(null).length === 0 &&
  engine.extractTraits({ career: null }).length === 0 &&
  engine.extractTraits({}).length === 0);
// 解散前衆参719人のタグ付与人数（略歴から判定できる範囲）
const poolProfiles = [
  ...data.houseMembers.map((m) => data.profiles[m.candidateId2009]),
  ...data.senateMembers.map((m) => data.senateProfiles[m.id]),
];
const traitCounts = {};
let taggedCount = 0;
for (const profile of poolProfiles) {
  const traits = engine.extractTraits(profile);
  if (traits.length) taggedCount++;
  for (const id of traits) traitCounts[id] = (traitCounts[id] || 0) + 1;
}
check("特性タグ付与人数（719人中597人に1つ以上）",
  poolProfiles.length === 719 && taggedCount === 597 &&
  traitCounts.cabinet === 112 && traitCounts.partyExec === 165 &&
  traitCounts.localChief === 15 && traitCounts.bureaucrat === 69 &&
  traitCounts.private === 238 && traitCounts.finance === 54,
  JSON.stringify(Object.fromEntries(
    engine.TRAIT_DEFS.map((t) => [t.label, traitCounts[t.id] || 0]))));

// 女性判定: 解散前衆院44人・参院43人・2009年当選者54人
check("女性議員数（衆院44人・参院43人）",
  data.houseMembers.filter((m) => m.female).length === 44 &&
  data.senateMembers.filter((m) => m.female).length === 43);
const winnerIds = new Set();
base.districtResults.forEach((dr) => winnerIds.add(dr.winner.id));
Object.keys(base.prWinners).forEach((id) => winnerIds.add(id));
check("2009年当選者の女性54人（全員判定可能）",
  winnerIds.size === 480 &&
  [...winnerIds].filter((id) => data.profiles[id].female === true).length === 54 &&
  [...winnerIds].every((id) => typeof data.profiles[id].female === "boolean"));

// 政策スタンス: 2009年の質問項目そのまま・無回答は「－」・全問無回答はnull
check("政策質問は2009年の5項目",
  engine.POLICY_QUESTIONS_2009.length === 5 &&
  engine.POLICY_QUESTIONS_2009[0].includes("憲法を改正すべきだ") &&
  engine.POLICY_QUESTIONS_2009[4].includes("日米同盟"));
const policyProfiles = Object.values(data.profiles);
check("政策スタンス収録1,280人・全問無回答94人",
  policyProfiles.filter((p) => p.policy).length === 1280 &&
  policyProfiles.filter((p) => p.policy === null).length === 94 &&
  policyProfiles.every((p) => !p.policy || p.policy.length === 5));

// 内閣構成サマリー: 史実内閣は18人・29ポスト・参院3人・女性2人・平均年齢58.7歳
const historicalNames = new Set(engine.HISTORICAL_CABINET.map((e) => e.name));
function cabinetExperienceOf(profile, name) {
  if (engine.extractTraits(profile).includes("cabinet") ||
      historicalNames.has(name)) return true;
  return profile && profile.career ? false : null;
}
const peopleByName = {};
for (const m of data.houseMembers) {
  const profile = data.profiles[m.candidateId2009];
  peopleByName[m.name] = {
    age: profile ? profile.age : null, house: "衆", female: m.female,
    cabinetExperience: cabinetExperienceOf(profile, m.name),
  };
}
for (const m of data.senateMembers) {
  const profile = data.senateProfiles[m.id];
  peopleByName[m.name] = {
    age: profile && typeof profile.ageAtElection === "number"
      ? profile.ageAtElection + (2009 - profile.electionYear) : null,
    house: "参", female: m.female,
    cabinetExperience: cabinetExperienceOf(profile, m.name),
  };
}
const histSummary = engine.cabinetSummary(engine.HISTORICAL_CABINET, peopleByName);
check("史実内閣の構成サマリー（18人・29ポスト・参院3人・女性2人）",
  histSummary.count === 18 && histSummary.posts === 29 &&
  histSummary.senate === 3 && histSummary.house === 15 &&
  histSummary.female === 2 && histSummary.knownFemale === 18 &&
  histSummary.cabinetExperienced === 18 && histSummary.firstTime === 0 &&
  Math.abs(histSummary.averageAge - 58.6667) < 0.01 &&
  histSummary.byGroup.ldp === 17 && histSummary.byGroup.komei === 1,
  JSON.stringify(histSummary));
// 兼任者は1人として数え、判定できない項目は集計から除く
const syntheticSummary = engine.cabinetSummary(
  [{ post: "内閣総理大臣", member: "A", group: "dpj" },
   { post: "副総理", member: "A", group: "dpj" },
   { post: "財務大臣", member: "B", group: "dpj" },
   { post: "外務大臣", member: "C", group: "sdp" },
   { post: "防衛大臣", member: "" }],
  { A: { age: 60, house: "衆", female: false, cabinetExperience: true },
    B: { age: 40, house: "参", female: true, cabinetExperience: false },
    C: { age: null, house: "衆", female: null, cabinetExperience: null } });
check("構成サマリーの人数計算（兼任1人・判定不能を除外）",
  syntheticSummary.count === 3 && syntheticSummary.posts === 4 &&
  syntheticSummary.averageAge === 50 && syntheticSummary.knownAge === 2 &&
  syntheticSummary.cabinetExperienced === 1 &&
  syntheticSummary.firstTime === 1 &&
  syntheticSummary.knownCabinetExperience === 2 &&
  syntheticSummary.senate === 1 && syntheticSummary.female === 1 &&
  syntheticSummary.knownFemale === 2 &&
  syntheticSummary.byGroup.dpj === 2 && syntheticSummary.byGroup.sdp === 1,
  JSON.stringify(syntheticSummary));

// 首班指名: 史実議席で各党が自党候補へ投票すると鳩山由紀夫が過半数で勝つ
const houseTally = Object.fromEntries(
  Object.entries(base.tally).map(([g, t]) => [g, t.total]));
const MEMBER_GROUP = { "自由民主党": "ldp", "民主党": "dpj",
  "公明党": "komei", "社会民主党": "sdp", "日本共産党": "jcp",
  "国民新党": "pnp", "新党日本": "nippon", "新党大地": "daichi",
  "改革クラブ": "shoha", "沖縄社会大衆党": "sdp", "無所属": "ind" };
// 参院集計は衆院へ立候補している参院議員3人を除く（実数238人）
const senateTally = {};
for (const g of engine.DISPLAY_GROUPS) senateTally[g.id] = 0;
Object.assign(senateTally, engine.senateTally(data.senateMembers,
  data.senateHouseCandidates, {}, MEMBER_GROUP));
// 党首デフォルト（公明は代表・太田昭宏の落選により後任の山口那津男、
// 社民は参院議員の福島瑞穂、諸派は改革クラブ代表・渡辺秀央）
const votes = { dpj: "鳩山由紀夫", ldp: "麻生太郎", komei: "山口那津男",
  jcp: "志位和夫", sdp: "福島瑞穂", your: "渡辺喜美", pnp: "亀井静香",
  nippon: "田中康夫", daichi: "鈴木宗男", shoha: "渡辺秀央", ind: "平沼赳夫" };
const pm = engine.pmElection(houseTally, senateTally, votes, {});
check("首班指名: 鳩山由紀夫が衆議院で過半数（308票）",
  pm.winner === "鳩山由紀夫" && pm.house.round1["鳩山由紀夫"] === 308 &&
  pm.house.decisiveRound === 1,
  JSON.stringify(pm.house.round1));
check("組閣の母体は勝者を指名した政党のみ",
  JSON.stringify(pm.nominatingParties) === JSON.stringify(["dpj"]),
  JSON.stringify(pm.nominatingParties));

// 投票先変更: 公明党が鳩山由紀夫へ投票すると母体に公明党が加わる
const pm2 = engine.pmElection(houseTally, senateTally,
  { ...votes, komei: "鳩山由紀夫" }, {});
check("投票先変更で組閣の母体が変わる",
  pm2.house.round1["鳩山由紀夫"] === 329 &&
  pm2.nominatingParties.includes("dpj") && pm2.nominatingParties.includes("komei"),
  JSON.stringify(pm2.nominatingParties));

// 連立デフォルト: 社民党・国民新党は鳩山由紀夫を指名し、民主＋社民＋国民新が組閣母体
check("首班指名デフォルト: 社民・国民新は鳩山由紀夫を指名",
  engine.PM_COALITION_DEFAULTS.sdp === "鳩山由紀夫" &&
  engine.PM_COALITION_DEFAULTS.pnp === "鳩山由紀夫",
  JSON.stringify(engine.PM_COALITION_DEFAULTS));
const pmCoalition = engine.pmElection(houseTally, senateTally,
  { ...votes, ...engine.PM_COALITION_DEFAULTS }, {});
check("連立指名: 鳩山由紀夫318票・組閣母体は民主＋社民＋国民新",
  pmCoalition.winner === "鳩山由紀夫" &&
  pmCoalition.house.round1["鳩山由紀夫"] === 318 &&
  ["dpj", "sdp", "pnp"].every((g) => pmCoalition.nominatingParties.includes(g)),
  JSON.stringify(pmCoalition.nominatingParties));

// 決選投票: 過半数に届かない場合は上位2名で相対多数
const pm3 = engine.pmElection(
  { ldp: 200, dpj: 150, your: 130 }, { ldp: 80, dpj: 90, your: 71 },
  { ldp: "候補A", dpj: "候補B", your: "候補C" },
  { your: "候補B" });
check("決選投票で相対多数の候補が勝つ",
  pm3.house.decisiveRound === 2 && pm3.winner === "候補B" &&
  pm3.house.runoff["候補B"] === 280,
  JSON.stringify(pm3.house));
check("決選投票で勝者を指名した政党が組閣の母体",
  pm3.nominatingParties.includes("dpj") && pm3.nominatingParties.includes("your") &&
  !pm3.nominatingParties.includes("ldp"),
  JSON.stringify(pm3.nominatingParties));

// 参院プロフィールの充足率
const senateProfiles = Object.values(data.senateProfiles || {});
check("参院プロフィール241人分（略歴215人、読み190人、学歴188人、当選回数205人）",
  senateProfiles.length === 241 &&
  senateProfiles.filter((p) => p.career).length === 215 &&
  senateProfiles.filter((p) => p.reading).length === 190 &&
  senateProfiles.filter((p) => p.education).length === 188 &&
  senateProfiles.filter((p) => typeof p.senateWins === "number").length === 205,
  `(n=${senateProfiles.length})`);

// 首班指名グラフ用 breakdown: 票数合計が衆480・参238と一致
// （参院は衆院立候補の3人を除く実数238人）
function breakdownTotal(bd) {
  return Object.values(bd || {}).reduce((a, r) => a + r.total, 0);
}
function breakdownPartyTotal(bd) {
  return Object.values(bd || {}).reduce(
    (a, r) => a + Object.values(r.byParty).reduce((x, y) => x + y, 0), 0);
}
check("首班指名 breakdown 合計: 衆480・参238",
  breakdownTotal(pm.house.breakdown1) === 480 &&
  breakdownPartyTotal(pm.house.breakdown1) === 480 &&
  breakdownTotal(pm.senate.breakdown1) === 238 &&
  breakdownPartyTotal(pm.senate.breakdown1) === 238 &&
  `(衆=${breakdownTotal(pm.house.breakdown1)}, 参=${breakdownTotal(pm.senate.breakdown1)})`);
check("首班指名 breakdown: 鳩山由紀夫308票は民主党票のみ",
  pm.house.breakdown1["鳩山由紀夫"].total === 308 &&
  pm.house.breakdown1["鳩山由紀夫"].byParty.dpj === 308);
check("決選投票 breakdown 合計も衆480・参241",
  breakdownTotal(pm3.house.runoffBreakdown) === 480 &&
  breakdownTotal(pm3.senate.runoffBreakdown) === 241,
  `(衆=${breakdownTotal(pm3.house.runoffBreakdown)}, 参=${breakdownTotal(pm3.senate.runoffBreakdown)})`);


// 建制順: 兼任ポストが担当者ごとに固まらず、建制順の位置に分散する
const sortedPosts = engine.sortCabinetPosts(engine.HISTORICAL_CABINET).map((e) => e.post);
const ranks = sortedPosts.map((post) => engine.cabinetPostRank(post));
check("建制順ソート: ランクが単調非減少",
  ranks.every((r, i) => i === 0 || ranks[i - 1] <= r), sortedPosts.join(" / "));
check("建制順: 総理→総務→法務→外務→財務→文部科学の順（副総理なし）",
  sortedPosts.slice(0, 6).join(",") ===
  "内閣総理大臣,総務大臣,法務大臣,外務大臣,財務大臣,文部科学大臣",
  sortedPosts.slice(0, 6).join(","));
check("建制順: 特命担当大臣は国家公安委員会委員長の後、その他の担当大臣は最後",
  sortedPosts.indexOf("国家公安委員会委員長") <
    sortedPosts.findIndex((post) => post.startsWith("内閣府特命担当大臣")) &&
  sortedPosts.findIndex((post) => post.startsWith("内閣府特命担当大臣")) <
    sortedPosts.findIndex((post) => engine.cabinetPostRank(post) === 50));
// 追加ポストも建制順の位置へ入る
const withAdded = engine.sortCabinetPosts(
  engine.formationDefaultCabinet().concat([
    { post: "内閣府特命担当大臣（防災）", member: "" },
    { post: "国家公安委員会委員長", member: "" },
    { post: "○○担当大臣", member: "" },
  ])).map((e) => e.post);
check("追加ポストの建制順挿入（公安→特命→その他担当）",
  withAdded.indexOf("内閣官房長官") < withAdded.indexOf("国家公安委員会委員長") &&
  withAdded.indexOf("国家公安委員会委員長") <
    withAdded.indexOf("内閣府特命担当大臣（防災）") &&
  withAdded[withAdded.length - 1] === "○○担当大臣", withAdded.join(" / "));
// 組閣の初期ポストは基本14ポストのみ（2009年は復興大臣なし）
const formationDefault = engine.formationDefaultCabinet();
check("組閣初期ポストは基本14ポストのみ（公安・特命・その他担当なし）",
  formationDefault.length === 14 &&
  formationDefault[0].post === "内閣総理大臣" &&
  formationDefault.every((e) => e.post !== "国家公安委員会委員長" &&
    !e.post.startsWith("内閣府特命担当大臣") &&
    engine.cabinetPostRank(e.post) <= 31),
  formationDefault.map((e) => e.post).join(" / "));

console.log(ok ? "\n内閣・首班指名検証: 全項目OK" : "\n内閣・首班指名検証: NGあり");
process.exit(ok ? 0 : 1);
