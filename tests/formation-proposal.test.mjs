// 組閣デフォルト配置（案B: 解散前内閣の引き継ぎ＋専門タグ自動提案）の検証
// 実行: node tests/formation-proposal.test.mjs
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

// app.js と同じ形の組閣母体プール（当選衆院議員＋参院議員。衆院へ
// 転じた3人の参院側レコードは除く）を組み立てる
const historicalNames = new Set(engine.HISTORICAL_CABINET.map((e) => e.name));
function personTraits(profile, name) {
  const traits = engine.extractTraits(profile);
  if (historicalNames.has(name) && !traits.includes("cabinet")) {
    return ["cabinet", ...traits];
  }
  return traits;
}
function cabinetExperienceOf(profile, name) {
  if (personTraits(profile, name).includes("cabinet")) return true;
  return profile && profile.career ? false : null;
}
const MEMBER_GROUP = { "自由民主党": "ldp", "民主党": "dpj",
  "公明党": "komei", "社会民主党": "sdp", "日本共産党": "jcp",
  "国民新党": "pnp", "新党日本": "nippon", "新党大地": "daichi",
  "改革クラブ": "shoha", "沖縄社会大衆党": "sdp", "無所属": "ind" };
const result = engine.simulate(data, {});
function buildPool(groups) {
  const pool = [], seen = new Set();
  const add = (id, name, party) => {
    if (seen.has(id)) return;
    seen.add(id);
    const profile = data.profiles[id];
    pool.push({ name, house: "衆", group: engine.PARTY_TO_GROUP[party],
      candidateId: id,
      reading: profile && profile.reading,
      wins: profile ? profile.houseWins : null,
      traits: personTraits(profile, name),
      cabinetExperience: cabinetExperienceOf(profile, name) });
  };
  result.districtResults.forEach((dr) => add(dr.winner.id, dr.winner.name, dr.winner.party));
  Object.entries(result.prWinners).forEach(([id, w]) => add(id, w.entry.name, w.party));
  const excludedSenateIds = engine.excludedSenateIds(
    data.senateHouseCandidates, {});
  for (const m of data.senateMembers) {
    if (excludedSenateIds[m.id]) continue;
    const profile = data.senateProfiles[m.id];
    pool.push({ name: m.name, house: "参", group: MEMBER_GROUP[m.party],
      senateId: m.id,
      reading: profile && profile.reading,
      wins: profile && typeof profile.senateWins === "number" ? profile.senateWins : null,
      traits: personTraits(profile, m.name),
      cabinetExperience: cabinetExperienceOf(profile, m.name) });
  }
  return pool.filter((m) => groups.includes(m.group));
}
function countBySource(rows) {
  const counts = { winner: 0, reappointed: 0, proposed: 0, manual: 0, blank: 0 };
  for (const row of rows) counts[row.member ? (row.source || "manual") : "blank"]++;
  return counts;
}
const byPost = (rows) => Object.fromEntries(rows.map((r) => [r.post, r]));

// 無変更時の史実議席（総480）
check("無変更で史実議席・総480",
  Object.values(result.tally).reduce((a, t) => a + t.total, 0) === 480 &&
  result.tally.dpj.total === 308 && result.tally.ldp.total === 119);

// 1. 史実シナリオ（勝者・鳩山由紀夫、母体は民主＋社民＋国民新、
//    解散前内閣は麻生内閣）: 麻生内閣閣僚は全員母体外のため再任0、
//    首相1・自動提案13・空欄0
const poolHist = buildPool(["dpj", "sdp", "pnp"]);
const rowsHist = engine.proposeFormationCabinet({
  winner: "鳩山由紀夫", preCabinet: engine.HISTORICAL_CABINET, pool: poolHist,
  senateHouseCandidates: data.senateHouseCandidates });
const countsHist = countBySource(rowsHist);
check("史実シナリオ: 基本14ポスト・首相は勝者",
  rowsHist.length === 14 &&
  byPost(rowsHist)["内閣総理大臣"].member === "鳩山由紀夫" &&
  byPost(rowsHist)["内閣総理大臣"].source === "winner",
  rowsHist.map((r) => `${r.post}:${r.member}`).join(" / "));
check("史実シナリオ: 再任0・自動提案13・空欄0（麻生内閣は母体外）",
  countsHist.winner === 1 && countsHist.reappointed === 0 &&
  countsHist.proposed === 13 && countsHist.blank === 0,
  JSON.stringify(countsHist));
