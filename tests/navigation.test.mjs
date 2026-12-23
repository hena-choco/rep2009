// ナビゲーション整理（7項目）と画面統合の検証
// 実行: node tests/navigation.test.mjs
import { readFileSync } from "node:fs";

const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const appJs = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");

let ok = true;
function check(label, cond) {
  console.log(`${label}: ${cond ? "OK" : "NG"}`);
  if (!cond) ok = false;
}

// 1. ナビは7項目で、指定の順序・名称
const tabs = [...indexHtml.matchAll(/<button data-screen="([^"]+)"[^>]*>([^<]+)<\/button>/g)]
  .map((m) => [m[1], m[2]]);
check("ナビ7項目: 内閣編成→候補者調整→比例名簿→支持率・政策→開票→首班指名→議員データ",
  JSON.stringify(tabs) === JSON.stringify([
    ["cabinet-pre", "内閣編成"], ["candidates", "候補者調整"],
    ["prlists", "比例名簿"], ["support", "支持率・政策"],
    ["counting", "開票"], ["pm", "首班指名"], ["members", "議員データ"]
  ]));

// 2. 画面セクションも7つで、議員データが末尾
const sections = [...indexHtml.matchAll(/<section id="screen-([^"]+)"/g)].map((m) => m[1]);
check("画面セクション7つ・議員データ末尾（旧results/formation画面なし）",
  JSON.stringify(sections) === JSON.stringify([
    "cabinet-pre", "candidates", "prlists", "support",
    "counting", "pm", "members"
  ]));

// 3. 開票は画面内で速報／結果を切り替える
check("開票: 速報／結果の切替ボタンと両表示領域がある",
  indexHtml.includes('data-counting-view="live"') &&
  indexHtml.includes('data-counting-view="results"') &&
  indexHtml.includes('id="counting-live"') &&
  indexHtml.includes('id="counting-results"') &&
  indexHtml.includes('id="counting-to-results"') &&
  indexHtml.includes('id="seat-board"'));
check("開票: 切替と終了後の結果表示への遷移が実装されている",
  appJs.includes("function setCountingView(view)") &&
  appJs.includes('setCountingView("results")') &&
  appJs.includes('if (countingView === "results") renderResults();') &&
  !appJs.includes('data-screen="results"'));

// 4. 首班指名は首班指名選挙→組閣の2段構成
const pmVoteAt = indexHtml.indexOf('id="pm-stage-vote"');
const formationAt = indexHtml.indexOf('id="pm-stage-formation"');
check("首班指名: 首班指名選挙（上段）→組閣（下段）の2段構成",
  pmVoteAt >= 0 && formationAt > pmVoteAt &&
  indexHtml.includes("<h3>首班指名選挙</h3>") &&
  indexHtml.includes("<h3>組閣</h3>") &&
  indexHtml.includes('id="pm-vote"') &&
  indexHtml.includes('id="cabinet-posts"'));
check("首班指名: 結果から組閣段へ進む流れと両段の再描画がある",
  appJs.includes("function renderPmAndFormation()") &&
  appJs.includes('document.getElementById("pm-stage-formation")') &&
  !appJs.includes('data-screen="formation"'));

// 5. 支持率・政策は2017年版構成（支持率／固定票／思想座標）で説明は短い
check("支持率・政策: 3部構成のコンテナがある",
  indexHtml.includes('id="sliders"') &&
  indexHtml.includes('id="fixed-vote-sliders"') &&
  indexHtml.includes('id="ideology-sliders"') &&
  indexHtml.includes('id="transfer-example"'));
check("支持率・政策: 説明は各項目1行程度で仮定・暫定評価を明記",
  indexHtml.includes("初期値は仮定です。自由に変更できます。") &&
  indexHtml.includes("座標は公約に基づく暫定評価です") &&
  !indexHtml.includes("絶対に動かない票"));

// 6. 旧ディープリンク（#results / #formation）の別名が残る
check("旧画面名results/formationを別名として受け付ける",
  appJs.includes('if (screen === "results") { screen = "counting"; sub = "results"; }') &&
  appJs.includes('if (screen === "formation") { screen = "pm"; sub = "formation"; }') &&
  appJs.includes("applyHash();"));

// 7. READMEの画面構成も新ナビに一致する
check("README: 7項目の画面構成が明記されている",
  readme.includes("内閣編成 → 候補者調整 → 比例名簿 → 支持率・政策 → 開票 → 首班指名 → 議員データ"));

console.log(ok ? "\nナビゲーション検証: 全項目OK" : "\nナビゲーション検証: NGあり");
process.exit(ok ? 0 : 1);
