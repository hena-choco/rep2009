// 首班指名の投票先選択（他党候補・参議院議員も全員選択可能）と
// 議員ピッカー全件表示の検証
// 実行: node tests/pm-picker.test.mjs
//
// 回帰対象: renderPickerList が rows.slice(0, 200) で先頭200人しか
// 表示しておらず、氏名（読み）順で200人目以降の議員（鳩山由紀夫など）が
// 検索しないと表示されず、自民党・共産党などから選択できないように
// 見えていた。ピッカー共通（内閣編成・組閣・首班指名・決選投票）で
// 該当者全員を表示することを確認する。
// あわせて、首班指名の指名対象が衆院当選議員480人＋参議院議員238人
// （衆院へ転じた浅尾慶一郎・青木愛・田中康夫の参院側レコードを除く）で、
// 社民党党首・福島瑞穂（福島みずほ、参院議員）を社民党・他党とも指名
// できること、党首デフォルトと連立デフォルト（社民・国民新→鳩山由紀夫、
// 鳩山318票）の関係、参院過半数120票（実数238人）を確認する。
// 不出馬切替で参院に戻ること・同名別人の区別は duplicate-persons.test.mjs。
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const engine = require("../js/engine.js");

const dataJs = readFileSync(new URL("../js/data.js", import.meta.url), "utf8");
const sandbox = { window: {} };
vm.runInNewContext(dataJs, sandbox);
const data = sandbox.window.SIM_DATA;
const appJs = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");

