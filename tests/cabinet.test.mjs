// 内閣布陣の補正と首班指名選挙の検証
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
const hist = engine.cabinetFactors(engine.HISTORICAL_CABINET, data.profiles, data.senateProfiles);
check("史実内閣の補正係数は全政党1.0",
  Object.values(hist.factors).every((f) => Math.abs(f - 1) < 1e-9),
  JSON.stringify(hist.factors));
const ministerFactors = engine.ministerDistrictFactors(engine.HISTORICAL_CABINET, data.profiles, data.senateProfiles);
check("史実閣僚の選挙区補正は1.0",
  Object.values(ministerFactors).every((f) => Math.abs(f - 1) < 1e-9));

// 兼任者は補正計算で1人として数える: 史実内閣に岡田克也の兼任ポストを
// 追加しても、人数・平均能力値・補正係数は変わらない
const extraConcurrent = [
  ...engine.HISTORICAL_CABINET,
  { post: "内閣府特命担当大臣（兼任テスト）", name: "佐藤勉", group: "ldp",
    candidateId: "tochigi-4-1" },
  { post: "内閣府特命担当大臣（兼任テスト2）", name: "野田聖子", group: "ldp",
    candidateId: "gifu-1-2" },
];
const extraFactors = engine.cabinetFactors(extraConcurrent, data.profiles, data.senateProfiles);
check("兼任ポストを追加しても補正は全政党1.0のまま（人数ベース）",
  Object.values(extraFactors.factors).every((f) => Math.abs(f - 1) < 1e-9) &&
  extraFactors.counts.ldp === hist.counts.ldp &&
  extraFactors.counts.komei === hist.counts.komei,
  `(ldp閣僚数=${extraFactors.counts.ldp}人, komei=${extraFactors.counts.komei}人)`);
// 同一人物を何ポストに任命しても、1ポストだけの場合と同じ補正になる
const singlePost = [{ post: "副総理", name: "兼任テスト大臣", group: "dpj", ability: 130 }];
const manyPosts = Array.from({ length: 5 }, (_, i) => ({
  post: `ポスト${i + 1}`, name: "兼任テスト大臣", group: "dpj", ability: 130 }));
check("同一人物の複数ポスト任命は1人分として計算される",
  engine.cabinetFactors(singlePost, data.profiles).factors.dpj ===
  engine.cabinetFactors(manyPosts, data.profiles).factors.dpj &&
  engine.cabinetFactors(manyPosts, data.profiles).counts.dpj === 1);

// 無変更で史実議席を完全再現
const base = engine.simulate(data, { cabinetLineup: engine.HISTORICAL_CABINET });
const expected = { dpj: 308, ldp: 119, komei: 21, jcp: 9, sdp: 7, your: 5,
  pnp: 3, nippon: 1, daichi: 1, hrp: 0, shoha: 0, ind: 6 };
check("史実内閣・無変更で史実議席を完全再現",
  Object.entries(expected).every(([g, n]) => base.tally[g].total === n),
  JSON.stringify(Object.fromEntries(Object.entries(base.tally).map(([g, t]) => [g, t.total]))));

// 兼任ポストを追加しただけでは結果は変わらない
const extraResult = engine.simulate(data, { cabinetLineup: extraConcurrent });
check("兼任ポスト追加のみでは史実議席のまま",
  Object.entries(expected).every(([g, n]) => extraResult.tally[g].total === n),
  JSON.stringify(Object.fromEntries(
    Object.entries(extraResult.tally).map(([g, t]) => [g, t.total]))));

// 布陣を弱くすると自民党の議席が減り、強くすると増える
const weak = engine.HISTORICAL_CABINET.map((m) => ({ ...m, ability: 70, candidateId: undefined }));
const weakResult = engine.simulate(data, { cabinetLineup: weak });
check("弱い布陣で自民党の補正係数が1未満",
  weakResult.cabinetFactors.ldp < 1, `(×${weakResult.cabinetFactors.ldp.toFixed(3)})`);
check("弱い布陣で自民党の議席が減る",
  weakResult.tally.ldp.total < 119, `(119→${weakResult.tally.ldp.total})`);

const strong = engine.HISTORICAL_CABINET.map((m) => ({ ...m, ability: 145 }));
const strongResult = engine.simulate(data, { cabinetLineup: strong });
check("強い布陣で自民党の補正係数が1超",
  strongResult.cabinetFactors.ldp > 1, `(×${strongResult.cabinetFactors.ldp.toFixed(3)})`);
check("強い布陣で自民党の議席が増える",
  strongResult.tally.ldp.total > 119, `(119→${strongResult.tally.ldp.total})`);