check("史実シナリオ: 全員が母体内・重複配置なし・根拠表示あり",
  rowsHist.every((r) => poolHist.some((m) => m.name === r.member)) &&
  new Set(rowsHist.map((r) => r.member)).size === 14 &&
  rowsHist.every((r) => r.reason.length > 0));
check("史実シナリオ: 専門タグ一致の提案（財務・藤井裕久／国交・亀井静香）",
  byPost(rowsHist)["財務大臣"].member === "藤井裕久" &&
  byPost(rowsHist)["財務大臣"].reason === "自動提案：財務分野タグ＋閣僚経験" &&
  byPost(rowsHist)["国土交通大臣"].member === "亀井静香" &&
  byPost(rowsHist)["国土交通大臣"].reason === "自動提案：国交分野タグ＋閣僚経験");
check("史実シナリオ: 閣僚経験者がいない分野は専門タグのみで提案（厚労・防衛）",
  byPost(rowsHist)["厚生労働大臣"].reason === "自動提案：厚労分野タグ" &&
  byPost(rowsHist)["防衛大臣"].reason === "自動提案：防衛分野タグ",
  `${byPost(rowsHist)["厚生労働大臣"].member} / ${byPost(rowsHist)["防衛大臣"].member}`);

// 2. 再任シナリオ（勝者・麻生太郎、母体は自民＋公明）:
//    解散前内閣の基本ポスト12が同じポストへ再任、副総理のみ自動提案
const poolLdp = buildPool(["ldp", "komei"]);
const rowsLdp = engine.proposeFormationCabinet({
  winner: "麻生太郎", preCabinet: engine.HISTORICAL_CABINET, pool: poolLdp,
  senateHouseCandidates: data.senateHouseCandidates });
const countsLdp = countBySource(rowsLdp);
check("再任シナリオ: 首相1・再任12・自動提案1（副総理）・空欄0",
  countsLdp.winner === 1 && countsLdp.reappointed === 12 &&
  countsLdp.proposed === 1 && countsLdp.blank === 0 &&
  byPost(rowsLdp)["副総理"].source === "proposed",
  JSON.stringify(countsLdp) + " " +
  rowsLdp.map((r) => `${r.post}:${r.member}(${r.source})`).join(" / "));
check("再任シナリオ: 同じポストへ再任（総務・佐藤勉／外務・中曽根弘文／環境・斉藤鉄夫）",
  byPost(rowsLdp)["総務大臣"].member === "佐藤勉" &&
  byPost(rowsLdp)["外務大臣"].member === "中曽根弘文" &&
  byPost(rowsLdp)["環境大臣"].member === "斉藤鉄夫" &&
  rowsLdp.filter((r) => r.source === "reappointed")
    .every((r) => r.reason === "再任（解散前内閣から引き継ぎ）"));

// 3. 落選・母体外の閣僚は置かれない
const poolWithoutMori = poolLdp.filter((m) => m.name !== "森英介");
const rowsNoMori = engine.proposeFormationCabinet({
  winner: "麻生太郎", preCabinet: engine.HISTORICAL_CABINET, pool: poolWithoutMori });
check("落選閣僚は再任されず、空きには自動提案が入る",
  !rowsNoMori.some((r) => r.member === "森英介") &&
  byPost(rowsNoMori)["法務大臣"].source === "proposed" &&
  byPost(rowsNoMori)["法務大臣"].member.length > 0,
  `法務大臣:${byPost(rowsNoMori)["法務大臣"].member}`);
check("母体外の閣僚は再任されない（史実シナリオで麻生内閣閣僚が誰もいない）",
  rowsHist.every((r) => !historicalNames.has(r.member)));

// 4. 兼任の引き継ぎと勝者の扱い（合成ケース）
const syntheticPool = [
  { name: "勝者", house: "衆", group: "dpj", wins: 5, traits: ["cabinet", "finance"] },
  { name: "兼任者", house: "衆", group: "dpj", wins: 4, traits: ["cabinet"] },
  { name: "財務専門", house: "衆", group: "dpj", wins: 1, traits: ["finance"] },
  { name: "財務経験者", house: "衆", group: "dpj", wins: 2, traits: ["cabinet", "finance"] },
];
const rowsSynthetic = engine.proposeFormationCabinet({
  winner: "勝者",
  preCabinet: [
    { post: "財務大臣", name: "勝者", group: "dpj" },
    { post: "総務大臣", name: "兼任者", group: "dpj" },
    { post: "法務大臣", name: "兼任者", group: "dpj" },
  ],
  pool: syntheticPool });
