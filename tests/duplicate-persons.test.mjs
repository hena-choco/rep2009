// 重複人物（参院から衆院へ転じた3人）の扱いと、人物照合のID基準化の検証
// 実行: node tests/duplicate-persons.test.mjs
//
// 浅尾慶一郎・青木愛・田中康夫は解散時点では参議院議員だが2009年衆院選に
// 立候補している。首班指名・決選投票・組閣のプールと参院集計（党派別
// 票数・母数・過半数）では参院側レコードを除き、候補者調整で不出馬に
// 切り替えた場合だけ参院議員として戻す。あわせて、人物キーを候補者ID・
// 参院ID優先にし、同名の別人と氏名表記の違う同一人物（解散前衆院と
// 候補者）の再任照合・内閣構成サマリーの兼任一意化がID基準になることを
// 確認する。app.js の実関数を取り出して実行する。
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

const MEMBER_GROUP = { "自由民主党": "ldp", "民主党": "dpj",
  "公明党": "komei", "社会民主党": "sdp", "日本共産党": "jcp",
  "国民新党": "pnp", "新党日本": "nippon", "新党大地": "daichi",
  "改革クラブ": "shoha", "沖縄社会大衆党": "sdp", "無所属": "ind" };
const LINKS = data.senateHouseCandidates;
const TRANSFERRED = [
  { name: "浅尾慶一郎", senateId: "senate-026", candidateId: "kanagawa-4-2" },
  { name: "青木愛", senateId: "senate-222", candidateId: "tokyo-12-3" },
  { name: "田中康夫", senateId: "senate-235", candidateId: "hyogo-8-3" },
];

// ---- 対応表データ ----
const candidateById = {};
for (const d of data.constituencies) {
  for (const c of d.candidates) candidateById[c.id] = c;
}
const senateById = Object.fromEntries(data.senateMembers.map((m) => [m.id, m]));
check("対応表は参院から衆院へ転じた3人の参院ID・候補者IDを持つ",
  LINKS.length === 3 &&
  TRANSFERRED.every((t) => LINKS.some((l) =>
    l.name === t.name && l.senateId === t.senateId &&
    l.candidateId === t.candidateId)) &&
  TRANSFERRED.every((t) =>
    senateById[t.senateId].name === t.name &&
    candidateById[t.candidateId].name === t.name &&
    candidateById[t.candidateId].dual === true),
  JSON.stringify(LINKS));

// ---- エンジン: 除外と参院集計 ----
const excludedDefault = engine.excludedSenateIds(LINKS, {});
check("無変更時は3人とも参院側レコードが除外対象",
  TRANSFERRED.every((t) => excludedDefault[t.senateId]) &&
  Object.keys(excludedDefault).length === 3);
const tallyDefault = engine.senateTally(
  data.senateMembers, LINKS, {}, MEMBER_GROUP);
check("参院集計（無変更）: 実数238人・民主106・新党日本0・自民82・公明21",
  Object.values(tallyDefault).reduce((a, n) => a + n, 0) === 238 &&
  tallyDefault.dpj === 106 && !tallyDefault.nippon &&
  tallyDefault.ldp === 82 && tallyDefault.komei === 21 &&
  tallyDefault.sdp === 6 && tallyDefault.pnp === 4,
  JSON.stringify(tallyDefault));
const tallyTanakaWithdrawn = engine.senateTally(data.senateMembers, LINKS,
  { "hyogo-8-3": true }, MEMBER_GROUP);
check("田中康夫だけ不出馬: 参院実数239人・新党日本1に戻る（民主は106のまま）",
  Object.values(tallyTanakaWithdrawn).reduce((a, n) => a + n, 0) === 239 &&
  tallyTanakaWithdrawn.nippon === 1 && tallyTanakaWithdrawn.dpj === 106,
  JSON.stringify(tallyTanakaWithdrawn));
const allWithdrawn = Object.fromEntries(
  TRANSFERRED.map((t) => [t.candidateId, true]));
const tallyAllWithdrawn = engine.senateTally(
  data.senateMembers, LINKS, allWithdrawn, MEMBER_GROUP);
check("3人とも不出馬: 参院実数241人・民主108・新党日本1に戻る",
  Object.values(tallyAllWithdrawn).reduce((a, n) => a + n, 0) === 241 &&
  tallyAllWithdrawn.dpj === 108 && tallyAllWithdrawn.nippon === 1 &&
  Object.keys(engine.excludedSenateIds(LINKS, allWithdrawn)).length === 0,
  JSON.stringify(tallyAllWithdrawn));

