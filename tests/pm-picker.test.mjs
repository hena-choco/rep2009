// 首班指名の投票先選択（他党候補も全員選択可能）と議員ピッカー全件表示の検証
// 実行: node tests/pm-picker.test.mjs
//
// 回帰対象: renderPickerList が rows.slice(0, 200) で先頭200人しか
// 表示しておらず、氏名（読み）順で200人目以降の議員（鳩山由紀夫など）が
// 検索しないと表示されず、自民党・共産党などから選択できないように
// 見えていた。ピッカー共通（内閣編成・組閣・首班指名・決選投票）で
// 該当者全員を表示することを確認する。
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

// ---- エンジン: 自民党・共産党が鳩山由紀夫を指名できる ----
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
const defaultVotes = { dpj: "鳩山由紀夫", ldp: "麻生太郎", komei: "太田昭宏",
  jcp: "志位和夫", sdp: "福島瑞穂", your: "渡辺喜美", pnp: "亀井静香",
  nippon: "田中康夫", daichi: "鈴木宗男", ind: "平沼赳夫",
  ...engine.PM_COALITION_DEFAULTS };
const pmDefault = engine.pmElection(houseTally, senateTally, defaultVotes, {});
check("首班指名デフォルト維持: 鳩山由紀夫318票・母体は民主＋社民＋国民新",
  pmDefault.winner === "鳩山由紀夫" &&
  pmDefault.house.round1["鳩山由紀夫"] === 318 &&
  ["dpj", "sdp", "pnp"].every((g) => pmDefault.nominatingParties.includes(g)) &&
  pmDefault.nominatingParties.length === 3,
  JSON.stringify(pmDefault.nominatingParties));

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

// 設定保存・読み込みで他党への投票先が保持される形（JSON往復＋
// app.js の collectSettings/applySettings が両投票先を扱うこと）
const roundTripped = JSON.parse(JSON.stringify({
  pmVotes: crossVotes, pmRunoffVotes: { ldp: "鳩山由紀夫", jcp: "鳩山由紀夫" },
}));
check("設定の保存・読み込みで投票先（自民・共産→鳩山由紀夫）が保持される",
  roundTripped.pmVotes.ldp === "鳩山由紀夫" &&
  roundTripped.pmVotes.jcp === "鳩山由紀夫" &&
  roundTripped.pmRunoffVotes.ldp === "鳩山由紀夫" &&
  appJs.includes("pmVotes: state.pmVotes, pmRunoffVotes: state.pmRunoffVotes") &&
  appJs.includes("state.pmVotes = c.pmVotes || {};") &&
  appJs.includes("state.pmRunoffVotes = c.pmRunoffVotes || {};"));

// ---- エンジン: 決選投票でも他党候補を指名できる ----
// 第1回で過半数なし→上位2名（鳩山由紀夫・麻生太郎）の決選投票。
// 共産党・公明党（脱落候補の党）が他党の鳩山由紀夫へ、自民党が
// 他党の鳩山由紀夫へ回る形も含めて確認する。
const runoffHouse = { dpj: 150, ldp: 140, jcp: 100, komei: 90 };
const runoffSenate = { dpj: 90, ldp: 80, jcp: 40, komei: 31 };
const pmRunoff = engine.pmElection(runoffHouse, runoffSenate,
  { dpj: "鳩山由紀夫", ldp: "麻生太郎", jcp: "志位和夫", komei: "太田昭宏" },
  { jcp: "鳩山由紀夫", komei: "鳩山由紀夫" });
check("決選投票で共産党・公明党が他党候補（鳩山由紀夫）を指名できる",
  pmRunoff.house.decisiveRound === 2 &&
  pmRunoff.house.runoff["鳩山由紀夫"] === 340 &&
  pmRunoff.winner === "鳩山由紀夫" &&
  ["dpj", "jcp", "komei"].every((g) => pmRunoff.nominatingParties.includes(g)) &&
  !pmRunoff.nominatingParties.includes("ldp"),
  JSON.stringify(pmRunoff.house));
const pmRunoffLdp = engine.pmElection(runoffHouse, runoffSenate,
  { dpj: "鳩山由紀夫", ldp: "麻生太郎", jcp: "志位和夫", komei: "太田昭宏" },
  { ldp: "鳩山由紀夫", jcp: "鳩山由紀夫" });