check("兼任は再任として引き継がれる（総務・法務とも兼任者）",
  byPost(rowsSynthetic)["総務大臣"].member === "兼任者" &&
  byPost(rowsSynthetic)["法務大臣"].member === "兼任者" &&
  byPost(rowsSynthetic)["総務大臣"].source === "reappointed");
check("勝者は首相ポストのみ（解散前内閣の財務大臣は引き継がない）",
  rowsSynthetic.filter((r) => r.member === "勝者").length === 1 &&
  byPost(rowsSynthetic)["内閣総理大臣"].member === "勝者");
check("専門タグ＋閣僚経験が専門タグのみより優先される",
  byPost(rowsSynthetic)["財務大臣"].member === "財務経験者" &&
  byPost(rowsSynthetic)["財務大臣"].reason === "自動提案：財務分野タグ＋閣僚経験");
check("該当者がいないポストは空欄のまま",
  byPost(rowsSynthetic)["防衛大臣"].member === "" &&
  byPost(rowsSynthetic)["防衛大臣"].source === "");

// 5. 空欄に戻す（首相以外を空欄化、追加ポストも含む）
const cleared = engine.clearFormationCabinet(
  rowsHist.concat([{ post: "国家公安委員会委員長", member: "誰か",
    source: "manual", reason: "" }]));
check("空欄に戻す: 首相は勝者のまま、他は全て空欄",
  cleared.length === 15 &&
  byPost(cleared)["内閣総理大臣"].member === "鳩山由紀夫" &&
  cleared.filter((r) => r.post !== "内閣総理大臣")
    .every((r) => r.member === "" && r.source === "" && r.reason === ""));

// 6. 自動提案の再適用: 基本ポストは提案し直し（削除分は復活）、
//    追加ポストの配置は保持され、追加ポストには提案しない
const existing = rowsHist
  .filter((r) => r.post !== "防衛大臣")
  .map((r) => r.post === "財務大臣"
    ? { ...r, member: "手動の人", source: "manual", reason: "" } : r)
  .concat([{ post: "内閣府特命担当大臣（防災）", member: "追加ポストの人",
    source: "manual", reason: "" }]);
const reproposed = engine.proposeFormationCabinet({
  winner: "鳩山由紀夫", preCabinet: engine.HISTORICAL_CABINET,
  pool: poolHist, existing });
check("再適用: 基本14ポストが復活し手動配置は提案に戻る",
  reproposed.filter((r) =>
    engine.FORMATION_DEFAULT_POSTS.includes(r.post)).length === 14 &&
  byPost(reproposed)["財務大臣"].member === "藤井裕久" &&
  byPost(reproposed)["防衛大臣"].member.length > 0);
check("再適用: 追加ポストの配置は保持される",
  byPost(reproposed)["内閣府特命担当大臣（防災）"].member === "追加ポストの人" &&
  byPost(reproposed)["内閣府特命担当大臣（防災）"].source === "manual");

// 7. UI・設定保存の静的確認（自動提案の明記・ボタン・手動保護・旧設定移行）
const appJs = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
check("組閣画面に自動提案の明記と空欄／再適用ボタンがある",
  indexHtml.includes("組閣の初期配置は自動提案で") &&
  appJs.includes('id="formation-clear"') &&
  appJs.includes('id="formation-repropose"') &&
  appJs.includes("初期配置は自動提案です"));
check("手動変更は manual として記録され、初回表示時のみ提案する",
  appJs.includes('row.source = chosen ? "manual" : "";') &&
  appJs.includes("if (!state.formationCabinet) {") &&
  appJs.includes("engine.proposeFormationCabinet({"));
check("設定version 12で根拠を保存し、旧未操作デフォルトだけ移行する",
  /version: 12/.test(appJs) &&
  appJs.includes("untouchedOldFormation") &&
  appJs.includes("formationCabinet: state.formationCabinet"));

console.log(ok ? "\n組閣自動提案検証: 全項目OK" : "\n組閣自動提案検証: NGあり");
process.exit(ok ? 0 : 1);