let ok = true;
function check(label, cond, detail = "") {
  console.log(`${label}: ${cond ? "OK" : "NG"} ${detail}`);
  if (!cond) ok = false;
}
// app.js から対象関数だけを取り出して実関数を実行するためのヘルパー
function extractFunction(name) {
  const start = appJs.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found`);
  let depth = 0;
  for (let i = appJs.indexOf("{", start); i < appJs.length; i++) {
    if (appJs[i] === "{") depth++;
    else if (appJs[i] === "}" && --depth === 0) {
      return appJs.slice(start, i + 1);
    }
  }
  throw new Error(`function ${name} not closed`);
}

// ---- 史実議席（無変更）と当選議員480人 ----
const base = engine.simulate(data, {});
const expected = { dpj: 308, ldp: 119, komei: 21, jcp: 9, sdp: 7, your: 5,
  pnp: 3, nippon: 1, daichi: 1, hrp: 0, shoha: 0, ind: 6 };
const houseTally = Object.fromEntries(
  Object.entries(base.tally).map(([g, t]) => [g, t.total]));
check("無変更で史実議席を完全再現（総480・民主308・自民119ほか）",
  Object.entries(expected).every(([g, n]) => houseTally[g] === n) &&
  Object.values(houseTally).reduce((a, n) => a + n, 0) === 480,
  JSON.stringify(houseTally));

// app.js の electedMembers と同じ形で当選議員プールを作る
const elected = [];
const seen = new Set();
function addElected(id, name, party, constituency) {
  if (seen.has(id)) return;
  seen.add(id);
  const profile = data.profiles[id];
  elected.push({ name, house: "衆",
    partyName: engine.DISPLAY_GROUPS.find(
      (g) => g.id === (engine.PARTY_TO_GROUP[party] || "shoha")).name,
    caucus: "", constituency, group: engine.PARTY_TO_GROUP[party] || "shoha",
    reading: profile && profile.reading,
    wins: profile && typeof profile.houseWins === "number"
      ? profile.houseWins : null,
    age: profile && typeof profile.age === "number" ? profile.age : null,
    female: profile && typeof profile.female === "boolean"
      ? profile.female : null,
    traits: [], candidateId: id });
}
base.districtResults.forEach((dr) => {
  if (dr.winner) addElected(dr.winner.id, dr.winner.name, dr.winner.party,
    dr.district.districtName);
});
Object.keys(base.prWinners).forEach((id) => {
  const w = base.prWinners[id];
  addElected(id, w.entry.name, w.party,
    (data.profiles[id] || {}).districtName || "比例単独");
});
check("当選議員プールは480人で鳩山由紀夫を含む",
  elected.length === 480 && elected.some((m) => m.name === "鳩山由紀夫"));

// 氏名（読み）順では鳩山由紀夫は200人目以降に来る（旧上限200人では
// 検索なしに表示されなかったことの確認）
const byReading = [...elected].sort((a, b) =>
  String(a.reading || a.name).localeCompare(String(b.reading || b.name), "ja"));
const hatoyamaIndex = byReading.findIndex((m) => m.name === "鳩山由紀夫");
check("鳩山由紀夫は氏名順で200人目以降（旧表示上限の外）",
  hatoyamaIndex >= 200, `(${hatoyamaIndex + 1}人目)`);

// ---- 指名対象: 衆院当選議員480人＋参議院議員238人 ----
// 参院集計は衆院へ立候補している参院議員3人を除く（民主108→106、
// 新党日本1→0、実数241→238人）
const MEMBER_GROUP = { "自由民主党": "ldp", "民主党": "dpj",
  "公明党": "komei", "社会民主党": "sdp", "日本共産党": "jcp",
  "国民新党": "pnp", "新党日本": "nippon", "新党大地": "daichi",
  "改革クラブ": "shoha", "沖縄社会大衆党": "sdp", "無所属": "ind" };
const senateTally = {};
for (const g of engine.DISPLAY_GROUPS) senateTally[g.id] = 0;
Object.assign(senateTally, engine.senateTally(data.senateMembers,
  data.senateHouseCandidates, {}, MEMBER_GROUP));
check("参院集計は衆院立候補の3人を除く実数238人（民主106・新党日本0）",
  data.senateMembers.length === 241 &&
  Object.values(senateTally).reduce((a, n) => a + n, 0) === 238 &&
  senateTally.dpj === 106 && senateTally.nippon === 0 &&
  senateTally.ldp === 82 && senateTally.komei === 21,
  JSON.stringify(senateTally));
// app.js の nomineeMembers と同じ形（当選衆院議員＋参院議員）でプールを作る。
// 衆院へ転じた3人の参院側レコードは除く
const excludedSenateIds = engine.excludedSenateIds(
  data.senateHouseCandidates, {});
const senatePool = data.senateMembers
  .filter((m) => !excludedSenateIds[m.id]).map((m) => {
  const profile = data.senateProfiles[m.id] || {};
  return { name: m.name, house: "参", partyName: m.party,
    caucus: m.group || "", constituency: m.constituency || "",
    group: MEMBER_GROUP[m.party] || "ind", senateId: m.id,
    reading: profile.reading,
    wins: typeof profile.senateWins === "number" ? profile.senateWins : null,
    age: null, female: m.female, traits: [] };
});
const nominees = [...elected, ...senatePool];
check("指名対象は衆院当選480人＋参院238人の718人で福島瑞穂（参・社民）を含む",
  nominees.length === 718 &&
  nominees.filter((m) => m.house === "衆").length === 480 &&
  nominees.filter((m) => m.house === "参").length === 238 &&
  nominees.some((m) => m.name === "福島瑞穂" && m.house === "参" &&
    m.group === "sdp") &&
  nominees.some((m) => m.name === "山口那津男" && m.house === "参" &&
    m.group === "komei"),
  `(718人中、青木愛・田中康夫・浅尾慶一郎は当選衆院議員として1行ずつで` +
  `一意な氏名は${new Set(nominees.map((m) => m.name)).size}人)`);

// ---- デフォルト投票先: app.js の実関数 defaultPmVotes を実行する ----
const pmLeadersCode = appJs.match(/var PM_LEADERS = \{[^}]+\};/)[0];
const pmFallbacksCode = appJs.match(/var PM_LEADER_FALLBACKS = \{[^}]+\};/)[0];
function makeDefaultPmVotes(engineArg) {
  return new Function("GROUPS", "engine", "data", "nomineeMembers",
    `"use strict";
     ${pmLeadersCode}
     ${pmFallbacksCode}
     ${extractFunction("defaultPmVotes")}
     return { PM_LEADERS, PM_LEADER_FALLBACKS, defaultPmVotes };`
  )(engine.DISPLAY_GROUPS, engineArg, data, () => nominees);
}
const pmDefaultsApi = makeDefaultPmVotes(engine);
check("党首デフォルト: 社民＝福島瑞穂（参院）・公明＝太田昭宏・幸福＝大川隆法ほか",
  pmDefaultsApi.PM_LEADERS.sdp === "福島瑞穂" &&
  pmDefaultsApi.PM_LEADERS.komei === "太田昭宏" &&
  pmDefaultsApi.PM_LEADER_FALLBACKS.komei === "山口那津男" &&
  pmDefaultsApi.PM_LEADERS.pnp === "亀井静香" &&
  pmDefaultsApi.PM_LEADERS.your === "渡辺喜美" &&
  pmDefaultsApi.PM_LEADERS.nippon === "田中康夫" &&
  pmDefaultsApi.PM_LEADERS.daichi === "鈴木宗男" &&
  pmDefaultsApi.PM_LEADERS.hrp === "大川隆法" &&
  pmDefaultsApi.PM_LEADERS.shoha === "渡辺秀央" &&
  pmDefaultsApi.PM_LEADERS.ind === "平沼赳夫");
const defaultVotes = pmDefaultsApi.defaultPmVotes(base);
const expectedDefaults = { dpj: "鳩山由紀夫", ldp: "麻生太郎",
  komei: "山口那津男", jcp: "志位和夫", sdp: "鳩山由紀夫",
  your: "渡辺喜美", pnp: "鳩山由紀夫", nippon: "田中康夫",
  daichi: "鈴木宗男", shoha: "渡辺秀央", ind: "平沼赳夫" };
check("デフォルト投票先一覧（公明は太田落選→山口那津男、幸福は議席なしで不在）",
  Object.entries(expectedDefaults).every(([g, n]) => defaultVotes[g] === n) &&
  !("hrp" in defaultVotes) &&
  Object.keys(defaultVotes).length === Object.keys(expectedDefaults).length,
  JSON.stringify(defaultVotes));
// 連立デフォルトを外すと党首デフォルト（社民＝福島瑞穂・国民新＝亀井静香）になる
const noCoalitionVotes = makeDefaultPmVotes(
  { ...engine, PM_COALITION_DEFAULTS: {} }).defaultPmVotes(base);
check("連立相手でない場合の党首デフォルト: 社民＝福島瑞穂・国民新＝亀井静香",
  noCoalitionVotes.sdp === "福島瑞穂" &&
  noCoalitionVotes.pnp === "亀井静香" &&
  defaultVotes.sdp === "鳩山由紀夫" && defaultVotes.pnp === "鳩山由紀夫",
  JSON.stringify(noCoalitionVotes));
const pmDefault = engine.pmElection(houseTally, senateTally, defaultVotes, {});
check("首班指名デフォルト維持: 鳩山由紀夫318票・母体は民主＋社民＋国民新",
  pmDefault.winner === "鳩山由紀夫" &&
  pmDefault.house.round1["鳩山由紀夫"] === 318 &&
  ["dpj", "sdp", "pnp"].every((g) => pmDefault.nominatingParties.includes(g)) &&
  pmDefault.nominatingParties.length === 3,
  JSON.stringify(pmDefault.house.round1));
check("デフォルト参院票: 鳩山由紀夫116票（民主106＋社民6＋国民新4）・合計238・過半数120で決選投票",
  pmDefault.senate.round1["鳩山由紀夫"] === 116 &&
  Object.values(pmDefault.senate.round1).reduce((a, n) => a + n, 0) === 238 &&
  pmDefault.senate.total === 238 && pmDefault.senate.majority === 120 &&
  pmDefault.senate.decisiveRound === 2 &&
  pmDefault.senate.runoff["鳩山由紀夫"] === 116 &&
  pmDefault.senate.winner === "鳩山由紀夫",
  JSON.stringify(pmDefault.senate.round1));

// ---- 福島瑞穂（福島みずほ、参院議員）の指名 ----
const pmFukushima = engine.pmElection(houseTally, senateTally,
  { ...defaultVotes, sdp: "福島瑞穂", jcp: "福島瑞穂" }, {});
check("社民党・共産党が福島瑞穂を指名できる（衆7+9=16票・参6+7=13票）",
  pmFukushima.house.round1["福島瑞穂"] === 16 &&
  pmFukushima.house.breakdown1["福島瑞穂"].byParty.sdp === 7 &&
  pmFukushima.house.breakdown1["福島瑞穂"].byParty.jcp === 9 &&
  pmFukushima.senate.round1["福島瑞穂"] === 13,
  JSON.stringify(pmFukushima.house.round1));
// 勝者が参院議員で組閣母体に含まれない場合も首相ポストに置ける
const pmSenateWinner = engine.pmElection(houseTally, senateTally,
  { ...defaultVotes, dpj: "福島瑞穂" }, {});
const dpjPool = nominees.filter((m) => m.group === "dpj");
const senateWinnerRows = engine.proposeFormationCabinet({
  winner: pmSenateWinner.winner, preCabinet: engine.HISTORICAL_CABINET,
  pool: dpjPool });
check("勝者が参院議員・福島瑞穂で母体外でも首相ポストに置ける",
  pmSenateWinner.winner === "福島瑞穂" &&
  pmSenateWinner.house.round1["福島瑞穂"] === 308 &&
  JSON.stringify(pmSenateWinner.nominatingParties) === JSON.stringify(["dpj"]) &&
  !dpjPool.some((m) => m.name === "福島瑞穂") &&
  senateWinnerRows.find((r) => r.post === "内閣総理大臣").member === "福島瑞穂" &&
  senateWinnerRows.find((r) => r.post === "内閣総理大臣").source === "winner" &&
  appJs.includes("勝者が参院議員で組閣母体に含まれない場合も首相ポストに置けるよう加える"),
  JSON.stringify(pmSenateWinner.nominatingParties));

// ---- 参院過半数（母数から計算。母数241人なら121票） ----
const pmSenate121 = engine.pmElection(
  { dpj: 480 }, { dpj: 121, ldp: 120 },
  { dpj: "鳩山由紀夫", ldp: "麻生太郎" }, {});
check("参院過半数121票で第1回投票で決まる（実数241人）",
  pmSenate121.senate.decisiveRound === 1 &&
  pmSenate121.senate.winner === "鳩山由紀夫" &&
  pmSenate121.senate.round1["鳩山由紀夫"] === 121);
const pmSenate120 = engine.pmElection(
  { dpj: 480 }, { dpj: 120, ldp: 100, jcp: 21 },
  { dpj: "鳩山由紀夫", ldp: "麻生太郎", jcp: "志位和夫" }, {});
check("参院120票では過半数に届かず決選投票になる（母数241人の場合）",
  pmSenate120.senate.decisiveRound === 2 &&
  pmSenate120.senate.round1["鳩山由紀夫"] === 120 &&
  pmSenate120.senate.total === 241 && pmSenate120.senate.majority === 121 &&
  appJs.includes("pm.senate.total, pm.senate.majority") &&
  appJs.includes("衆院立候補の参院議員"));

const crossVotes = { ...defaultVotes, ldp: "鳩山由紀夫", jcp: "鳩山由紀夫" };
const pmCross = engine.pmElection(houseTally, senateTally, crossVotes, {});
check("自民党・共産党が鳩山由紀夫を指名できる（318+119+9=446票）",
  pmCross.winner === "鳩山由紀夫" &&
  pmCross.house.round1["鳩山由紀夫"] === 446 &&
  pmCross.house.breakdown1["鳩山由紀夫"].byParty.ldp === 119 &&
  pmCross.house.breakdown1["鳩山由紀夫"].byParty.jcp === 9 &&
  ["dpj", "ldp", "jcp", "sdp", "pnp"].every(
    (g) => pmCross.nominatingParties.includes(g)),
  JSON.stringify(pmCross.nominatingParties));

// 設定保存・読み込みで他党・参院議員への投票先が保持される形（JSON往復＋
// app.js の collectSettings/applySettings/pmContext が両投票先を扱うこと）
const roundTripped = JSON.parse(JSON.stringify({
  pmVotes: { ...crossVotes, sdp: "福島瑞穂" },
  pmRunoffVotes: { ldp: "鳩山由紀夫", jcp: "福島瑞穂", komei: "福島瑞穂" },
}));
check("設定の保存・読み込みで投票先（参院議員・福島瑞穂含む）が保持される",
  roundTripped.pmVotes.ldp === "鳩山由紀夫" &&
  roundTripped.pmVotes.sdp === "福島瑞穂" &&
  roundTripped.pmRunoffVotes.jcp === "福島瑞穂" &&
  roundTripped.pmRunoffVotes.komei === "福島瑞穂" &&
  appJs.includes("pmVotes: state.pmVotes, pmRunoffVotes: state.pmRunoffVotes") &&
  appJs.includes("state.pmVotes = c.pmVotes || {};") &&
  appJs.includes("state.pmRunoffVotes = c.pmRunoffVotes || {};") &&
  appJs.includes("if (!state.pmVotes[g.id] || !nomineeNames[state.pmVotes[g.id]])") &&
  /version: 12/.test(appJs));
check("旧設定の旧デフォルト（公明＝坂口力・無所属＝中村喜四郎）だけ移行する",
  appJs.includes('if (state.pmVotes.komei === "坂口力") delete state.pmVotes.komei;') &&
  appJs.includes('if (state.pmVotes.ind === "中村喜四郎") delete state.pmVotes.ind;'));

// ---- エンジン: 決選投票でも他党候補を指名できる ----
// 第1回で過半数なし→上位2名（鳩山由紀夫・麻生太郎）の決選投票。
// 共産党・公明党（脱落候補の党）が他党の鳩山由紀夫へ、自民党が
// 他党の鳩山由紀夫へ回る形も含めて確認する。
const runoffHouse = { dpj: 150, ldp: 140, jcp: 100, komei: 90 };
const runoffSenate = { dpj: 90, ldp: 80, jcp: 40, komei: 31 };
const pmRunoff = engine.pmElection(runoffHouse, runoffSenate,
  { dpj: "鳩山由紀夫", ldp: "麻生太郎", jcp: "志位和夫", komei: "山口那津男" },
  { jcp: "鳩山由紀夫", komei: "鳩山由紀夫" });
check("決選投票で共産党・公明党が他党候補（鳩山由紀夫）を指名できる",
  pmRunoff.house.decisiveRound === 2 &&
  pmRunoff.house.runoff["鳩山由紀夫"] === 340 &&
  pmRunoff.winner === "鳩山由紀夫" &&
  ["dpj", "jcp", "komei"].every((g) => pmRunoff.nominatingParties.includes(g)) &&
  !pmRunoff.nominatingParties.includes("ldp"),
  JSON.stringify(pmRunoff.house));
const pmRunoffLdp = engine.pmElection(runoffHouse, runoffSenate,
  { dpj: "鳩山由紀夫", ldp: "麻生太郎", jcp: "志位和夫", komei: "山口那津男" },
  { ldp: "鳩山由紀夫", jcp: "鳩山由紀夫" });
check("決選投票で自民党も他党候補（鳩山由紀夫）を指名できる",
  pmRunoffLdp.house.runoff["鳩山由紀夫"] === 390 &&
  pmRunoffLdp.winner === "鳩山由紀夫" &&
  pmRunoffLdp.nominatingParties.includes("ldp") &&
  pmRunoffLdp.nominatingParties.includes("jcp"),
  JSON.stringify(pmRunoffLdp.house));

// 決選投票でも参院議員を指名できる（上位2名に福島瑞穂が残る形）
const pmRunoffFukushima = engine.pmElection(runoffHouse, runoffSenate,
  { dpj: "福島瑞穂", ldp: "麻生太郎", jcp: "志位和夫", komei: "山口那津男" },
  { jcp: "福島瑞穂", komei: "福島瑞穂" });
check("決選投票で共産党・公明党が参院議員・福島瑞穂を指名できる",
  pmRunoffFukushima.house.decisiveRound === 2 &&
  pmRunoffFukushima.house.runoff["福島瑞穂"] === 340 &&
  pmRunoffFukushima.winner === "福島瑞穂" &&
  ["dpj", "jcp", "komei"].every(
    (g) => pmRunoffFukushima.nominatingParties.includes(g)),
  JSON.stringify(pmRunoffFukushima.house));

// 首班指名・決選投票ともピッカーのプールは衆院当選議員＋参院議員全員
// （政党で絞らない）
check("首班指名・決選投票のピッカーは衆480＋参238人をプールにする",
  (appJs.match(/pool: nominees,/g) || []).length === 2 &&
  appJs.includes("function nomineeMembers(result)") &&
  appJs.includes('sdp: "福島瑞穂"') &&
  appJs.includes('title: groupById[gid].name + " の投票先候補者を選択"') &&
  appJs.includes('title: groupById[gid].name + " の決選投票先を選択"'));

// ---- ピッカー描画（DOMスタブで app.js の実関数を実行）----
// app.js から対象関数だけを取り出し、スタブDOMで実行する。
check("ピッカー表示上限200人が撤廃されている",
  !appJs.includes("rows.slice(0, 200)") &&
  !appJs.includes("先頭200人を表示"));

function makeElement() {
  return {
    value: "", innerHTML: "", textContent: "",
    classList: { _hidden: true,
      add(c) { if (c === "hidden") this._hidden = true; },
      remove(c) { if (c === "hidden") this._hidden = false; } },
    addEventListener() {},
    querySelectorAll(selector) {
      if (selector !== "[data-picker-select]") return [];
      // 同じ描画結果では同じボタン群を返し、renderPickerList が付けた
      // click ハンドラをテスト側から実際に発火できるようにする
      if (this._btnHtml === this.innerHTML) return this._buttons;
      this._btnHtml = this.innerHTML;
      this._buttons = [...this.innerHTML.matchAll(/data-picker-select="([^"]+)"/g)]
        .map((m) => ({ dataset: { pickerSelect: m[1] },
          _click: null,
          addEventListener(type, fn) { if (type === "click") this._click = fn; } }));
      return this._buttons;
    },
  };
}
const elements = {};
const documentStub = {
  getElementById(id) {
    if (!elements[id]) elements[id] = makeElement();
    return elements[id];
  },
};
const pickerApi = new Function(
  "document", "esc", "partyTag", "traitTagsHtml", "fillTraitFilter", "engine",
  `"use strict";
   var pickerState = null;
   ${extractFunction("matchesTraitFilter")}
   ${extractFunction("sortPeople")}
   ${extractFunction("openPicker")}
   ${extractFunction("closePicker")}
   ${extractFunction("renderPickerList")}
   return { openPicker, renderPickerList };`
)(
  documentStub,
  (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
  () => "",
  () => "",
  (el) => { el.innerHTML = '<option value="">全特性</option>'; },
  engine
);

// フィルタに前回の絞り込みが残っていても、開くたび全政党・全会派に戻る
documentStub.getElementById("picker-party").value = "自由民主党";
documentStub.getElementById("picker-caucus").value = "何らかの会派";
documentStub.getElementById("picker-search").value = "鳩山";
let chosen = null;
pickerApi.openPicker({
  title: "自民党 の投票先候補者を選択",
  pool: nominees,
  onSelect: (m) => { chosen = m; },
});
check("ピッカー初期フィルタは全政党・全会派（検索も空）",
  elements["picker-party"].value === "" &&
  elements["picker-caucus"].value === "" &&
  elements["picker-house"].value === "" &&
  elements["picker-search"].value === "" &&
  elements["picker-party"].innerHTML.includes('<option value="">全政党</option>') &&
  elements["picker-caucus"].innerHTML.includes('<option value="">全会派</option>') &&
  elements["picker-party"].innerHTML.includes("民主党") &&
  elements["picker-party"].innerHTML.includes("社会民主党"));

const listHtml = elements["picker-list"].innerHTML;
// 選択ボタンは人物キー（候補者ID・参院ID優先）で人物を特定する
const selectNames = [...listHtml.matchAll(/data-picker-select="([^"]+)"/g)]
  .map((m) => m[1]);
const hatoyamaKey = engine.personKey(
  nominees.find((m) => m.name === "鳩山由紀夫"));
const fukushimaKey = engine.personKey(
  nominees.find((m) => m.name === "福島瑞穂"));
check("ピッカーが衆480＋参238人の718人全員を表示する（200人超に到達可能）",
  selectNames.length === 718 &&
  new Set(selectNames).size === 718 &&
  selectNames.includes(hatoyamaKey) &&
  selectNames.includes(fukushimaKey) &&
  selectNames.indexOf(hatoyamaKey) >= 200 &&
  elements["picker-note"].textContent === "該当 718人（全員表示）",
  `(表示${selectNames.length}人・鳩山由紀夫は${selectNames.indexOf(hatoyamaKey) + 1}人目)`);

// 200人目以降の鳩山由紀夫の「選択」ボタンを実際に押して選べる
const hatoyamaButton = elements["picker-list"]
  .querySelectorAll("[data-picker-select]")
  .find((b) => b.dataset.pickerSelect === hatoyamaKey);
if (hatoyamaButton && hatoyamaButton._click) hatoyamaButton._click();
check("鳩山由紀夫の選択ボタンを押すと投票先として選べる",
  !!hatoyamaButton && chosen !== null && chosen.name === "鳩山由紀夫" &&
  elements["picker-modal"].classList._hidden === true);
// 参院議員・福島瑞穂の「選択」ボタンも実際に押して選べる（他党からも）
chosen = null;
pickerApi.openPicker({
  title: "共産党 の投票先候補者を選択",
  pool: nominees,
  onSelect: (m) => { chosen = m; },
});
const fukushimaButton = elements["picker-list"]
  .querySelectorAll("[data-picker-select]")
  .find((b) => b.dataset.pickerSelect === fukushimaKey);
if (fukushimaButton && fukushimaButton._click) fukushimaButton._click();
check("福島瑞穂（参・社民）の選択ボタンを押すと投票先として選べる",
  !!fukushimaButton && chosen !== null && chosen.name === "福島瑞穂" &&
  chosen.house === "参" && chosen.group === "sdp" &&
  elements["picker-modal"].classList._hidden === true);
// 以後のフィルタ確認のため、同じプールで開き直す
pickerApi.openPicker({
  title: "共産党 の投票先候補者を選択",
  pool: nominees,
  onSelect: () => {},
});

// 政党フィルタで絞り込むことも引き続きできる（任意の絞り込み）。
// 参院の日本共産党7人が表示されることで参院議員がプールに入っている
// ことも分かる（衆院当選の共産党9人は政党名「共産党」で別に絞れる）。
elements["picker-party"].value = "日本共産党";
pickerApi.renderPickerList();
const jcpNames = [...elements["picker-list"].innerHTML
  .matchAll(/data-picker-select="([^"]+)"/g)].map((m) => m[1]);
check("政党フィルタで参院の日本共産党のみに絞り込める（7人）",
  jcpNames.length === 7 &&
  elements["picker-note"].textContent === "該当 7人（全員表示）",
  JSON.stringify(jcpNames));
elements["picker-party"].value = "";
pickerApi.renderPickerList();
check("フィルタを全政党に戻すと718人全員が再び表示される",
  [...elements["picker-list"].innerHTML
    .matchAll(/data-picker-select="([^"]+)"/g)].length === 718);

// 内閣編成（解散前衆参719人）でも全員表示される
const memberPool = [
  ...data.houseMembers.map((m) => ({ name: m.name, house: "衆",
    partyName: m.party, caucus: m.caucus || "",
    constituency: m.constituency || m.proportionalBlock || "",
    group: "ind", reading: (data.profiles[m.candidateId2009] || {}).reading,
    wins: null, age: null, female: m.female, traits: [] })),
  ...data.senateMembers.map((m) => ({ name: m.name, house: "参",
    partyName: m.party, caucus: m.group || "",
    constituency: m.constituency || "", group: "ind",
    reading: (data.senateProfiles[m.id] || {}).reading,
    wins: null, age: null, female: m.female, traits: [] })),
];
pickerApi.openPicker({ title: "内閣総理大臣 を選択", pool: memberPool,
  onSelect: () => {} });
const memberNames = [...elements["picker-list"].innerHTML
  .matchAll(/data-picker-select="([^"]+)"/g)].map((m) => m[1]);
check("内閣編成ピッカーも解散前衆参719人全員を表示する",
  memberPool.length === 719 && memberNames.length === 719 &&
  elements["picker-note"].textContent === "該当 719人（全員表示）",
  `(表示${memberNames.length}人)`);

// PM_LEADERS の全エントリが指名対象プール（無変更時の衆院当選議員＋
// 参院議員）で自党区分として解決できるか。氏名表記のずれがあると
// デフォルト投票先が黙って代替候補に落ちるため、ここで検出する。
// 例外は落選した太田昭宏（代替は山口那津男）と議席のない大川隆法のみ。
{
  const pmLeaders = Object.fromEntries(
    [...appJs.match(/var PM_LEADERS = \{[^}]+\};/)[0]
      .matchAll(/(\w+):\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const memberPartyGroup = Object.fromEntries(
    [...appJs.match(/var MEMBER_PARTY_GROUP = \{[^}]+\};/)[0]
      .matchAll(/"([^"]+)":\s*"([^"]+)"/g)].map((m) => [m[1], m[2]]));
  const nomineePool = [];
  const nomineeSeen = new Set();
  for (const dr of base.districtResults) {
    if (dr.winner && !nomineeSeen.has(dr.winner.id)) {
      nomineeSeen.add(dr.winner.id);
      nomineePool.push({ name: dr.winner.name,
        group: engine.PARTY_TO_GROUP[dr.winner.party] || "shoha" });
    }
  }
  for (const [id, w] of Object.entries(base.prWinners)) {
    if (!nomineeSeen.has(id)) {
      nomineeSeen.add(id);
      nomineePool.push({ name: w.entry.name,
        group: engine.PARTY_TO_GROUP[w.party] || "shoha" });
    }
  }
  for (const m of data.senateMembers) {
    if (excludedSenateIds[m.id]) continue; // 衆院へ転じた3人の参院側は除く
    nomineePool.push({ name: m.name,
      group: memberPartyGroup[m.party] || "ind" });
  }
  const unresolvedLeaders = Object.entries(pmLeaders)
    .filter(([g, name]) => !nomineePool.some(
      (m) => m.name === name && m.group === g))
    .map(([g, name]) => `${g}:${name}`);
  check("PM_LEADERSが指名対象プールで自党区分として解決できる（既知の落選例外を除く）",
    JSON.stringify(unresolvedLeaders) ===
      JSON.stringify(["komei:太田昭宏", "hrp:大川隆法"]),
    `(未解決=${unresolvedLeaders.join(",") || "なし"})`);
}

console.log(ok ? "\n首班指名ピッカー検証: 全項目OK" : "\n首班指名ピッカー検証: NGあり");
process.exit(ok ? 0 : 1);
