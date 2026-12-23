// 開票速報演出の検証: 確定順序を最後まで消化した集計が史実議席と一致するか
// 実行: node app/tests/counting.test.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const engine = require("../js/engine.js");
const counting = require("../js/counting.js");

const dataJs = readFileSync(new URL("../js/data.js", import.meta.url), "utf8");
const sandbox = { window: {} };
vm.runInNewContext(dataJs, sandbox);
const data = sandbox.window.SIM_DATA;

let ok = true;
function check(label, cond) {
  console.log(`${label}: ${cond ? "OK" : "NG"}`);
  if (!cond) ok = false;
}

// 無変更条件（史実再現）
const result = engine.simulate(data, {});
const timeline = counting.buildTimeline(result, engine);
const districtEvents = timeline.events.filter((e) => e.type === "district");
const prEvents = timeline.events.filter((e) => e.type === "pr");
check(`小選挙区イベント数 300 (実際 ${districtEvents.length})`, districtEvents.length === 300);
check(`比例ブロックイベント数 11 (実際 ${prEvents.length})`, prEvents.length === 11);
check("イベントが時刻順", timeline.events.every((e, i, a) => i === 0 || a[i - 1].minute <= e.minute));
check(`最終確定 ${counting.clockLabel(timeline.finalMinute)}`, timeline.finalMinute > 0 && timeline.finalMinute <= 340);

const expected = { dpj: 308, ldp: 119, komei: 21, jcp: 9, sdp: 7, your: 5, pnp: 3,
  nippon: 1, daichi: 1, hrp: 0, shoha: 0, ind: 6 };
const final = counting.tallyAt(timeline, timeline.finalMinute, engine);
for (const g of engine.DISPLAY_GROUPS) {
  check(`最終議席 ${g.name} ${final.tally[g.id]} (期待 ${expected[g.id]})`,
    final.tally[g.id] === expected[g.id]);
}
check(`総議席 480 (実際 ${final.seats})`, final.seats === 480);

// 途中経過は単調増加で、最終値を超えない
let prev = 0, monotonic = true;
for (let m = 0; m <= timeline.finalMinute; m += 10) {
  const t = counting.tallyAt(timeline, m, engine);
  if (t.seats < prev || t.seats > 480) monotonic = false;
  prev = t.seats;
}
check("途中経過の確定議席が単調増加", monotonic);

// テロップ
const tickers = timeline.events.flatMap((e) => e.tickers);
console.log("--- テロップ（抜粋） ---");
tickers.slice(0, 30).forEach((t) => console.log("  " + t));
check("テロップ: 民主単独過半数", tickers.some((t) => t.includes("民主党、単独過半数241議席を確保")));
check("テロップ: 自民120議席に届かず", tickers.some((t) => t.includes("自民党、120議席に届かず")));
check("テロップ: 民主308議席到達", tickers.some((t) => t.includes("民主党、308議席に到達")));
check("テロップ: 公明党代表の落選（現職閣僚の完全落選は史実では0人）", tickers.some((t) => t.includes("太田昭宏氏") && t.includes("落選確実")));
check("テロップ: 全議席確定", tickers.some((t) => t.includes("全480議席が確定")));

// 史実と違う結果でも破綻しない（民主支持率2倍）
const moved = engine.simulate(data, { supportFactors: { dpj: 2.0 } });
const movedTimeline = counting.buildTimeline(moved, engine);
const movedFinal = counting.tallyAt(movedTimeline, movedTimeline.finalMinute, engine);
check(`民主2倍時も最終集計がエンジンと一致 (民主 ${movedFinal.tally.dpj} = ${moved.tally.dpj.total})`,
  engine.DISPLAY_GROUPS.every((g) => movedFinal.tally[g.id] === moved.tally[g.id].total));
const movedTickers = movedTimeline.events.flatMap((e) => e.tickers);
check("民主2倍時テロップ: 民主308議席到達", movedTickers.some((t) => t.includes("民主党、308議席に到達")));

// 比例ブロック表示サマリー: セル総数180・当選者数がエンジンと一致
const prSummary = counting.prBlockSummary(result, engine);
check(`比例ブロック表示: 11ブロック (実際 ${prSummary.length})`, prSummary.length === 11);
check(`比例セル総数 180 (実際 ${prSummary.reduce((a, b) => a + b.cells.length, 0)})`,
  prSummary.reduce((a, b) => a + b.cells.length, 0) === 180);
const prCellWinners = prSummary.flatMap((b) => b.cells).filter(Boolean);
check(`比例当選者セル数 180 (実際 ${prCellWinners.length})`, prCellWinners.length === 180);
for (const g of engine.DISPLAY_GROUPS) {
  const n = prCellWinners.filter((c) => c.group === g.id).length;
  check(`比例セル ${g.name} ${n} (エンジン ${result.tally[g.id].pr})`,
    n === result.tally[g.id].pr);
}
check("比例ブロック別: 定数とセル数が一致し得票率・配分議席を持つ",
  prSummary.every((b) => b.cells.length === b.seats &&
    b.parties.every((pr) => typeof pr.votesShare === "number" && typeof pr.seats === "number")));

console.log(ok ? "\n全項目OK" : "\nNGあり");
process.exit(ok ? 0 : 1);
