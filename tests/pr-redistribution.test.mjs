// 比例名簿不足時の議席再配分の検証
// 実際の制度どおり、名簿候補者数を上限としてドント方式で配分し、
// あふれた議席は他党へ再配分されることを確認する。
// 実行: node tests/pr-redistribution.test.mjs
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
function total(r) {
  return Object.values(r.tally).reduce((a, t) => a + t.total, 0);
}
function prTotal(r) {
  return Object.values(r.tally).reduce((a, t) => a + t.pr, 0);
}
// 全ブロックで配分議席数=当選者数、政党議席が名簿上限以内、ブロック定数を満たす
function blocksConsistent(r) {
  return r.blockResults.every((br) => {
    const parties = Object.values(br.partyResults);
    const seats = parties.reduce((a, p) => a + p.seats, 0);
    const winners = parties.reduce((a, p) => a + p.winners.length, 0);
    return seats === br.block.seats && winners === br.block.seats &&
      parties.every((p) => p.seats <= p.cap && p.seats === p.winners.length);
  });
}

// 0. 無変更で史実再現
const base = engine.simulate(data, {});
check("無変更: 総480議席・比例180議席", total(base) === 480 && prTotal(base) === 180);
check("無変更: 民主308・自民119・公明21・共産9・社民7・みんな5・国民新3・新党日本1・大地1・無所属6",
  base.tally.dpj.total === 308 && base.tally.ldp.total === 119 &&
  base.tally.komei.total === 21 && base.tally.jcp.total === 9 &&
  base.tally.sdp.total === 7 && base.tally.your.total === 5 &&
  base.tally.pnp.total === 3 && base.tally.nippon.total === 1 &&
  base.tally.daichi.total === 1 && base.tally.ind.total === 6);
check("無変更: 全ブロックで配分=当選者数・上限以内", blocksConsistent(base));

// 1. 民主支持率5倍: 小選挙区で勝ちすぎて比例の当選可能候補が枯渇する
//    ブロックが出るが、あふれた議席は他党へ再配分され総480が維持される
const boosted = engine.simulate(data, { supportFactors: { dpj: 5 } });
check("民主5倍: 総480議席を維持", total(boosted) === 480);
check("民主5倍: 比例180議席を維持", prTotal(boosted) === 180);
check("民主5倍: 全ブロックで配分=当選者数・上限以内・定数充足",
  blocksConsistent(boosted));
const cappedDpJ = boosted.blockResults.filter((br) => {
  const p = br.partyResults.dpj;
  return p && p.seats === p.cap && p.votesShare > 50;
});
check(`民主5倍: 名簿上限に達したブロックがある (${cappedDpJ.length}ブロック)`,
  cappedDpJ.length > 0);
// 上限に達したブロックでも定数は他党の議席で埋まっている
check("民主5倍: 上限ブロックの定数は他党へ再配分されて充足",
  cappedDpJ.every((br) => {
    const others = Object.entries(br.partyResults)
      .filter(([party]) => party !== "dpj")
      .reduce((a, [, p]) => a + p.seats, 0);
    return br.partyResults.dpj.seats + others === br.block.seats && others > 0;
  }));

// 2. 社民支持率20倍: 名簿の薄い政党が複数ブロックで上限に達する
const sdpBoosted = engine.simulate(data, { supportFactors: { sdp: 20 } });
check("社民20倍: 総480議席を維持", total(sdpBoosted) === 480);
check("社民20倍: 全ブロックで配分=当選者数・上限以内・定数充足",
  blocksConsistent(sdpBoosted));
const cappedSdp = sdpBoosted.blockResults.filter((br) => {
  const p = br.partyResults.sdp;
  return p && p.seats === p.cap && p.seats > 0;
});
check(`社民20倍: 名簿上限に達したブロックがある (${cappedSdp.length}ブロック)`,
  cappedSdp.length > 0);

// 3. 開票速報の比例セル表示: 空席セルが出ず、政党別議席=当選者数
const summary = counting.prBlockSummary(boosted, engine);
const cells = summary.flatMap((bs) => bs.cells);
check(`比例セル: 空席なしで180セル (実際 ${cells.filter(Boolean).length})`,
  cells.length === 180 && cells.every(Boolean));
check("比例セル: 政党別配分議席と当選者数が一致",
  summary.every((bs) => bs.parties.every((p) => p.seats === p.winnerCount)));
const timeline = counting.buildTimeline(boosted, engine);
const finalTally = counting.tallyAt(timeline, timeline.finalMinute, engine);
check("開票速報: 最終集計が総480議席", finalTally.seats === 480);

// 4. 首班指名票数: 衆議院の票数合計が480になる
const houseTally = {};
for (const g of engine.DISPLAY_GROUPS) houseTally[g.id] = boosted.tally[g.id].total;
const pm = engine.pmElection(houseTally, { ldp: 82, dpj: 108, komei: 21, jcp: 7, sdp: 6, pnp: 4, nippon: 1, shoha: 4, ind: 8 },
  { dpj: "野田佳彦", ldp: "安倍晋三" }, {});
const pmTotal = Object.values(pm.house.breakdown1).reduce((a, b) => a + b.total, 0);
check(`首班指名: 衆議院票数合計480 (実際 ${pmTotal})`, pmTotal === 480);

// 5. 極端な場合のみ欠員: 四国ブロックの名簿をほぼ全て無効化すると
//    当選可能候補者数が定数6に満たず、その分だけ欠員になる
const shikokuIds = Object.values(data.proportionalLists.shikoku)
  .flatMap((list) => list.map((e) => e.candidateId));
const prDisabled = {};
shikokuIds.slice(2).forEach((id) => { prDisabled[id] = true; });
const vacant = engine.simulate(data, { prDisabled });
const shikoku = vacant.blockResults.find((br) => br.block.id === "shikoku");
const shikokuWinners = Object.values(shikoku.partyResults)
  .reduce((a, p) => a + p.winners.length, 0);
check(`候補者不足時のみ欠員: 四国は当選者${shikokuWinners}人で定数6未満`,
  shikokuWinners < 6);
check("候補者不足時のみ欠員: 他ブロックは定数充足",
  vacant.blockResults.filter((br) => br.block.id !== "shikoku").every((br) =>
    Object.values(br.partyResults).reduce((a, p) => a + p.winners.length, 0) === br.block.seats));

console.log(ok ? "ALL OK" : "FAILED");
process.exit(ok ? 0 : 1);