// ---- app.js の実関数（プール・集計・ピッカー）----
const groupById = Object.fromEntries(
  engine.DISPLAY_GROUPS.map((g) => [g.id, g]));
// app.js の buildMemberPool と同じ形（解散前衆院478人＋参院241人）
const memberPool = [
  ...data.houseMembers.map((m) => ({ name: m.name, house: "衆",
    partyName: m.party, caucus: m.caucus || "",
    constituency: m.constituency || m.proportionalBlock || "",
    group: MEMBER_GROUP[m.party] || "ind",
    candidateId: m.candidateId2009 || undefined,
    reading: (data.profiles[m.candidateId2009] || {}).reading,
    wins: null, age: null, female: m.female, traits: [] })),
  ...data.senateMembers.map((m) => ({ name: m.name, house: "参",
    partyName: m.party, caucus: m.group || "",
    constituency: m.constituency || "",
    group: MEMBER_GROUP[m.party] || "ind", senateId: m.id,
    reading: (data.senateProfiles[m.id] || {}).reading,
    wins: null, age: null, female: m.female, traits: [] })),
];
function makeElement() {
  return {
    value: "", innerHTML: "", textContent: "",
    classList: { _hidden: true,
      add(c) { if (c === "hidden") this._hidden = true; },
      remove(c) { if (c === "hidden") this._hidden = false; } },
    addEventListener() {},
    querySelectorAll(selector) {
      if (selector !== "[data-picker-select]") return [];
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
const state = { withdrawn: {} };
const appApi = new Function(
  "data", "engine", "state", "GROUPS", "groupById", "MEMBER_PARTY_GROUP",
  "memberPool", "personTraits", "cabinetExperienceOf", "document", "esc",
  "partyTag", "traitTagsHtml", "fillTraitFilter",
  `"use strict";
   var pickerState = null;
   ${extractFunction("peopleByKey")}
   ${extractFunction("findPersonByRow")}
   ${extractFunction("matchesTraitFilter")}
   ${extractFunction("sortPeople")}
   ${extractFunction("otherPostsByPerson")}
   ${extractFunction("openPicker")}
   ${extractFunction("closePicker")}
   ${extractFunction("renderPickerList")}
   ${extractFunction("electedMembers")}
   ${extractFunction("activeSenatePool")}
   ${extractFunction("senateTally")}
   ${extractFunction("nomineeMembers")}
   ${extractFunction("formationPool")}
   return { peopleByKey, findPersonByRow, otherPostsByPerson, openPicker,
     electedMembers, activeSenatePool, senateTally, nomineeMembers,
     formationPool };`
)(
  data, engine, state, engine.DISPLAY_GROUPS, groupById, MEMBER_GROUP,
  memberPool, () => [], () => null, documentStub,
  (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])),
  () => "", () => "",
  (el) => { el.innerHTML = '<option value="">全特性</option>'; }
);
const rowsOf = (pool, name) => pool.filter((m) => m.name === name);

// 解散前の内閣編成・議員データは現行どおり（参院241人を含む719人）
check("解散前プールは現行どおり719人で3人は参院議員として1行ずつ",
  memberPool.length === 719 &&
  TRANSFERRED.every((t) => {
    const rows = rowsOf(memberPool, t.name);
    return rows.length === 1 && rows[0].house === "参" &&
      rows[0].senateId === t.senateId;
  }) &&
  appJs.includes("pool: memberPool,"));

// ---- 無変更時: 史実議席・首班指名デフォルト・プール ----
const base = engine.simulate(data, {});
const houseTally = Object.fromEntries(
  Object.entries(base.tally).map(([g, t]) => [g, t.total]));
check("無変更で史実議席を完全再現（総480・民主308・自民119ほか）",
  JSON.stringify(houseTally) === JSON.stringify({ dpj: 308, ldp: 119,
    komei: 21, jcp: 9, sdp: 7, your: 5, pnp: 3, nippon: 1, daichi: 1,
    hrp: 0, shoha: 0, ind: 6 }),
  JSON.stringify(houseTally));
const nominees = appApi.nomineeMembers(base);
check("指名対象718人で3人は当選衆院議員として1行ずつ（参院行なし）",
  nominees.length === 718 &&
  nominees.filter((m) => m.house === "衆").length === 480 &&
  nominees.filter((m) => m.house === "参").length === 238 &&
  TRANSFERRED.every((t) => {
    const rows = rowsOf(nominees, t.name);
    return rows.length === 1 && rows[0].house === "衆" &&
      rows[0].candidateId === t.candidateId && !rows[0].senateId;
  }));
const appTally = appApi.senateTally();
check("app.js の参院集計も実数238人（民主106・新党日本0）",
  Object.values(appTally).reduce((a, n) => a + n, 0) === 238 &&
  appTally.dpj === 106 && appTally.nippon === 0,
  JSON.stringify(appTally));
const pmDefault = engine.pmElection(houseTally, appTally,
  { dpj: "鳩山由紀夫", ldp: "麻生太郎", komei: "山口那津男",
    jcp: "志位和夫", sdp: "鳩山由紀夫", your: "渡辺喜美",
    pnp: "鳩山由紀夫", nippon: "田中康夫", daichi: "鈴木宗男",
    shoha: "渡辺秀央", ind: "平沼赳夫" }, {});
check("首班指名デフォルト維持: 鳩山由紀夫衆318票・参116票（母数238・過半数120）",
  pmDefault.winner === "鳩山由紀夫" &&
  pmDefault.house.round1["鳩山由紀夫"] === 318 &&
  pmDefault.senate.round1["鳩山由紀夫"] === 116 &&
  pmDefault.senate.total === 238 && pmDefault.senate.majority === 120 &&
  pmDefault.senate.winner === "鳩山由紀夫");

// ピッカーに同一人物が2行出ない
appApi.openPicker({ title: "投票先候補者を選択", pool: nominees,
  onSelect: () => {} });
const pickerHtml = elements["picker-list"].innerHTML;
const pickerKeys = [...pickerHtml.matchAll(/data-picker-select="([^"]+)"/g)]
  .map((m) => m[1]);
check("ピッカーは718行で3人は各1行・人物キーの重複なし",
  pickerKeys.length === 718 && new Set(pickerKeys).size === 718 &&
  TRANSFERRED.every((t) =>
    pickerHtml.split(`<strong>${t.name}</strong>`).length - 1 === 1 &&
    pickerKeys.includes(`candidate:${t.candidateId}`) &&
    !pickerKeys.includes(`senate:${t.senateId}`)) &&
  elements["picker-note"].textContent === "該当 718人（全員表示）");

// 組閣プールでも3人は当選衆院議員として1行ずつ
const elected = appApi.electedMembers(base);
const formation = appApi.formationPool(
  { winner: "鳩山由紀夫",
    nominatingParties: ["dpj", "sdp", "pnp", "your", "nippon"] }, elected);
check("組閣プールで3人は当選衆院議員として1行ずつ（参院行なし）",
  TRANSFERRED.every((t) => {
    const rows = rowsOf(formation, t.name);
    return rows.length === 1 && rows[0].house === "衆" &&
      rows[0].candidateId === t.candidateId;
  }));

// ---- 不出馬切替で参院に戻る ----
state.withdrawn = { "hyogo-8-3": true };
const tanakaResult = engine.simulate(data, { withdrawn: state.withdrawn });
const tanakaNominees = appApi.nomineeMembers(tanakaResult);
const tanakaTally = appApi.senateTally();
check("田中康夫を不出馬にすると参院議員としてプール・集計に戻る",
  rowsOf(tanakaNominees, "田中康夫").length === 1 &&
  rowsOf(tanakaNominees, "田中康夫")[0].house === "参" &&
  rowsOf(tanakaNominees, "田中康夫")[0].senateId === "senate-235" &&
  rowsOf(tanakaNominees, "青木愛")[0].house === "衆" &&
  rowsOf(tanakaNominees, "浅尾慶一郎")[0].house === "衆" &&
  Object.values(tanakaTally).reduce((a, n) => a + n, 0) === 239 &&
  tanakaTally.nippon === 1 && tanakaTally.dpj === 106);
const tanakaFormation = appApi.formationPool(
  { winner: "鳩山由紀夫", nominatingParties: ["dpj", "nippon"] },
  appApi.electedMembers(tanakaResult));
check("田中康夫不出馬時は組閣プールにも参院議員として1行だけ入る",
  rowsOf(tanakaFormation, "田中康夫").length === 1 &&
  rowsOf(tanakaFormation, "田中康夫")[0].house === "参" &&
  rowsOf(tanakaFormation, "田中康夫")[0].group === "nippon");

state.withdrawn = { ...allWithdrawn };
const withdrawnResult = engine.simulate(data, { withdrawn: state.withdrawn });
const withdrawnNominees = appApi.nomineeMembers(withdrawnResult);
const withdrawnTally = appApi.senateTally();
check("3人とも不出馬: 指名対象721人（衆480＋参241）で各1行・参院集計241人",
  withdrawnNominees.length === 721 &&
  withdrawnNominees.filter((m) => m.house === "衆").length === 480 &&
  withdrawnNominees.filter((m) => m.house === "参").length === 241 &&
  TRANSFERRED.every((t) => {
    const rows = rowsOf(withdrawnNominees, t.name);
    return rows.length === 1 && rows[0].house === "参" &&
      rows[0].senateId === t.senateId;
  }) &&
  Object.values(withdrawnTally).reduce((a, n) => a + n, 0) === 241 &&
  withdrawnTally.dpj === 108 && withdrawnTally.nippon === 1);
state.withdrawn = {};

// ---- 同名の別人: ピッカー選択・兼任バッジ ----
const sameNamePool = [
  { name: "同名太郎", house: "衆", partyName: "民主党", caucus: "",
    constituency: "東京第1区", group: "dpj", candidateId: "same-a",
    reading: "どうめいたろう", wins: 1, age: 50, female: false, traits: [] },
  { name: "同名太郎", house: "衆", partyName: "自民党", caucus: "",
    constituency: "大阪第1区", group: "ldp", candidateId: "same-b",
    reading: "どうめいたろう", wins: 2, age: 60, female: false, traits: [] },
];
const assignments = appApi.otherPostsByPerson(
  [{ post: "財務大臣", member: "同名太郎", candidateId: "same-a" }],
  "member", 99);
let chosenSameName = null;
appApi.openPicker({ title: "大臣を選択", pool: sameNamePool, assignments,
  onSelect: (m) => { chosenSameName = m; } });
const sameNameHtml = elements["picker-list"].innerHTML;
const sameNameButtons = elements["picker-list"]
  .querySelectorAll("[data-picker-select]");
const buttonB = sameNameButtons.find(
  (b) => b.dataset.pickerSelect === "candidate:same-b");
if (buttonB && buttonB._click) buttonB._click();
check("同名の別人はピッカーでそれぞれ選択でき、兼任バッジは本人だけに付く",
  sameNameButtons.length === 2 &&
  (sameNameHtml.split("兼任中（他1ポスト）").length - 1) === 1 &&
  chosenSameName !== null && chosenSameName.candidateId === "same-b" &&
  chosenSameName.constituency === "大阪第1区");

// ---- 再任照合: 氏名表記の違う同一人物（当選者9人）----
const winnerIds = new Set(elected.map((m) => m.candidateId));
const notationDiffs = data.houseMembers
  .filter((m) => m.candidateId2009 && candidateById[m.candidateId2009] &&
    candidateById[m.candidateId2009].name !== m.name &&
    winnerIds.has(m.candidateId2009))
  .map((m) => ({ preName: m.name,
    candidateName: candidateById[m.candidateId2009].name,
    candidateId: m.candidateId2009 }));
const ministryPosts = ["総務大臣", "法務大臣", "外務大臣", "財務大臣",
  "文部科学大臣", "厚生労働大臣", "農林水産大臣", "経済産業大臣",
  "国土交通大臣"];
const notationPool = [
  { name: "勝者", house: "衆", group: "dpj", candidateId: "winner-1",
    wins: 5, traits: [] },
  ...notationDiffs.map((d) => ({ name: d.candidateName, house: "衆",
    group: "dpj", candidateId: d.candidateId, wins: 1, traits: [] })),
];
const notationRows = engine.proposeFormationCabinet({
  winner: "勝者",
  preCabinet: notationDiffs.map((d, i) => ({ post: ministryPosts[i],
    name: d.preName, group: "dpj", candidateId: d.candidateId })),
  pool: notationPool, senateHouseCandidates: LINKS });
check("氏名表記の違う当選者9人は候補者IDで再任照合できる",
  notationDiffs.length === 9 &&
  notationDiffs.every((d, i) => {
    const row = notationRows.find((r) => r.post === ministryPosts[i]);
    return row.member === d.candidateName &&
      row.candidateId === d.candidateId && row.source === "reappointed";
  }),
  notationDiffs.map((d) => `${d.preName}→${d.candidateName}`).join("、"));

// ---- 再任照合: 同名の別人・参院から転じた人 ----
const sameNameFormationPool = [
  { name: "同名太郎", house: "衆", group: "dpj", candidateId: "same-a",
    wins: 5, age: 50, female: false, cabinetExperience: true, traits: [] },
  { name: "同名太郎", house: "衆", group: "ldp", candidateId: "same-b",
    wins: 2, age: 60, female: false, cabinetExperience: false,
    traits: ["cabinet", "finance"] },
];
const sameNameRows = engine.proposeFormationCabinet({
  winner: "同名太郎",
  preCabinet: [{ post: "財務大臣", name: "同名太郎", group: "ldp",
    candidateId: "same-b" }],
  pool: sameNameFormationPool, senateHouseCandidates: LINKS });
const sameNameByPost = Object.fromEntries(
  sameNameRows.map((r) => [r.post, r]));
check("同名でもIDが違う別人は勝者と区別して再任できる",
  sameNameByPost["内閣総理大臣"].candidateId === "same-a" &&
  sameNameByPost["財務大臣"].candidateId === "same-b" &&
  sameNameByPost["財務大臣"].source === "reappointed");
const noMatchRows = engine.proposeFormationCabinet({
  winner: "勝者",
  preCabinet: [{ post: "財務大臣", name: "同名太郎", group: "dpj",
    candidateId: "same-x" }],
  pool: [{ name: "勝者", house: "衆", group: "dpj",
      candidateId: "winner-1", wins: 5, traits: [] },
    { name: "同名太郎", house: "衆", group: "ldp",
      candidateId: "same-b", wins: 2, traits: [] }],
  senateHouseCandidates: LINKS });
check("同名でもIDが違う人は再任されない（母体外の同名者を置かない）",
  noMatchRows.find((r) => r.post === "財務大臣").member === "");

const transferRows = engine.proposeFormationCabinet({
  winner: "鳩山由紀夫",
  preCabinet: [{ post: "財務大臣", name: "田中康夫", group: "nippon",
    senateId: "senate-235" }],
  pool: [{ name: "鳩山由紀夫", house: "衆", group: "dpj",
      candidateId: "tokyo-4-1", wins: 9, traits: [] },
    { name: "田中康夫", house: "衆", group: "nippon",
      candidateId: "hyogo-8-3", wins: 1, traits: [] }],
  senateHouseCandidates: LINKS });
const transferBackRows = engine.proposeFormationCabinet({
  winner: "鳩山由紀夫",
  preCabinet: [{ post: "財務大臣", name: "田中康夫", group: "nippon",
    candidateId: "hyogo-8-3" }],
  pool: [{ name: "鳩山由紀夫", house: "衆", group: "dpj",
      candidateId: "tokyo-4-1", wins: 9, traits: [] },
    { name: "田中康夫", house: "参", group: "nippon",
      senateId: "senate-235", wins: 1, traits: [] }],
  senateHouseCandidates: LINKS });
check("転じた人は対応表で参院ID・候補者IDの両方向に再任照合できる",
  transferRows.find((r) => r.post === "財務大臣").candidateId === "hyogo-8-3" &&
  transferRows.find((r) => r.post === "財務大臣").source === "reappointed" &&
  transferBackRows.find((r) => r.post === "財務大臣").senateId === "senate-235" &&
  transferBackRows.find((r) => r.post === "財務大臣").source === "reappointed");

// ---- 内閣構成サマリーの兼任一意化（ID基準）----
const summaryPeople = appApi.peopleByKey(sameNameFormationPool);
const summary = engine.cabinetSummary(
  [{ post: "内閣総理大臣", member: "同名太郎", candidateId: "same-a" },
   { post: "財務大臣", member: "同名太郎", candidateId: "same-b" },
   { post: "副総理", member: "同名太郎", candidateId: "same-b" }],
  summaryPeople);
check("構成サマリーは同名の別人を2人と数え、兼任は1人として数える",
  summary.count === 2 && summary.posts === 3 &&
  summary.averageAge === 55 && summary.knownAge === 2 &&
  summary.byGroup.dpj === 1 && summary.byGroup.ldp === 1 &&
  summary.cabinetExperienced === 1 && summary.firstTime === 1,
  JSON.stringify(summary));
const legacySummary = engine.cabinetSummary(
  [{ post: "内閣総理大臣", member: "同名太郎" },
   { post: "財務大臣", member: "同名太郎" }],
  summaryPeople);
check("IDのない旧設定の行は氏名で一意化する（読み込み互換）",
  legacySummary.count === 1 && legacySummary.posts === 2);

// ---- 設定形式は氏名保存のまま ----
check("設定はversion 12・氏名保存のまま（組閣行のIDは保存時に落とす）",
  /version: 12/.test(appJs) &&
  appJs.includes("formationCabinet: state.formationCabinet") &&
  appJs.includes('return { post: row.post, member: row.member || "",') &&
  appJs.includes("pmVotes: state.pmVotes, pmRunoffVotes: state.pmRunoffVotes") &&
  appJs.includes("senateHouseCandidates: data.senateHouseCandidates"));

console.log(ok ? "\n重複人物検証: 全項目OK" : "\n重複人物検証: NGあり");
process.exit(ok ? 0 : 1);