// 閣僚1人の交代でも結果が動く（佐藤勉の担当2ポストとも能力の低い新人へ）
const oneWeak = engine.HISTORICAL_CABINET.map((m) =>
  m.name === "佐藤勉"
    ? { ...m, name: "新人", candidateId: undefined, ability: 70 } : m);
const oneWeakResult = engine.simulate(data, { cabinetLineup: oneWeak });
check("閣僚1人の交代でも議席が動く",
  oneWeakResult.tally.ldp.total !== 119, `(119→${oneWeakResult.tally.ldp.total})`);

// 他党の閣僚を加えるとその政党に補正が掛かる
const ldpCabinet = engine.HISTORICAL_CABINET.map((m) => ({ ...m, group: "dpj", ability: 130 }));
const ldpResult = engine.simulate(data, { cabinetLineup: ldpCabinet });
check("民主党中心の布陣で民主党にプラス補正",
  ldpResult.cabinetFactors.dpj > 1 && ldpResult.tally.dpj.total > 308,
  `(×${ldpResult.cabinetFactors.dpj.toFixed(3)}, 308→${ldpResult.tally.dpj.total})`);

// 首班指名: 史実議席で各党が自党候補へ投票すると鳩山由紀夫が過半数で勝つ
const houseTally = Object.fromEntries(
  Object.entries(base.tally).map(([g, t]) => [g, t.total]));
const senateTally = {};
for (const g of engine.DISPLAY_GROUPS) senateTally[g.id] = 0;
const MEMBER_GROUP = { "自由民主党": "ldp", "民主党": "dpj",
  "公明党": "komei", "社会民主党": "sdp", "日本共産党": "jcp",
  "国民新党": "pnp", "新党日本": "nippon", "新党大地": "daichi",
  "改革クラブ": "shoha", "沖縄社会大衆党": "sdp", "無所属": "ind" };
for (const m of data.senateMembers) {
  const gid = MEMBER_GROUP[m.party];
  if (gid) senateTally[gid]++;
}
const votes = { dpj: "鳩山由紀夫", ldp: "麻生太郎", komei: "太田昭宏",
  jcp: "志位和夫", sdp: "福島瑞穂", your: "渡辺喜美", pnp: "亀井静香",
  nippon: "田中康夫", daichi: "鈴木宗男", ind: "平沼赳夫" };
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

// 能力値分布: 解散前衆参719人で平均約100・標準偏差約15
const abilities = [
  ...data.houseMembers.map((m) =>
    engine.memberAbility(m, data.profiles[m.candidateId2009], "house")),
  ...data.senateMembers.map((m) =>
    engine.memberAbility(m, data.senateProfiles[m.id], "senate")),
];
// 参院プロフィールの充足率
const senateProfiles = Object.values(data.senateProfiles || {});
check("参院プロフィール241人分（略歴215人、読み190人、学歴188人、当選回数205人）",
  senateProfiles.length === 241 &&
  senateProfiles.filter((p) => p.career).length === 215 &&
  senateProfiles.filter((p) => p.reading).length === 190 &&
  senateProfiles.filter((p) => p.education).length === 188 &&
  senateProfiles.filter((p) => typeof p.senateWins === "number").length === 205,
  `(n=${senateProfiles.length})`);
const mean = abilities.reduce((a, b) => a + b, 0) / abilities.length;
const sd = Math.sqrt(abilities.reduce((a, b) => a + (b - mean) ** 2, 0) / abilities.length);
check("能力値分布: 719人・平均約100・標準偏差約15",
  abilities.length === 719 && Math.abs(mean - 100) < 0.5 && Math.abs(sd - 15) < 0.5,
  `(n=${abilities.length}, 平均=${mean.toFixed(2)}, SD=${sd.toFixed(2)}, ` +
  `範囲=${Math.min(...abilities).toFixed(0)}〜${Math.max(...abilities).toFixed(0)})`);

// 首班指名グラフ用 breakdown: 票数合計が衆480・参241と一致
function breakdownTotal(bd) {
  return Object.values(bd || {}).reduce((a, r) => a + r.total, 0);
}
function breakdownPartyTotal(bd) {
  return Object.values(bd || {}).reduce(
    (a, r) => a + Object.values(r.byParty).reduce((x, y) => x + y, 0), 0);
}
check("首班指名 breakdown 合計: 衆480・参241",
  breakdownTotal(pm.house.breakdown1) === 480 &&
  breakdownPartyTotal(pm.house.breakdown1) === 480 &&
  breakdownTotal(pm.senate.breakdown1) === 241 &&
  breakdownPartyTotal(pm.senate.breakdown1) === 241,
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