check("決選投票で自民党も他党候補（鳩山由紀夫）を指名できる",
  pmRunoffLdp.house.runoff["鳩山由紀夫"] === 390 &&
  pmRunoffLdp.winner === "鳩山由紀夫" &&
  pmRunoffLdp.nominatingParties.includes("ldp") &&
  pmRunoffLdp.nominatingParties.includes("jcp"),
  JSON.stringify(pmRunoffLdp.house));

// 首班指名・決選投票ともピッカーのプールは当選議員全員（政党で絞らない）
check("首班指名・決選投票のピッカーは当選議員全員をプールにする",
  (appJs.match(/pool: elected,/g) || []).length === 2 &&
  appJs.includes('title: groupById[gid].name + " の投票先候補者を選択"') &&
  appJs.includes('title: groupById[gid].name + " の決選投票先を選択"'));

// ---- ピッカー描画（DOMスタブで app.js の実関数を実行）----
// app.js から対象関数だけを取り出し、スタブDOMで実行する。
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
  "document", "esc", "partyTag", "traitTagsHtml", "fillTraitFilter",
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
  (el) => { el.innerHTML = '<option value="">全特性</option>'; }
);

// フィルタに前回の絞り込みが残っていても、開くたび全政党・全会派に戻る
documentStub.getElementById("picker-party").value = "自由民主党";
documentStub.getElementById("picker-caucus").value = "何らかの会派";
documentStub.getElementById("picker-search").value = "鳩山";
let chosen = null;
pickerApi.openPicker({
  title: "自民党 の投票先候補者を選択",
  pool: elected,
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
  elements["picker-party"].innerHTML.includes("共産党"));

const listHtml = elements["picker-list"].innerHTML;
const selectNames = [...listHtml.matchAll(/data-picker-select="([^"]+)"/g)]
  .map((m) => m[1]);
check("ピッカーが当選議員480人全員を表示する（200人超に到達可能）",
  selectNames.length === 480 &&
  new Set(selectNames).size === 480 &&
  selectNames.includes("鳩山由紀夫") &&
  selectNames.indexOf("鳩山由紀夫") >= 200 &&
  elements["picker-note"].textContent === "該当 480人（全員表示）",
  `(表示${selectNames.length}人・鳩山由紀夫は${selectNames.indexOf("鳩山由紀夫") + 1}人目)`);

// 200人目以降の鳩山由紀夫の「選択」ボタンを実際に押して選べる
const hatoyamaButton = elements["picker-list"]
  .querySelectorAll("[data-picker-select]")
  .find((b) => b.dataset.pickerSelect === "鳩山由紀夫");
if (hatoyamaButton && hatoyamaButton._click) hatoyamaButton._click();
check("鳩山由紀夫の選択ボタンを押すと投票先として選べる",
  !!hatoyamaButton && chosen !== null && chosen.name === "鳩山由紀夫" &&
  elements["picker-modal"].classList._hidden === true);
// 以後のフィルタ確認のため、同じプールで開き直す
pickerApi.openPicker({
  title: "共産党 の投票先候補者を選択",
  pool: elected,
  onSelect: () => {},
});

// 政党フィルタで絞り込むことも引き続きできる（任意の絞り込み）
elements["picker-party"].value = "共産党";
pickerApi.renderPickerList();
const jcpNames = [...elements["picker-list"].innerHTML
  .matchAll(/data-picker-select="([^"]+)"/g)].map((m) => m[1]);
check("政党フィルタで共産党のみに絞り込める（9人）",
  jcpNames.length === 9 &&
  elements["picker-note"].textContent === "該当 9人（全員表示）",
  JSON.stringify(jcpNames));
elements["picker-party"].value = "";
pickerApi.renderPickerList();
check("フィルタを全政党に戻すと480人全員が再び表示される",
  [...elements["picker-list"].innerHTML
    .matchAll(/data-picker-select="([^"]+)"/g)].length === 480);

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

console.log(ok ? "\n首班指名ピッカー検証: 全項目OK" : "\n首班指名ピッカー検証: NGあり");
process.exit(ok ? 0 : 1);
