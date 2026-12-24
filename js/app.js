/* 2009衆議院議員選挙シミュレーター UI */
(function () {
  "use strict";
  var data = window.SIM_DATA;
  var engine = window.SimEngine;
  var GROUPS = engine.DISPLAY_GROUPS;
  var groupById = {};
  GROUPS.forEach(function (g) { groupById[g.id] = g; });

  var PARTY_CODES = [
    ["dpj", "民主党"], ["ldp", "自民党"], ["komei", "公明党"], ["jcp", "共産党"],
    ["sdp", "社民党"], ["your", "みんなの党"], ["pnp", "国民新党"], ["nippon", "新党日本"],
    ["daichi", "新党大地"], ["hrp", "幸福実現党"], ["other", "諸派"], ["ind", "無所属"]
  ];
  var MEMBER_PARTY_GROUP = {
    "自由民主党": "ldp", "民主党": "dpj", "公明党": "komei",
    "日本共産党": "jcp", "社会民主党": "sdp", "沖縄社会大衆党": "sdp",
    "国民新党": "pnp", "新党日本": "nippon", "新党大地": "daichi",
    "改革クラブ": "shoha", "無所属": "ind"
  };

  function cloneLineup(lineup) {
    return (lineup || []).map(function (e) {
      var c = {}; Object.keys(e).forEach(function (k) { c[k] = e[k]; }); return c;
    });
  }
  function defaultFixedVoteShares() {
    var out = {};
    GROUPS.forEach(function (g) {
      out[g.id] = engine.FIXED_VOTE_DEFAULTS[g.id];
    });
    return out;
  }
  function defaultShohaFixedVoteShares() {
    var out = {};
    engine.SHOHA_PARTIES.forEach(function (party) {
      out[party.id] = engine.SHOHA_FIXED_VOTE_DEFAULTS[party.id];
    });
    return out;
  }
  // 無所属候補者の固定票割合初期値（新前元による仮定）。候補者別の上書きが
  // なければこの値を使う。
  function indFixedVoteDefault(candidate) {
    var profile = data.profiles[candidate.id];
    var status = (profile && profile.status) || candidate.status;
    var v = engine.independentFixedVoteDefault(status);
    return v === null ? state.fixedVoteShares.ind : v;
  }
  function indFixedVoteValue(candidate) {
    var v = state.indFixedVoteShares[candidate.id];
    return typeof v === "number" && isFinite(v) ? v : indFixedVoteDefault(candidate);
  }
  var STATUS_LABELS = { "現": "現職", "前": "前職", "元": "元職", "新": "新人" };
  function defaultPartyCoordinates() {
    var out = {};
    Object.keys(engine.PARTY_COORDINATES).forEach(function (g) {
      out[g] = engine.PARTY_COORDINATES[g].slice();
    });
    return out;
  }
  var state = {
    support: {},        // groupId -> スライダー値（支持率%）
    supportRef: {},     // groupId -> 基準支持率
    fixedVoteShares: defaultFixedVoteShares(), // groupId -> 固定票割合%（仮定・変更可）
    shohaFixedVoteShares: defaultShohaFixedVoteShares(), // 諸派の政党コード -> 固定票割合%
    indFixedVoteShares: {}, // 無所属候補者ID -> 固定票割合%（上書きのみ。新前元初期値が既定）
    partyCoordinates: defaultPartyCoordinates(), // groupId -> 思想座標[4軸]（暫定評価・変更可）
    withdrawn: {},
    voteAllocations: {}, // candidateId -> {manual: true, shares: {candidateId: %}}
                        // 不出馬候補の票の配分の手動調整分のみ。指定がなければ
                        // 同じ選挙区の残りの候補者全員へ思想座標で自動配分する
                        // （合計80%まで、最低20%は棄権・白票）
    placement: {},      // candidateId -> districtId
    partyOverrides: {}, // candidateId -> partyCode
    extraCandidates: [],// 新規擁立
    prDisabled: {},     // candidateId -> true（比例名簿無効）
    prRanks: {},        // "blockId|partyCode" -> {candidateId: 順位}（同順位可）
    prOrder: {},        // "blockId|partyCode" -> [candidateId]（名簿内の並び順）
    swapSource: null,   // 入れ替え元 candidateId
    moveSource: null,   // 移動元 candidateId
    result: null,
    cabinetLineup: engine.sortCabinetPosts(cloneLineup(engine.HISTORICAL_CABINET)), // 解散前の内閣布陣（建制順）
    pmVotes: {},        // 首班指名: groupId -> 投票先候補者名
    pmRunoffVotes: {},  // 首班指名決選投票: groupId -> 投票先候補者名
    formationCabinet: null // 開票後の組閣 [{post, member, candidateId?, senateId?, source, reason}]。
                           // member は氏名で、IDは画面内の照合用（設定保存時は氏名のみ）。
                           // null=未初期化（初回表示時に自動提案）
  };

  // 支持率の初期値: NHK支持率。ない政党は史実比例得票率を基準値とする
  GROUPS.forEach(function (g) {
    var ref = data.support.reference[g.id];
    if (typeof ref !== "number") {
      ref = g.id === "shoha"
        ? (data.support.calibratedPrShare.kaikakuClub + data.support.calibratedPrShare.honshitsu)
        : g.id === "ind" ? 0.5
        : data.support.calibratedPrShare[g.id] || 0.1;
    }
    state.supportRef[g.id] = ref;
    state.support[g.id] = ref;
  });

  function supportFactors() {
    var f = {};
    GROUPS.forEach(function (g) {
      var ref = state.supportRef[g.id];
      f[g.id] = ref > 0 ? state.support[g.id] / ref : 1;
    });
    return f;
  }

  // ---- 設定の保存・書き出し・読み込み ----
  var SETTINGS_KEY = "rep2009-settings-v2";
  function collectSettings() {
    return {
      // version 3: 大臣ポストは1ポスト1行で、同一人物の複数行は兼任。
      // version 2以前の結合ポスト表記は読み込み時に分割して移行する。
      // version 4: 首班指名で連立相手は連立の首相候補をデフォルトで指名する。
      // version 5: 能力値・内閣補正を廃止。旧設定に残る ability 項目は読み捨てる。
      // version 6: 固定票割合・思想座標・票の移転先/移転率を追加。
      // 旧設定（version 5以前）にはこれらがないため、読み込み時に初期値を補う。
      // version 7: 諸派の党派別・無所属候補者別の固定票割合を追加し、
      // 政党別の固定票割合初期値を更新。旧設定（version 6以前）には
      // 党派別・候補者別の値がないため、読み込み時に初期値を補う
      // （旧グループ値を初期値から変えていた場合はその値を引き継ぐ）。
      // version 8: 思想座標にエネルギー軸を追加。旧設定（エネルギー軸なし）を
      // 読み込む場合は、エネルギー軸に初期値を補う。
      // version 9: 組閣のデフォルト配置（再任＋専門タグ自動提案）を追加し、
      // 各行に source / reason（配置の根拠）を持つ。旧設定（version 8以前）で
      // 組閣が未操作の旧デフォルト（基本14ポスト・首相以外空欄）の場合は
      // 読み込み時に自動提案を適用し、手動配置はそのまま保持する。
      // version 10: 票の移転を「譲る相手を1人選ぶ」方式から、同じ選挙区の
      // 残りの候補者全員への思想座標別自動配分に変更。手動調整分だけを
      // voteAllocations に保存する。旧設定（version 9以前）の voteTransfers
      // （譲る相手指定）は、その相手への一本化配分として移行する。
      // version 11: 思想座標を4軸（経済・安全保障・価値観・エネルギー）に
      // 変更。旧設定（version 10以前）の座標配列は2番目の要素を除いて
      // 読み込み、version 7以前はエネルギー軸に初期値を補う。手動配分は不変。
      // version 12: 首班指名の指名対象に参議院議員を追加し、党首デフォルトを
      // 更新（社民＝福島瑞穂など）。旧設定（version 11以前）で旧デフォルトの
      // ままだった公明・無所属の投票先は新デフォルトへ移行し、手動で変えた
      // 投票先（参院議員への投票先を含む）はそのまま保持する。
      version: 12, support: state.support,
      fixedVoteShares: state.fixedVoteShares,
      shohaFixedVoteShares: state.shohaFixedVoteShares,
      indFixedVoteShares: state.indFixedVoteShares,
      partyCoordinates: state.partyCoordinates,
      voteAllocations: state.voteAllocations,
      withdrawn: state.withdrawn, placement: state.placement,
      partyOverrides: state.partyOverrides, extraCandidates: state.extraCandidates,
      prDisabled: state.prDisabled, prRanks: state.prRanks, prOrder: state.prOrder,
      cabinetLineup: state.cabinetLineup,
      pmVotes: state.pmVotes, pmRunoffVotes: state.pmRunoffVotes,
      // 組閣行の候補者ID・参院IDは画面内の照合用で、設定形式は従来どおり
      // 氏名保存のままにする（読み込み時は氏名からプールの人物へ結び直す）
      formationCabinet: state.formationCabinet
        ? state.formationCabinet.map(function (row) {
            return { post: row.post, member: row.member || "",
              source: row.source || "", reason: row.reason || "" };
          })
        : null
    };
  }
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(collectSettings())); } catch (e) {}
  }
  function applySettings(c) {
    if (!c || typeof c !== "object") throw new Error("設定形式が不正です");
    if (c.support) GROUPS.forEach(function (g) {
      if (typeof c.support[g.id] === "number") state.support[g.id] = c.support[g.id];
    });
    // 固定票割合・思想座標・票の移転（version 6で追加）。
    // 旧設定にはないため初期値で補い、壊れた値は初期値に戻す。
    state.fixedVoteShares = defaultFixedVoteShares();
    if (c.fixedVoteShares) GROUPS.forEach(function (g) {
      var v = c.fixedVoteShares[g.id];
      if (typeof v === "number" && isFinite(v)) {
        state.fixedVoteShares[g.id] = Math.min(100, Math.max(0, v));
      }
    });
    // version 7で政党別の固定票割合初期値を更新した。旧設定（version 6以前）は
    // 自動保存で旧初期値がそのまま入っているため、旧初期値と一致する項目は
    // 新初期値へ移行し、利用者が変えていた項目はその値を保つ。
    if (!(typeof c.version === "number" && c.version >= 7) && c.fixedVoteShares) {
      var OLD_FIXED_VOTE_DEFAULTS = {
        dpj: 45, ldp: 55, komei: 70, jcp: 70, sdp: 65, your: 25,
        pnp: 60, nippon: 40, daichi: 65, hrp: 70, shoha: 50, ind: 70
      };
      GROUPS.forEach(function (g) {
        if (c.fixedVoteShares[g.id] === OLD_FIXED_VOTE_DEFAULTS[g.id]) {
          state.fixedVoteShares[g.id] = engine.FIXED_VOTE_DEFAULTS[g.id];
        }
      });
    }
    // 諸派の党派別・無所属候補者別の固定票割合（version 7で追加）。
    // 旧設定にはないため初期値で補う。旧設定で諸派・無所属のグループ値を
    // 旧初期値（諸派50・無所属70）から変えていた場合は、その値を
    // 党派別・候補者別へ引き継いで従来の効き方を保つ（旧初期値のまま
    // だった場合は新しい党派別・新前元初期値を適用する）。
    state.shohaFixedVoteShares = defaultShohaFixedVoteShares();
    if (c.shohaFixedVoteShares && typeof c.shohaFixedVoteShares === "object") {
      engine.SHOHA_PARTIES.forEach(function (party) {
        var v = c.shohaFixedVoteShares[party.id];
        if (typeof v === "number" && isFinite(v)) {
          state.shohaFixedVoteShares[party.id] = Math.min(100, Math.max(0, v));
        }
      });
    } else if (c.fixedVoteShares && typeof c.fixedVoteShares.shoha === "number" &&
        isFinite(c.fixedVoteShares.shoha) && c.fixedVoteShares.shoha !== 50) {
      var oldShoha = Math.min(100, Math.max(0, c.fixedVoteShares.shoha));
      engine.SHOHA_PARTIES.forEach(function (party) {
        state.shohaFixedVoteShares[party.id] = oldShoha;
      });
    }
    state.indFixedVoteShares = {};
    if (c.indFixedVoteShares && typeof c.indFixedVoteShares === "object") {
      Object.keys(c.indFixedVoteShares).forEach(function (id) {
        var v = c.indFixedVoteShares[id];
        if (typeof v === "number" && isFinite(v)) {
          state.indFixedVoteShares[id] = Math.min(100, Math.max(0, v));
        }
      });
    } else if (c.fixedVoteShares && typeof c.fixedVoteShares.ind === "number" &&
        isFinite(c.fixedVoteShares.ind) && c.fixedVoteShares.ind !== 70) {
      var oldInd = Math.min(100, Math.max(0, c.fixedVoteShares.ind));
      data.constituencies.forEach(function (d) {
        d.candidates.forEach(function (cand) {
          if (cand.party === "ind") state.indFixedVoteShares[cand.id] = oldInd;
        });
      });
    }
    // 思想座標は4軸（経済・安全保障・価値観・エネルギー）。旧設定
    // （version 10以前）の座標配列は2番目の要素を除いて読み込み、
    // version 7以前（エネルギー軸なし）はエネルギーに初期値を補う。
    state.partyCoordinates = defaultPartyCoordinates();
    if (c.partyCoordinates) Object.keys(state.partyCoordinates).forEach(function (g) {
      var arr = engine.normalizeCoordinateOverride(
        c.partyCoordinates[g], state.partyCoordinates[g], c.version);
      if (!arr) return;
      state.partyCoordinates[g] = state.partyCoordinates[g].map(function (def, i) {
        var v = arr[i];
        return typeof v === "number" && isFinite(v)
          ? Math.min(5, Math.max(-5, v)) : def;
      });
    });
    // 票の配分（version 10で自動配分方式に変更）。保存されるのは
    // 手動調整分のみで、指定のない不出馬候補は自動配分される。
    // 旧設定（version 9以前）の voteTransfers（譲る相手を1人選ぶ方式）は
    // 後段（候補者データ再構築後）で一本化配分へ移行する。
    state.voteAllocations = {};
    if (c.voteAllocations && typeof c.voteAllocations === "object") {
      Object.keys(c.voteAllocations).forEach(function (id) {
        var a = c.voteAllocations[id];
        if (!a || !a.shares || typeof a.shares !== "object") return;
        var shares = {}, sum = 0;
        Object.keys(a.shares).forEach(function (toId) {
          var v = a.shares[toId];
          if (typeof v === "number" && isFinite(v)) {
            shares[toId] = Math.min(100, Math.max(0, v));
            sum += shares[toId];
          }
        });
        if (sum > 100) { // 合計100%を超える壊れた設定は比例縮小する
          Object.keys(shares).forEach(function (toId) {
            shares[toId] = shares[toId] * 100 / sum;
          });
        }
        state.voteAllocations[id] = { manual: true, shares: shares };
      });
    }
    var legacyVoteTransfers = c.voteTransfers &&
      typeof c.voteTransfers === "object" ? c.voteTransfers : null;
    state.withdrawn = c.withdrawn || {};
    state.placement = c.placement || {};
    state.partyOverrides = c.partyOverrides || {};
    state.extraCandidates = Array.isArray(c.extraCandidates) ? c.extraCandidates : [];
    state.prDisabled = c.prDisabled || {};
    // 旧形式設定には prRanks がない。その場合 prOrder の位置を順位として
    // 扱うエンジンの移行ロジックで従来の挙動を再現する。
    state.prRanks = c.prRanks || {};
    state.prOrder = c.prOrder || {};
    // 旧形式設定（version 2以前）は結合ポスト表記のため、読み込み時に
    // 1ポスト1行の兼任形式へ分割する。version 3以降はそのまま保持する
    // （兼任状態もそのまま往復する）。
    var expandPosts = !(typeof c.version === "number" && c.version >= 3);
    function maybeExpand(lineup) {
      var rows = expandPosts ? engine.expandCabinetPosts(lineup) : cloneLineup(lineup);
      // 旧形式設定に残る能力値関連項目は読み捨てる（布陣自体は保持する）
      rows.forEach(function (row) { if (row) delete row.ability; });
      return rows;
    }
    // 旧形式（preCabinet: [{post, member:"氏名（衆・政党）"}]）からの移行
    if (Array.isArray(c.cabinetLineup) && c.cabinetLineup.length) {
      state.cabinetLineup = maybeExpand(c.cabinetLineup);
    } else if (Array.isArray(c.preCabinet) && c.preCabinet.length) {
      state.cabinetLineup = engine.expandCabinetPosts(c.preCabinet).map(function (row) {
        var name = String(row.member || "").replace(/（.*$/, "");
        return memberEntry(row.post, name) || { post: row.post, name: name, group: "ind" };
      }).filter(function (e) { return e.name; });
      if (!state.cabinetLineup.length) state.cabinetLineup = cloneLineup(engine.HISTORICAL_CABINET);
    } else {
      state.cabinetLineup = cloneLineup(engine.HISTORICAL_CABINET);
    }
    state.cabinetLineup = engine.sortCabinetPosts(state.cabinetLineup);
    state.pmVotes = c.pmVotes || {};
    state.pmRunoffVotes = c.pmRunoffVotes || {};
    // version 3以前は連立相手の投票先デフォルトが自党候補だったため、
    // 保存済みの連立相手の投票先を破棄して新デフォルト（連立の首相候補）を
    // 適用する。手動で選び直せばその選択が保存される。
    if (!(typeof c.version === "number" && c.version >= 4)) {
      Object.keys(engine.PM_COALITION_DEFAULTS || {}).forEach(function (gid) {
        delete state.pmVotes[gid];
      });
    }
    // version 11以前は首班指名の指名対象が衆院当選議員のみで、公明党は
    // 代表・太田昭宏の落選により当選回数最多の坂口力、無所属は中村喜四郎が
    // 自動デフォルトだった。旧デフォルトと一致する投票先だけを破棄して
    // 新デフォルト（公明＝山口那津男、無所属＝平沼赳夫）を適用し、
    // 手動で選び直した投票先は保持する。参院議員への投票先も保持される
    // （指名対象の判定は首班指名画面の pmContext が衆参両方で行う）。
    if (!(typeof c.version === "number" && c.version >= 12)) {
      if (state.pmVotes.komei === "坂口力") delete state.pmVotes.komei;
      if (state.pmVotes.ind === "中村喜四郎") delete state.pmVotes.ind;
    }
    var formation = c.formationCabinet || c.cabinet || null;
    if (Array.isArray(formation)) {
      var formationRows = engine.sortCabinetPosts(maybeExpand(formation));
      // version 8以前の未操作デフォルト（基本14ポスト・首相以外空欄）は
      // 新しい自動提案へ移行する。手動で配置・追加・削除した形跡があれば
      // そのまま保持し、勝手に上書きしない。
      var untouchedOldFormation =
        !(typeof c.version === "number" && c.version >= 9) &&
        formationRows.length === engine.FORMATION_DEFAULT_POSTS.length &&
        formationRows.every(function (row) {
          return engine.FORMATION_DEFAULT_POSTS.indexOf(row.post) >= 0 &&
            (row.post === "内閣総理大臣" || !row.member);
        });
      if (untouchedOldFormation) {
        state.formationCabinet = null; // 初回表示時に自動提案を適用
      } else {
        var knownSources = ["winner", "reappointed", "proposed", "manual"];
        state.formationCabinet = formationRows.map(function (row) {
          return { post: row.post, member: row.member || "",
            source: row.member
              ? (knownSources.indexOf(row.source) >= 0 ? row.source : "manual")
              : "",
            reason: row.member && typeof row.reason === "string"
              ? row.reason : "" };
        });
      }
    } else {
      state.formationCabinet = null;
    }
    state.swapSource = null; state.moveSource = null; state.result = null;
    rebuildCandHome();
    // 旧方式（譲る相手指定）の移行: その相手への一本化配分（手動配分）に
    // する。移転率が自動計算だった場合は、読み込んだ思想座標で計算した
    // 自動移転率を割合として保持し、移行前後で配分される票を変えない。
    // 新方式の手動調整が既にある候補者はそちらを優先する。
    if (legacyVoteTransfers) {
      Object.keys(legacyVoteTransfers).forEach(function (id) {
        if (state.voteAllocations[id]) return;
        var t = legacyVoteTransfers[id];
        if (!t || typeof t.to !== "string" || !t.to) return;
        var autoRate = null;
        if (candHome[id] && candHome[t.to]) {
          autoRate = engine.transferRate(
            effParty(candHome[id].candidate),
            effParty(candHome[t.to].candidate), {
              coordinates: state.partyCoordinates,
              fromProfile: data.profiles[id],
              toProfile: data.profiles[t.to]
            });
        }
        var migrated = engine.migrateLegacyVoteTransfer(t, autoRate);
        if (migrated) state.voteAllocations[id] = migrated;
      });
    }
    renderSliders(); renderCandidates(); renderPrLists(); renderPreCabinet();
    saveSettings();
  }
  function bindSettings() {
    document.getElementById("export-settings").addEventListener("click", function () {
      var blob = new Blob([JSON.stringify(collectSettings(), null, 2)], { type: "application/json" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "rep2009-settings.json";
      a.click();
      URL.revokeObjectURL(a.href);
      document.getElementById("settings-note").textContent = "設定を書き出しました";
    });
    document.getElementById("import-settings").addEventListener("change", function (e) {
      var file = e.target.files[0];
      if (!file) return;
      file.text().then(function (text) {
        applySettings(JSON.parse(text));
        document.getElementById("settings-note").textContent = "設定を読み込みました";
      }).catch(function (err) {
        document.getElementById("settings-note").textContent = "読み込み失敗: " + err.message;
      });
      e.target.value = "";
    });
    document.getElementById("reset-all").addEventListener("click", function () {
      try { localStorage.removeItem(SETTINGS_KEY); } catch (e) {}
      GROUPS.forEach(function (g) { state.support[g.id] = state.supportRef[g.id]; });
      applySettings({});
      document.getElementById("settings-note").textContent = "すべての設定をリセットしました";
    });
    // 自動保存: 主要操作の後に呼ぶ代わりに、変更を定期チェックする
    var last = "";
    setInterval(function () {
      var cur = JSON.stringify(collectSettings());
      if (cur !== last) { last = cur; saveSettings(); }
    }, 1500);
    // 前回設定の復元
    try {
      var saved = localStorage.getItem(SETTINGS_KEY) ||
        localStorage.getItem("rep2009-settings-v1"); // 旧形式からの移行
      if (saved) applySettings(JSON.parse(saved));
    } catch (e) {}
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function partyTag(party) {
    var g = groupById[engine.PARTY_TO_GROUP[party] || "shoha"];
    return '<span class="party-tag" style="background:' + g.color + ";color:" +
      (g.text || "#fff") + '">' + esc(g.name) + "</span>";
  }

  // ---- 特性タグ・人物属性 ----
  var HISTORICAL_MINISTER_KEYS = {};
  engine.HISTORICAL_CABINET.forEach(function (e) {
    HISTORICAL_MINISTER_KEYS[engine.personKey(e)] = true;
    HISTORICAL_MINISTER_KEYS["name:" + e.name] = true;
  });
  // 略歴から特性タグを抽出する。史実内閣の閣僚は、参院プロフィール等の
  // 略歴が入閣前時点でも閣僚経験者として扱う。person は氏名文字列でも
  // {name, candidateId?, senateId?} でもよく、IDがあればIDで判定する
  // （同名の別人に閣僚経験タグを付けない）。
  function personTraits(profile, person) {
    var traits = engine.extractTraits(profile);
    var entry = typeof person === "string" ? { name: person } : person;
    var key = entry && engine.personKey(entry);
    if (key && HISTORICAL_MINISTER_KEYS[key] &&
        traits.indexOf("cabinet") < 0) {
      traits = ["cabinet"].concat(traits);
    }
    return traits;
  }
  function traitTagsHtml(traits) {
    if (!traits || !traits.length) return "";
    return '<span class="trait-tags">' + traits.map(function (id) {
      return '<span class="trait-tag">' + esc(engine.TRAIT_LABEL[id] || id) + "</span>";
    }).join("") + "</span>";
  }
  // 閣僚経験の判定: true=経験あり / false=略歴に記載なし（初入閣） /
  // null=略歴未収録で判定できない
  function cabinetExperienceOf(profile, person) {
    if (personTraits(profile, person).indexOf("cabinet") >= 0) return true;
    if (profile && profile.career) return false;
    return null;
  }
  function senateAge2009(profile) {
    if (!profile || typeof profile.ageAtElection !== "number") return null;
    // 参院プロフィールの年齢は当選年時点。2009年時点の概算年齢に換算する
    return profile.ageAtElection + (2009 - (profile.electionYear || 2009));
  }
  function fillTraitFilter(select) {
    if (!select || select.options.length > 1) return;
    engine.TRAIT_DEFS.forEach(function (t) {
      var o = document.createElement("option");
      o.value = t.id; o.textContent = t.label;
      select.appendChild(o);
    });
    [["female", "女性"], ["senate", "参院議員"], ["house", "衆院議員"]]
      .forEach(function (pair) {
        var o = document.createElement("option");
        o.value = pair[0]; o.textContent = pair[1];
        select.appendChild(o);
      });
  }
  function matchesTraitFilter(person, value) {
    if (!value) return true;
    if (value === "female") return person.female === true;
    if (value === "senate") return person.house === "参";
    if (value === "house") return person.house === "衆";
    return (person.traits || []).indexOf(value) >= 0;
  }
  // 氏名・政党・当選回数・年齢で並び替える。不明な値は末尾に置く
  function sortPeople(rows, mode) {
    function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
    rows.sort(function (a, b) {
      if (mode === "party") {
        var c = String(a.partyName || "").localeCompare(String(b.partyName || ""), "ja");
        if (c) return c;
      } else if (mode === "wins-desc" || mode === "wins-asc") {
        var wa = num(a.wins), wb = num(b.wins);
        if (wa === null && wb !== null) return 1;
        if (wb === null && wa !== null) return -1;
        if (wa !== null && wb !== null && wa !== wb) {
          return mode === "wins-desc" ? wb - wa : wa - wb;
        }
      } else if (mode === "age-desc" || mode === "age-asc") {
        var aa = num(a.age), ab = num(b.age);
        if (aa === null && ab !== null) return 1;
        if (ab === null && aa !== null) return -1;
        if (aa !== null && ab !== null && aa !== ab) {
          return mode === "age-desc" ? ab - aa : aa - ab;
        }
      }
      return String(a.reading || a.name).localeCompare(String(b.reading || b.name), "ja");
    });
    return rows;
  }
  // プールの人物を人物キー（候補者ID・参院ID優先）で引ける表にする。
  // 参院から衆院へ転じた人は対応表の両方のIDでも引けるようにし
  // （解散前内閣の参院IDの行と当選候補者の照合など）、IDのない行用に
  // 氏名でも引けるようにする（同名の別人では先に現れた人を残す）。
  function peopleByKey(pool) {
    var map = {};
    (pool || []).forEach(function (m) {
      var key = engine.personKey(m);
      if (key && !map[key]) map[key] = m;
      if (m.name && !map[m.name]) map[m.name] = m;
    });
    (data.senateHouseCandidates || []).forEach(function (link) {
      var person = map["candidate:" + link.candidateId] ||
        map["senate:" + link.senateId];
      if (!person) return;
      if (!map["candidate:" + link.candidateId]) {
        map["candidate:" + link.candidateId] = person;
      }
      if (!map["senate:" + link.senateId]) {
        map["senate:" + link.senateId] = person;
      }
    });
    return map;
  }
  // 布陣の行に対応するプールの人物をID優先で引く（氏名はフォールバック）
  function findPersonByRow(poolMap, row) {
    if (!row) return null;
    return poolMap[engine.personKey(row)] ||
      poolMap[row.name || row.member] || null;
  }
  // 内閣構成サマリー（事実の集計のみ。判定できない項目は出さない）
  function cabinetSummaryHtml(lineup, pool) {
    var summary = engine.cabinetSummary(lineup, peopleByKey(pool));
    if (!summary.count) {
      return '<div class="cabinet-summary"><h3>内閣の構成</h3>' +
        "<p>閣僚がまだ選ばれていません。</p></div>";
    }
    var items = [];
    items.push("閣僚 " + summary.count + "人（" + summary.posts + "ポスト）");
    if (summary.averageAge !== null) {
      items.push("平均年齢 " + summary.averageAge.toFixed(1) + "歳" +
        (summary.knownAge < summary.count
          ? "（年齢判明 " + summary.knownAge + "人）" : ""));
    }
    if (summary.knownCabinetExperience > 0) {
      items.push("閣僚経験者 " + summary.cabinetExperienced + "人");
      items.push("初入閣 " + summary.firstTime + "人" +
        (summary.knownCabinetExperience < summary.count
          ? "（判定可能 " + summary.knownCabinetExperience + "人中）" : ""));
    }
    if (summary.knownHouse > 0) {
      items.push("参院議員 " + summary.senate + "人");
    }
    if (summary.knownFemale > 0) {
      items.push("女性 " + summary.female + "人" +
        (summary.knownFemale < summary.count
          ? "（判定可能 " + summary.knownFemale + "人中）" : ""));
    }
    var partyItems = GROUPS.filter(function (g) { return summary.byGroup[g.id]; })
      .map(function (g) { return partyTag(g.id) + " " + summary.byGroup[g.id] + "人"; });
    return '<div class="cabinet-summary"><h3>内閣の構成</h3>' +
      '<div class="summary-items">' +
      items.map(function (x) { return "<span>" + esc(x) + "</span>"; }).join("") +
      "</div>" +
      (partyItems.length
        ? '<div class="summary-items">' + partyItems.join("") + "</div>" : "") +
      '<div class="summary-note">兼任者は1人として数えます。' +
      "初入閣は略歴に閣僚経験の記載がない人数です。</div></div>";
  }

  // ---- タブ（7項目）----
  // 内閣編成 → 候補者調整 → 比例名簿 → 支持率・政策 → 開票 → 首班指名 →
  // 議員データ。開票は画面内で速報／結果を切り替え、首班指名は
  // 首班指名選挙と組閣の2段構成。旧画面名 results / formation は
  // それぞれ開票の結果表示・首班指名の組閣段への別名として受け付け、
  // 旧ディープリンク（#results / #formation）を壊さない。
  var countingView = "live";
  var currentScreen = "cabinet-pre";
  function setHash(name) {
    if (window.location.hash === "#" + name) return;
    // location.hash への代入は file:// でも使える。発火する hashchange は
    // applyHash 側で「既にその画面なら何もしない」として読み飛ばす
    try { window.location.hash = name; } catch (e) {}
  }
  function setCountingView(view) {
    countingView = view === "results" ? "results" : "live";
    document.querySelectorAll("[data-counting-view]").forEach(function (b) {
      var active = b.dataset.countingView === countingView;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
    });
    document.getElementById("counting-live").classList
      .toggle("hidden", countingView !== "live");
    document.getElementById("counting-results").classList
      .toggle("hidden", countingView !== "results");
    if (countingView === "results") renderResults();
  }
  document.querySelectorAll("[data-counting-view]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      setCountingView(btn.dataset.countingView);
      setHash(countingView === "results" ? "results" : "counting");
    });
  });
  function showScreen(screen, sub) {
    if (screen === "results") { screen = "counting"; sub = "results"; }
    if (screen === "formation") { screen = "pm"; sub = "formation"; }
    var btn = document.querySelector('#tabs button[data-screen="' + screen + '"]');
    if (!btn) return false;
    currentScreen = screen;
    document.querySelectorAll("#tabs button").forEach(function (b) {
      b.classList.toggle("active", b === btn);
    });
    document.querySelectorAll(".screen").forEach(function (sc) {
      sc.classList.toggle("active", sc.id === "screen-" + screen);
    });
    if (screen === "counting") {
      initCounting();
      setCountingView(sub === "results" ? "results" : "live");
    }
    if (screen === "cabinet-pre") renderPreCabinet();
    if (screen === "pm") {
      renderPmAndFormation();
      if (sub === "formation") {
        var stage = document.getElementById("pm-stage-formation");
        if (stage && stage.scrollIntoView) stage.scrollIntoView();
      }
    }
    if (screen === "prlists") renderPrLists();
    if (screen === "members") renderMembers();
    // 思想座標・支持率の変更を候補者調整の配分表示に反映し、
    // 支持率・政策画面は現在の設定で描き直す
    if (screen === "candidates") renderCandidates();
    if (screen === "support") renderSliders();
    setHash(sub === "results" ? "results"
      : sub === "formation" ? "formation" : screen);
    return true;
  }
  document.querySelectorAll("#tabs button").forEach(function (btn) {
    btn.addEventListener("click", function () { showScreen(btn.dataset.screen); });
  });
  function applyHash() {
    var name = String(window.location.hash || "").replace(/^#/, "");
    if (!name) return;
    var screen = name, sub = null;
    if (screen === "results") { screen = "counting"; sub = "results"; }
    if (screen === "formation") { screen = "pm"; sub = "formation"; }
    if (screen === currentScreen) {
      // 自分で設定したハッシュの hashchange。同じ画面内なら表示切替だけ行い、
      // 開票の再初期化などはしない
      if (screen === "counting") {
        setCountingView(sub === "results" ? "results" : "live");
      }
      if (screen === "pm" && sub === "formation") {
        var stage = document.getElementById("pm-stage-formation");
        if (stage && stage.scrollIntoView) stage.scrollIntoView();
      }
      return;
    }
    showScreen(name);
  }
  window.addEventListener("hashchange", applyHash);

  // ---- 支持率・政策スライダー（2017年版の構成に統一）----
  // 政党支持率／固定票・浮動票／思想座標（4軸）の3部構成。
  // 定義・仮定の根拠はREADMEに置き、画面の説明は各セクション冒頭2行程度に留める。
  // 諸派は党派（政党コード）ごとに、無所属は小選挙区候補者ごとに
  // （候補者調整画面）設定でき、ここの無所属スライダーは比例・全体用。
  function updateTransferExample() {
    var el = document.getElementById("transfer-example");
    if (!el) return;
    var rate = engine.transferRate("dpj", "sdp", {
      coordinates: state.partyCoordinates
    });
    el.textContent = "例：民主党→社民党の配分の重みは約" +
      Math.round(rate) + "%（連立ボーナス込み）。" +
      "自動配分は合計80%までで、重み合計が80%を超える選挙区では" +
      "比例縮小して配分し、最低20%は棄権・白票になります。" +
      "連立・推薦+15（上限85%）、同政党内90%、無所属・諸派は一律30%です。";
  }
  function renderSliders() {
    var wrap = document.getElementById("sliders");
    wrap.innerHTML = "";
    GROUPS.forEach(function (g) {
      var row = document.createElement("div");
      row.className = "slider-row";
      var ref = state.supportRef[g.id];
      var max = Math.max(40, ref * 3);
      row.innerHTML =
        '<span class="name">' + partyTag(g.id) + "</span>" +
        '<input type="range" min="0" max="' + max.toFixed(1) + '" step="0.1" value="' + state.support[g.id] + '">' +
        '<span class="val"></span>';
      var input = row.querySelector("input");
      var val = row.querySelector(".val");
      function show() {
        var v = parseFloat(input.value);
        state.support[g.id] = v;
        var factor = ref > 0 ? v / ref : 1;
        val.textContent = v.toFixed(1) + "%（基準 " + ref.toFixed(1) + "% / 変化率 ×" + factor.toFixed(2) + "）";
      }
      input.addEventListener("input", show);
      show();
      wrap.appendChild(row);
    });
    // 固定票割合（仮定値）。得票 = 基礎票 ×（固定票割合 + 浮動票割合 × 支持率変化率）
    // 諸派は党派別スライダー、無所属は比例用グループ値（小選挙区候補は
    // 候補者調整画面で候補者ごとに設定する）。
    var fixedWrap = document.getElementById("fixed-vote-sliders");
    if (fixedWrap) {
      fixedWrap.innerHTML = "";
      function fixedSliderRow(nameHtml, value, onInput, factorFor) {
        var row = document.createElement("div");
        row.className = "slider-row";
        row.innerHTML =
          '<span class="name">' + nameHtml + "</span>" +
          '<input type="range" min="0" max="100" step="1" value="' + value + '">' +
          '<span class="val"></span>';
        var input = row.querySelector("input");
        var val = row.querySelector(".val");
        function show() {
          var v = parseFloat(input.value);
          onInput(v);
          val.textContent = "固定票 " + v + "% / 浮動票 " + (100 - v) +
            "%（支持率2倍で得票×" + factorFor(2).toFixed(2) +
            "、半減で×" + factorFor(0.5).toFixed(2) + "）";
        }
        input.addEventListener("input", show);
        show();
        return row;
      }
      GROUPS.filter(function (g) { return g.id !== "shoha"; }).forEach(function (g) {
        fixedWrap.appendChild(fixedSliderRow(
          partyTag(g.id) + (g.id === "ind" ? '<span class="meta">比例用</span>' : ""),
          state.fixedVoteShares[g.id],
          function (v) { state.fixedVoteShares[g.id] = v; },
          function (rate) {
            return engine.effectiveSupportFactor(g.id, rate, state.fixedVoteShares);
          }));
      });
      // 諸派（党派別）。小選挙区・比例とも党派別の値が優先される。
      var shohaHead = document.createElement("p");
      shohaHead.className = "meta";
      shohaHead.textContent = "諸派は党派ごとに設定します。" +
        "無所属の小選挙区候補は候補者調整で候補者ごとに設定します。";
      fixedWrap.appendChild(shohaHead);
      engine.SHOHA_PARTIES.forEach(function (party) {
        fixedWrap.appendChild(fixedSliderRow(
          partyTag("shoha") + " " + esc(party.name),
          state.shohaFixedVoteShares[party.id],
          function (v) { state.shohaFixedVoteShares[party.id] = v; },
          function (rate) {
            return engine.effectiveSupportFactor(party.id, rate,
              state.fixedVoteShares,
              { shohaFixedVoteShares: state.shohaFixedVoteShares });
          }));
      });
    }
    // 思想座標4軸（公約に基づく暫定評価）。無所属・諸派は座標なし。
    var ideologyWrap = document.getElementById("ideology-sliders");
    if (ideologyWrap) {
      ideologyWrap.innerHTML = "";
      GROUPS.filter(function (g) {
        return engine.PARTY_COORDINATES[g.id];
      }).forEach(function (g) {
        var box = document.createElement("div");
        box.className = "ideology-party";
        var html = '<div class="ideology-party-name">' + partyTag(g.id) + "</div>";
        engine.COORDINATE_AXES.forEach(function (axis, i) {
          html += '<div class="ideology-row">' +
            '<span class="ideology-axis">' + esc(axis.label) + "</span>" +
            '<span class="ideology-pole">' + esc(axis.negative) + " -5</span>" +
            '<input type="range" min="-5" max="5" step="0.5" value="' +
            state.partyCoordinates[g.id][i] + '" data-axis="' + i + '">' +
            '<span class="ideology-pole">+5 ' + esc(axis.positive) + "</span>" +
            '<span class="val"></span></div>';
        });
        box.innerHTML = html;
        box.querySelectorAll("input[type=range]").forEach(function (input) {
          var val = input.parentNode.querySelector(".val");
          function show() {
            var v = parseFloat(input.value);
            state.partyCoordinates[g.id][Number(input.dataset.axis)] = v;
            val.textContent = (v > 0 ? "+" : "") + v;
            updateTransferExample();
          }
          input.addEventListener("input", show);
          show();
        });
        ideologyWrap.appendChild(box);
      });
    }
    updateTransferExample();
  }
  renderSliders();
  document.getElementById("reset-support").addEventListener("click", function () {
    GROUPS.forEach(function (g) { state.support[g.id] = state.supportRef[g.id]; });
    state.fixedVoteShares = defaultFixedVoteShares();
    state.shohaFixedVoteShares = defaultShohaFixedVoteShares();
    state.indFixedVoteShares = {};
    state.partyCoordinates = defaultPartyCoordinates();
    renderSliders(); renderCandidates(); saveSettings();
  });

  // ---- 候補者調整 ----
  var candHome = {};   // id -> {candidate, district}
  var districtById = {};
  data.constituencies.forEach(function (d) { districtById[d.districtId] = d; });
  function rebuildCandHome() {
    candHome = {};
    data.constituencies.forEach(function (d) {
      d.candidates.forEach(function (c) { candHome[c.id] = { candidate: c, district: d }; });
    });
    state.extraCandidates.forEach(function (c) {
      var d = districtById[c.districtId];
      if (!d) return;
      candHome[c.id] = {
        candidate: { id: c.id, name: c.name, party: c.party, status: c.status || "新",
                     baseSupport: 0, dual: !!c.dual, isExtra: true, prOnly: !!c.prOnly },
        district: d
      };
    });
  }
  rebuildCandHome();
  function effParty(c) { return state.partyOverrides[c.id] || c.party; }
  var prefs = [];
  data.constituencies.forEach(function (d) {
    if (prefs.indexOf(d.prefecture) < 0) prefs.push(d.prefecture);
  });
  var prefFilter = document.getElementById("pref-filter");
  prefs.forEach(function (p) {
    var o = document.createElement("option");
    o.value = p; o.textContent = p;
    prefFilter.appendChild(o);
  });

  var candPartyFilter = document.getElementById("cand-party-filter");
  GROUPS.forEach(function (g) {
    var o = document.createElement("option");
    o.value = g.id; o.textContent = g.name;
    candPartyFilter.appendChild(o);
  });
  candPartyFilter.addEventListener("change", renderCandidates);
  (function initNewCandidateForm() {
    var partySel = document.getElementById("new-cand-party");
    PARTY_CODES.forEach(function (pc) {
      var o = document.createElement("option");
      o.value = pc[0]; o.textContent = pc[1];
      partySel.appendChild(o);
    });
    var distSel = document.getElementById("new-cand-district");
    data.constituencies.forEach(function (d) {
      var o = document.createElement("option");
      o.value = d.districtId; o.textContent = d.districtName;
      distSel.appendChild(o);
    });
    document.getElementById("add-candidate").addEventListener("click", function () {
      var name = document.getElementById("new-cand-name").value.trim();
      if (!name) { alert("候補者名を入力してください"); return; }
      var districtId = distSel.value;
      var id = "extra-" + Date.now().toString(36) + "-" +
        Math.floor(Math.random() * 1e6).toString(36);
      state.extraCandidates.push({
        id: id, name: name, party: partySel.value,
        status: document.getElementById("new-cand-status").value,
        districtId: districtId,
        dual: document.getElementById("new-cand-dual").checked,
        prOnly: document.getElementById("new-cand-pronly").checked,
        prBlock: districtById[districtId].proportionalBlock,
        prRank: parseInt(document.getElementById("new-cand-rank").value, 10) || 1
      });
      document.getElementById("new-cand-name").value = "";
      rebuildCandHome();
      renderCandidates(); renderPrLists(); saveSettings();
    });
  })();

  function currentDistrictOf(id) {
    return state.placement[id] || candHome[id].district.districtId;
  }

  var currentAllocations = {}; // 描画中の配分スナップショット（スライダー操作用）
  function renderCandidates() {
    currentAllocations = {};
    var q = document.getElementById("district-search").value.trim();
    var pref = prefFilter.value;
    var partyFilter = candPartyFilter.value;
    var wrap = document.getElementById("district-list");
    wrap.innerHTML = "";
    // 配置後の選挙区 -> 候補者
    var byDistrict = {};
    Object.keys(candHome).forEach(function (id) {
      var did = currentDistrictOf(id);
      (byDistrict[did] = byDistrict[did] || []).push(candHome[id].candidate);
    });
    var shown = 0;
    data.constituencies.forEach(function (d) {
      if (pref && d.prefecture !== pref) return;
      var cands = (byDistrict[d.districtId] || []).slice().sort(function (a, b) {
        return b.baseSupport - a.baseSupport;
      });
      if (partyFilter) cands = cands.filter(function (c) {
        return (engine.PARTY_TO_GROUP[effParty(c)] || "shoha") === partyFilter;
      });
      if ((q || partyFilter) && !cands.length) return;
      if (q && d.districtName.indexOf(q) < 0 &&
          !cands.some(function (c) { return c.name.indexOf(q) >= 0; })) return;
      shown++;
      var div = document.createElement("div");
      div.className = "district";
      var html = "<h4>" + esc(d.districtName) +
        (state.moveSource && currentDistrictOf(state.moveSource) !== d.districtId
          ? ' <button data-move-here="' + d.districtId + '">移動中の候補者をここへ移す</button>' : "") +
        "</h4>";
      cands.forEach(function (c) {
        var p = data.profiles[c.id] || {};
        var withdrawn = !!state.withdrawn[c.id];
        var moved = currentDistrictOf(c.id) !== candHome[c.id].district.districtId;
        var partyOptions = PARTY_CODES.map(function (pc) {
          return '<option value="' + pc[0] + '"' +
            (effParty(c) === pc[0] ? " selected" : "") + ">" + pc[1] + "</option>";
        }).join("");
        html += '<div class="cand-row' + (withdrawn ? " withdrawn" : "") + '">' +
          '<label class="switch" title="出馬／不出馬の切り替え">' +
          '<input type="checkbox" data-run-toggle="' + c.id + '"' + (withdrawn ? "" : " checked") + ">" +
          '<span class="switch-label">' + (withdrawn ? "不出馬" : "出馬") + "</span></label>" +
          partyTag(effParty(c)) +
          '<button class="cand-name" data-profile="' + c.id + '">' + esc(c.name) + "</button>" +
          '<span class="meta">' + esc(c.status || "") +
          (typeof p.houseWins === "number" ? "・当選" + p.houseWins + "回" : "") +
          (c.dual ? "・比例重複" : "") + (c.prOnly ? "・比例単独" : "") +
          (c.isExtra ? "・新規擁立" : "・史実得票率" + c.baseSupport.toFixed(1) + "%") +
          (moved ? "・" + esc(candHome[c.id].district.districtName) + "から移動" : "") +
          "</span>" +
          '<span class="ops">' +
          '<select data-party-change="' + c.id + '" title="所属政党の変更">' + partyOptions + "</select>" +
          '<button data-withdraw="' + c.id + '">' + (withdrawn ? "復帰" : "撤退") + "</button>" +
          '<button data-move="' + c.id + '">' +
          (state.moveSource === c.id ? "移動取消" : "移動") + "</button>" +
          '<button data-swap="' + c.id + '">' +
          (state.swapSource === c.id ? "入れ替え取消" : state.swapSource ? "ここへ入れ替え" : "入れ替え") +
          "</button>" +
          (c.isExtra ? '<button data-delete-extra="' + c.id + '">擁立取消</button>' : "") +
          "</span></div>";
        // 無所属の小選挙区候補者は、固定票割合を候補者ごとに調整できる。
        // 初期値は新前元による仮定（現職70・前職60・元職55・新人40%）。
        if (effParty(c) === "ind" && !c.prOnly) {
          var indStatus = (p && p.status) || c.status;
          var indDefault = indFixedVoteDefault(c);
          var indValue = indFixedVoteValue(c);
          var indManual = typeof state.indFixedVoteShares[c.id] === "number";
          html += '<div class="fixed-row">' +
            '<span class="fixed-label">固定票割合（無所属・候補者別）</span>' +
            '<input type="range" min="0" max="100" step="1" value="' + indValue +
            '" data-ind-fixed="' + c.id + '">' +
            '<span class="fixed-val" data-ind-fixed-val="' + c.id + '">' +
            "固定 " + indValue.toFixed(0) + "% / 浮動 " + (100 - indValue).toFixed(0) +
            "%（初期値: " + esc(STATUS_LABELS[indStatus] || indStatus || "不明") +
            indDefault.toFixed(0) + "%・仮定" + (indManual ? "／手動" : "") + "）</span>" +
            (indManual
              ? '<button data-ind-fixed-reset="' + c.id + '">初期値に戻す</button>'
              : "") +
            "</div>";
        }
        // 不出馬候補の予測得票は、同じ選挙区の残りの候補者全員へ
        // 思想座標の近さに応じて自動配分される（合計80%まで。重み合計が
        // 80%を超える場合のみ比例縮小、最低20%は棄権・白票）。配分先ごとの
        // スライダーで手動調整でき（上限80%は適用されず合計100%まで。
        // 他を0にすれば一本化できる）、手動調整した配分は座標を変更しても
        // 上書きされない。配分先が後から不出馬になった場合、自動配分は
        // 残りの候補者で再計算し（上限80%適用）、手動配分は再正規化せず
        // その分を棄権扱いとする。
        if (withdrawn && !c.prOnly) {
          var recipients = (byDistrict[d.districtId] || []).filter(function (o) {
            return o.id !== c.id && !state.withdrawn[o.id] && !o.prOnly;
          }).slice().sort(function (a, b) { return b.baseSupport - a.baseSupport; });
          var setting = state.voteAllocations[c.id];
          var manualShares = setting && setting.manual && setting.shares
            ? setting.shares : null;
          var recipientArgs = recipients.map(function (o) {
            return { id: o.id, party: effParty(o), profile: data.profiles[o.id] };
          });
          var alloc = engine.voteAllocation(effParty(c), recipientArgs, {
            coordinates: state.partyCoordinates,
            fromProfile: data.profiles[c.id],
            manualShares: manualShares
          });
          // 手動調整中は「自動配分なら何%か」を併記する
          var autoRateById = {};
          if (manualShares) {
            engine.voteAllocation(effParty(c), recipientArgs, {
              coordinates: state.partyCoordinates,
              fromProfile: data.profiles[c.id]
            }).allocations.forEach(function (a) { autoRateById[a.toId] = a.rate; });
          }
          var allocById = {};
          alloc.allocations.forEach(function (a) { allocById[a.toId] = a; });
          // 手動配分で現在は残りの候補者でない相手（後から不出馬・移動等）。
          // その分は再正規化せず棄権扱い。スライダーで減らすことはできる。
          var absentIds = manualShares ? Object.keys(manualShares).filter(function (id) {
            return !allocById[id];
          }) : [];
          // スライダー操作時のスナップショット。自動配分は表示中の
          // スライダー位置（整数%）で手動配分へ切り替える。
          var cacheShares = {};
          recipients.forEach(function (o) {
            cacheShares[o.id] = manualShares
              ? allocById[o.id].rate : Math.round(allocById[o.id].rate);
          });
          absentIds.forEach(function (id) { cacheShares[id] = manualShares[id]; });
          if (!manualShares) {
            var cacheSum = Object.keys(cacheShares).reduce(function (a, id) {
              return a + cacheShares[id];
            }, 0);
            while (cacheSum > 100) { // 四捨五入で100%を超えた分は最大の配分先から引く
              var maxId = Object.keys(cacheShares).sort(function (a, b) {
                return cacheShares[b] - cacheShares[a];
              })[0];
              cacheShares[maxId]--; cacheSum--;
            }
          }
          currentAllocations[c.id] = {
            manual: alloc.manual, shares: cacheShares, absentIds: absentIds
          };
          var weightSum = alloc.allocations.reduce(function (a, x) {
            return a + x.weight;
          }, 0);
          html += '<div class="alloc-box" data-alloc-box="' + c.id + '">' +
            '<div class="alloc-head">' +
            '<span class="transfer-label">票の配分</span>' +
            '<span data-alloc-mode="' + c.id + '">' +
            (alloc.manual ? "手動調整" : "自動配分") + "</span>" +
            '<span class="transfer-val" data-alloc-summary="' + c.id + '">' +
            "配分合計 " + alloc.totalRate.toFixed(1) + "% / 棄権・白票 " +
            alloc.abstainRate.toFixed(1) + "%</span>" +
            (alloc.manual
              ? '<button data-alloc-auto="' + c.id + '">自動配分に戻す</button>'
              : "") +
            '<span class="meta">' + (alloc.manual
              ? "合計100%まで調整できます。座標を変更しても上書きされません。"
              : "自動配分は合計80%まで、残りは棄権・白票。" +
                (alloc.normalized
                  ? "重み合計" + weightSum.toFixed(1) +
                    "%のため比例縮小しています。"
                  : "")) +
            "</span></div>";
          if (!recipients.length && !absentIds.length) {
            html += '<div class="alloc-row"><span class="meta">' +
              "配分先の候補者がいないため、全て棄権・白票扱いです</span></div>";
          }
          recipients.forEach(function (o) {
            var a = allocById[o.id];
            var basis = a.reason === "sameParty" ? "同政党内"
              : a.reason === "independent" ? "無所属・諸派が関わるため一律"
              : "思想距離 " + a.distance.toFixed(1) +
                (a.bonus ? "・連立・推薦+15込み" : "");
            html += '<div class="alloc-row">' +
              '<span class="alloc-name">' + partyTag(effParty(o)) + " " +
              esc(o.name) + "</span>" +
              '<input type="range" min="0" max="100" step="1" value="' +
              Math.round(a.rate) + '" data-alloc-from="' + c.id +
              '" data-alloc-to="' + o.id + '">' +
              '<span class="transfer-val" data-alloc-val="' + c.id + "|" + o.id + '">' +
              a.rate.toFixed(1) + "%</span>" +
              '<span class="meta">' + (alloc.manual
                ? "自動配分なら " + (autoRateById[o.id] || 0).toFixed(1) + "%"
                : "重み " + a.weight.toFixed(1) + "%（" + basis + "）") +
              "</span></div>";
          });
          absentIds.forEach(function (id) {
            var absentCand = candHome[id] ? candHome[id].candidate : null;
            html += '<div class="alloc-row alloc-absent">' +
              '<span class="alloc-name">' +
              (absentCand ? partyTag(effParty(absentCand)) + " " : "") +
              esc(absentCand ? absentCand.name : id) + "</span>" +
              '<input type="range" min="0" max="100" step="1" value="' +
              Math.round(manualShares[id]) + '" data-alloc-from="' + c.id +
              '" data-alloc-to="' + esc(id) + '">' +
              '<span class="transfer-val" data-alloc-val="' + c.id + "|" + esc(id) + '">' +
              manualShares[id].toFixed(1) + "%</span>" +
              '<span class="meta">現在は残りの候補者ではないため棄権扱い' +
              "（再正規化しません）</span></div>";
          });
          html += "</div>";
        }
      });
      div.innerHTML = html;
      wrap.appendChild(div);
    });
    var nWithdrawn = Object.keys(state.withdrawn).filter(function (k) { return state.withdrawn[k]; }).length;
    var nMoved = Object.keys(state.placement).length;
    var nManualAlloc = Object.keys(state.voteAllocations).filter(function (k) {
      return state.withdrawn[k] && state.voteAllocations[k] &&
        state.voteAllocations[k].manual;
    }).length;
    document.getElementById("adjust-note").textContent =
      "表示 " + shown + "選挙区 / 不出馬 " + nWithdrawn +
      "人（票は自動配分・手動調整 " + nManualAlloc + "件）/ 移動済み " + nMoved +
      "人 / 新規擁立 " + state.extraCandidates.length + "人（全政党分を編集可能）";
    var banner = document.getElementById("swap-banner");
    if (state.moveSource && candHome[state.moveSource]) {
      var mv = candHome[state.moveSource].candidate;
      banner.classList.remove("hidden");
      banner.textContent = "移動中: " + mv.name + "（" +
        districtById[currentDistrictOf(mv.id)].districtName +
        "）。移動先の選挙区見出しの「移動中の候補者をここへ移す」を押してください。";
    } else if (state.swapSource) {
      var src = candHome[state.swapSource].candidate;
      banner.classList.remove("hidden");
      banner.textContent = "入れ替え元: " + src.name + "（" +
        districtById[currentDistrictOf(src.id)].districtName +
        "）。入れ替え先の候補者の「ここへ入れ替え」を押してください。";
    } else {
      banner.classList.add("hidden");
    }
    bindCandidateButtons(wrap);
  }

  function bindCandidateButtons(wrap) {
    wrap.querySelectorAll("[data-run-toggle]").forEach(function (b) {
      b.addEventListener("change", function () {
        if (b.checked) delete state.withdrawn[b.dataset.runToggle];
        else state.withdrawn[b.dataset.runToggle] = true;
        renderCandidates(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-party-change]").forEach(function (sel) {
      sel.addEventListener("change", function () {
        var id = sel.dataset.partyChange;
        var orig = candHome[id] ? candHome[id].candidate.party : null;
        if (sel.value === orig) delete state.partyOverrides[id];
        else state.partyOverrides[id] = sel.value;
        renderCandidates(); renderPrLists(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-move]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.moveSource = state.moveSource === b.dataset.move ? null : b.dataset.move;
        state.swapSource = null;
        renderCandidates();
      });
    });
    wrap.querySelectorAll("[data-move-here]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (!state.moveSource) return;
        var id = state.moveSource;
        state.placement[id] = b.dataset.moveHere;
        if (state.placement[id] === candHome[id].district.districtId) delete state.placement[id];
        state.moveSource = null;
        renderCandidates(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-delete-extra]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.dataset.deleteExtra;
        state.extraCandidates = state.extraCandidates.filter(function (c) { return c.id !== id; });
        delete state.withdrawn[id]; delete state.placement[id];
        delete state.partyOverrides[id]; delete state.prDisabled[id];
        delete state.voteAllocations[id];
        delete state.indFixedVoteShares[id];
        // 削除した候補者への手動配分は取り除く（その分は棄権扱いになる）
        Object.keys(state.voteAllocations).forEach(function (k) {
          var a = state.voteAllocations[k];
          if (a && a.shares) delete a.shares[id];
        });
        rebuildCandHome();
        renderCandidates(); renderPrLists(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-profile]").forEach(function (b) {
      b.addEventListener("click", function () { showProfile(b.dataset.profile); });
    });
    wrap.querySelectorAll("[data-withdraw]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.dataset.withdraw;
        if (state.withdrawn[id]) delete state.withdrawn[id];
        else state.withdrawn[id] = true;
        renderCandidates(); saveSettings();
      });
    });
    // 票の配分スライダー: 動かした時点で手動調整として保存する。
    // 合計が100%を超える設定はできないよう、その配分先の上限で止める
    // （残りの候補者でない相手への手動分も合計に含める）。
    wrap.querySelectorAll("[data-alloc-to]").forEach(function (input) {
      input.addEventListener("input", function () {
        var fromId = input.dataset.allocFrom;
        var toId = input.dataset.allocTo;
        var cache = currentAllocations[fromId];
        if (!cache) return;
        var shares = {};
        Object.keys(cache.shares).forEach(function (id) {
          shares[id] = cache.shares[id];
        });
        var others = Object.keys(shares).reduce(function (a, id) {
          return id === toId ? a : a + shares[id];
        }, 0);
        var maxAllowed = Math.max(0, 100 - others);
        var v = parseFloat(input.value);
        if (v > maxAllowed) { v = maxAllowed; input.value = v; }
        shares[toId] = v;
        state.voteAllocations[fromId] = { manual: true, shares: shares };
        cache.manual = true;
        cache.shares = shares;
        var label = wrap.querySelector(
          '[data-alloc-val="' + fromId + "|" + toId + '"]');
        if (label) label.textContent = v.toFixed(1) + "%";
        var mode = wrap.querySelector('[data-alloc-mode="' + fromId + '"]');
        if (mode) mode.textContent = "手動調整";
        var applied = Object.keys(shares).reduce(function (a, id) {
          return cache.absentIds.indexOf(id) >= 0 ? a : a + shares[id];
        }, 0);
        var summary = wrap.querySelector(
          '[data-alloc-summary="' + fromId + '"]');
        if (summary) {
          summary.textContent = "配分合計 " + applied.toFixed(1) +
            "% / 棄権・白票 " + Math.max(0, 100 - applied).toFixed(1) + "%" +
            (others + v >= 100 ? "（合計100%まで）" : "");
        }
        saveSettings();
      });
      input.addEventListener("change", function () { renderCandidates(); });
    });
    wrap.querySelectorAll("[data-alloc-auto]").forEach(function (b) {
      b.addEventListener("click", function () {
        delete state.voteAllocations[b.dataset.allocAuto];
        renderCandidates(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-ind-fixed]").forEach(function (input) {
      input.addEventListener("input", function () {
        var id = input.dataset.indFixed;
        var v = parseFloat(input.value);
        state.indFixedVoteShares[id] = v;
        var label = wrap.querySelector('[data-ind-fixed-val="' + id + '"]');
        if (label) label.textContent = "固定 " + v.toFixed(0) + "% / 浮動 " +
          (100 - v).toFixed(0) + "%（手動）";
        saveSettings();
      });
      input.addEventListener("change", function () { renderCandidates(); });
    });
    wrap.querySelectorAll("[data-ind-fixed-reset]").forEach(function (b) {
      b.addEventListener("click", function () {
        delete state.indFixedVoteShares[b.dataset.indFixedReset];
        renderCandidates(); saveSettings();
      });
    });
    wrap.querySelectorAll("[data-swap]").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.dataset.swap;
        if (!state.swapSource) {
          state.swapSource = id;
        } else if (state.swapSource === id) {
          state.swapSource = null;
        } else {
          var a = state.swapSource, bId = id;
          var da = currentDistrictOf(a), db = currentDistrictOf(bId);
          state.placement[a] = db;
          state.placement[bId] = da;
          if (state.placement[a] === candHome[a].district.districtId) delete state.placement[a];
          if (state.placement[bId] === candHome[bId].district.districtId) delete state.placement[bId];
          state.swapSource = null;
        }
        renderCandidates();
      });
    });
  }
  document.getElementById("district-search").addEventListener("input", renderCandidates);
  prefFilter.addEventListener("change", renderCandidates);
  document.getElementById("reset-candidates").addEventListener("click", function () {
    state.withdrawn = {}; state.voteAllocations = {};
    state.indFixedVoteShares = {};
    state.placement = {}; state.partyOverrides = {};
    state.extraCandidates = []; state.swapSource = null; state.moveSource = null;
    rebuildCandHome();
    renderCandidates(); renderPrLists(); saveSettings();
  });
  renderCandidates();

  // ---- プロフィール ----
  // 政策スタンスは朝日新聞2009総選挙の質問項目をそのまま出し、回答と対応させる。
  // 「－」は無回答、全問無回答（policy=null）はその旨を明示し、推測で埋めない。
  function policyHtml(profile) {
    var head = "<dt>政策スタンス（朝日新聞2009総選挙・候補者調査）</dt>";
    if (!profile || profile.policy === undefined) {
      return head + "<dd>未収録</dd>";
    }
    if (!profile.policy) {
      return head + "<dd>全問無回答</dd>";
    }
    return head + "<dd>" + engine.POLICY_QUESTIONS_2009.map(function (q, i) {
      var a = profile.policy[i];
      var answer = !a || a === "－" ? "無回答" : a;
      return esc(q) + "<br>→ <strong>" + esc(answer) + "</strong>";
    }).join("<br>") + "</dd>";
  }
  function showProfile(id) {
    var p = data.profiles[id];
    if (!p && candHome[id]) {
      var c = candHome[id].candidate;
      p = { name: c.name, partyName: (PARTY_CODES.filter(function (pc) {
              return pc[0] === effParty(c); })[0] || [])[1] || effParty(c),
            districtName: districtById[currentDistrictOf(id)].districtName,
            dual: c.dual, status: c.status, career: "新規擁立候補" };
    }
    if (!p) return;
    var html = "<h3>" + esc(p.name) + (p.reading ? "（" + esc(p.reading) + "）" : "") + "</h3><dl>";
    html += "<dt>政党</dt><dd>" + esc(p.partyName || "") + "</dd>";
    if (p.districtName) html += "<dt>選挙区</dt><dd>" + esc(p.districtName) + (p.dual ? "（比例重複）" : "") + "</dd>";
    var traits = personTraits(p, { name: p.name, candidateId: id });
    html += "<dt>特性タグ（略歴から抽出）</dt><dd>" +
      (traits.length ? traitTagsHtml(traits) : "（判定できる特性なし）") + "</dd>";
    html += "<dt>新・前・元 / 当選回数</dt><dd>" + esc(p.status || "—") + " / " +
      (typeof p.houseWins === "number" ? p.houseWins + "回（2009年当選分を含む表示）" : "—") + "</dd>";
    if (p.age) html += "<dt>年齢</dt><dd>" + p.age + "歳</dd>";
    html += "<dt>略歴</dt><dd>" + esc(p.career || "未収録") + "</dd>";
    html += "<dt>学歴</dt><dd>" + esc(p.education || "未収録") + "</dd>";
    if (p.localExperience && p.localExperience.length)
      html += "<dt>地方経験</dt><dd>" + esc(p.localExperience.join("・")) + "</dd>";
    html += "<dt>推薦・支持</dt><dd>" + esc(p.recommendation || "記載なし") + "</dd>";
    html += policyHtml(p);
    html += "</dl>";
    document.getElementById("profile-body").innerHTML = html;
    document.getElementById("profile-modal").classList.remove("hidden");
  }
  function showSenateProfile(id) {
    var m = data.senateMembers.filter(function (x) { return x.id === id; })[0];
    var p = data.senateProfiles && data.senateProfiles[id];
    if (!m) return;
    var html = "<h3>" + esc(m.name) +
      (p && p.reading ? "（" + esc(p.reading) + "）" : "") + "（参議院議員）</h3><dl>";
    html += "<dt>政党 / 会派</dt><dd>" + esc(m.party || "") +
      (m.group ? " / " + esc(m.group) : "") + "</dd>";
    html += "<dt>選挙区・区分</dt><dd>" + esc(m.constituency || "") +
      "（" + m.termEndYear + "年改選）</dd>";
    var traits = personTraits(p, { name: m.name, senateId: id });
    html += "<dt>特性タグ（略歴から抽出）</dt><dd>" +
      (traits.length ? traitTagsHtml(traits) : "（判定できる特性なし）") + "</dd>";
    if (p) {
      html += "<dt>新・現・元 / 参院当選回数</dt><dd>" +
        esc(p.statusAtElection || "—") + " / " +
        (typeof p.senateWins === "number"
          ? p.senateWins + "回（" + p.electionYear + "年当選分を含む表示）" : "未収録") + "</dd>";
      if (p.ageAtElection) html += "<dt>年齢</dt><dd>" + p.ageAtElection +
        "歳（" + p.electionYear + "年参院選時点）</dd>";
      html += "<dt>略歴</dt><dd>" + (p.career
        ? esc(p.career) + "（" + p.electionYear + "年参院選時点）" : "未収録") + "</dd>";
      html += "<dt>学歴</dt><dd>" + esc(p.education || "未収録") + "</dd>";
      if (p.birthplace) html += "<dt>出身地</dt><dd>" + esc(p.birthplace) + "</dd>";
      if (p.localExperience && p.localExperience.length)
        html += "<dt>地方経験</dt><dd>" + esc(p.localExperience.join("・")) + "</dd>";
      html += "<dt>推薦・支持</dt><dd>" + esc(p.recommendation || "記載なし") + "</dd>";
      // 参院プロフィールには政策スタンスが収録されていない
      html += "<dt>政策スタンス</dt><dd>未収録</dd>";
      if (p.source) html += "<dt>出典</dt><dd>" + esc(p.source) + "</dd>";
      if (p.note) html += "<dt>注記</dt><dd>" + esc(p.note) + "</dd>";
    } else {
      html += "<dt>略歴・学歴・推薦支持・政策スタンス</dt><dd>未収録</dd>";
    }
    html += "</dl>";
    document.getElementById("profile-body").innerHTML = html;
    document.getElementById("profile-modal").classList.remove("hidden");
  }
  document.getElementById("profile-close").addEventListener("click", function () {
    document.getElementById("profile-modal").classList.add("hidden");
  });
  document.getElementById("profile-modal").addEventListener("click", function (e) {
    if (e.target === this) this.classList.add("hidden");
  });

  // ---- 開票・結果表示 ----
  function runSimulation() {
    state.result = engine.simulate(data, {
      supportFactors: supportFactors(),
      fixedVoteShares: state.fixedVoteShares,
      shohaFixedVoteShares: state.shohaFixedVoteShares,
      indFixedVoteShares: state.indFixedVoteShares,
      partyCoordinates: state.partyCoordinates,
      withdrawn: state.withdrawn,
      voteAllocations: state.voteAllocations,
      placement: state.placement,
      partyOverrides: state.partyOverrides,
      extraCandidates: state.extraCandidates,
      prDisabled: state.prDisabled,
      prRanks: state.prRanks,
      prOrder: state.prOrder
      // 内閣布陣は選挙結果に影響しないため渡さない
    });
    return state.result;
  }
  function renderResults() {
    var r = runSimulation();
    var maxTotal = Math.max.apply(null, GROUPS.map(function (g) { return r.tally[g.id].total; }).concat([1]));
    var html = "<table><tr><th>政党</th><th class='num'>小選挙区</th><th class='num'>比例</th><th class='num'>合計</th><th></th></tr>";
    GROUPS.slice().sort(function (a, b) { return r.tally[b.id].total - r.tally[a.id].total; })
      .forEach(function (g) {
        var t = r.tally[g.id];
        html += "<tr><td>" + partyTag(g.id) + "</td><td class='num'>" + t.smd +
          "</td><td class='num'>" + t.pr + "</td><td class='num'><strong>" + t.total + "</strong></td>" +
          "<td style='width:40%'><div class='seat-bar' style='background:" + g.color +
          ";width:" + (t.total / maxTotal * 100) + "%'></div></td></tr>";
      });
    html += "</table><p>過半数 241議席 / 3分の2 320議席</p>";
    document.getElementById("seat-board").innerHTML = html;

    var bh = "<table><tr><th>ブロック</th><th class='num'>定数</th><th>政党別議席（得票率）</th></tr>";
    r.blockResults.forEach(function (br) {
      var parts = Object.keys(br.partyResults)
        .filter(function (p) { return br.partyResults[p].seats > 0; })
        .sort(function (a, b) { return br.partyResults[b].seats - br.partyResults[a].seats; })
        .map(function (p) {
          var pr = br.partyResults[p];
          var names = pr.winners.map(function (e) {
            return '<button class="cand-name" data-profile="' + e.candidateId + '">' + esc(e.name) + "</button>";
          }).join("、");
          return partyTag(p) + " " + pr.seats + "議席（" + pr.votesShare.toFixed(1) + "%）: " + names;
        }).join("<br>");
      bh += "<tr><td>" + esc(br.block.name) + "</td><td class='num'>" + br.block.seats +
        "</td><td>" + parts + "</td></tr>";
    });
    bh += "</table>";
    var blockWrap = document.getElementById("block-results");
    blockWrap.innerHTML = bh;
    bindCandidateButtons(blockWrap);

    renderDistrictResults();
  }
  function renderDistrictResults() {
    if (!state.result) return;
    var q = document.getElementById("result-search").value.trim();
    var html = "<table><tr><th>選挙区</th><th>当選者</th><th>政党</th><th class='num'>予測得票率</th><th>次点</th><th class='num'>惜敗率</th></tr>";
    state.result.districtResults.forEach(function (dr) {
      var w = dr.winner;
      if (!w) return;
      if (q && dr.district.districtName.indexOf(q) < 0 && w.name.indexOf(q) < 0) return;
      var second = dr.rows[1];
      html += "<tr><td>" + esc(dr.district.districtName) + "</td>" +
        '<td><button class="cand-name" data-profile="' + w.id + '">' + esc(w.name) + "</button></td>" +
        "<td>" + partyTag(w.party) + "</td>" +
        "<td class='num'>" + dr.rows[0].share.toFixed(1) + "%</td>" +
        "<td>" + (second ? esc(second.candidate.name) : "—") + "</td>" +
        "<td class='num'>" + (second ? (second.share / dr.rows[0].share * 100).toFixed(1) + "%" : "—") + "</td></tr>";
    });
    html += "</table>";
    var wrap = document.getElementById("district-results");
    wrap.innerHTML = html;
    bindCandidateButtons(wrap);
  }
  document.getElementById("run-election").addEventListener("click", renderResults);
  document.getElementById("result-search").addEventListener("input", renderDistrictResults);


  // ---- 比例名簿編集（全ブロック・全政党） ----
  var prBlockFilter = document.getElementById("pr-block-filter");
  var prPartyFilter = document.getElementById("pr-party-filter");
  data.blocks.forEach(function (b) {
    var o = document.createElement("option");
    o.value = b.id; o.textContent = b.name + "ブロック（定数" + b.seats + "）";
    prBlockFilter.appendChild(o);
  });
  (function () {
    var all = document.createElement("option");
    all.value = ""; all.textContent = "全政党";
    prPartyFilter.appendChild(all);
    PARTY_CODES.forEach(function (pc) {
      var o = document.createElement("option");
      o.value = pc[0]; o.textContent = pc[1];
      prPartyFilter.appendChild(o);
    });
    // 諸派の内訳政党も選べるようにする
    [["hrp", "幸福実現党"], ["kaikaku", "新党改革"], ["nippon", "新党日本"]].forEach(function (pc) {
      var o = document.createElement("option");
      o.value = pc[0]; o.textContent = pc[1] + "（諸派）";
      prPartyFilter.appendChild(o);
    });
  })();

  // 直近のシミュレーションでの惜敗率（同順位内の表示順・表示値に使う）
  var prSeki = {};
  // 現在の名簿（史実名簿＋新規擁立）。各候補に実効順位 effRank を持たせ、
  // 順位昇順 → 同順位内は惜敗率降順 → 名簿内の並び順で並べる。
  // 実効順位はエンジンと同じ規則（prRanks 指定 > 史実順位、旧形式の
  // prOrder のみの場合は並び順の位置）。
  function currentPrList(blockId, party) {
    var raw = ((data.proportionalLists[blockId] || {})[party] || []).slice();
    state.extraCandidates.forEach(function (c) {
      if (!c.dual && !c.prOnly) return;
      var b = c.prBlock || (districtById[c.districtId] || {}).proportionalBlock;
      if (b !== blockId) return;
      if ((state.partyOverrides[c.id] || c.party) !== party) return;
      raw.push({ name: c.name, rank: c.prRank || 999, candidateId: c.id,
                 dual: !!c.dual, status: c.status || "新", isExtra: true });
    });
    var key = blockId + "|" + party;
    var order = state.prOrder[key];
    var hasRanks = Object.prototype.hasOwnProperty.call(state.prRanks, key);
    var overrides = hasRanks ? (state.prRanks[key] || {}) : null;
    var entries = raw.map(function (e, idx) {
      var copy = {};
      Object.keys(e).forEach(function (k) { copy[k] = e[k]; });
      if (overrides && typeof overrides[e.candidateId] === "number") {
        copy.effRank = Math.max(1, Math.floor(overrides[e.candidateId]));
      } else if (!overrides && order) {
        var oi = order.indexOf(e.candidateId);
        copy.effRank = oi >= 0 ? oi + 1 : order.length + e.rank;
      } else {
        copy.effRank = e.rank;
      }
      copy._origIndex = idx;
      copy._orderIndex = order ? order.indexOf(e.candidateId) : -1;
      return copy;
    });
    entries.sort(function (a, b2) {
      if (a.effRank !== b2.effRank) return a.effRank - b2.effRank;
      var sa = a.dual && typeof prSeki[a.candidateId] === "number" ? prSeki[a.candidateId] : 0;
      var sb = b2.dual && typeof prSeki[b2.candidateId] === "number" ? prSeki[b2.candidateId] : 0;
      if (sa !== sb) return sb - sa;
      var oa = a._orderIndex >= 0 ? a._orderIndex : 1e9 + a._origIndex;
      var ob = b2._orderIndex >= 0 ? b2._orderIndex : 1e9 + b2._origIndex;
      if (oa !== ob) return oa - ob;
      return a._origIndex - b2._origIndex;
    });
    return entries;
  }
  function setPrOrder(blockId, party, entries) {
    state.prOrder[blockId + "|" + party] = entries.map(function (e) { return e.candidateId; });
  }
  // 編集対象名簿の順位指定を実体化する。旧形式（prOrder のみ）の名簿を
  // 初めて編集するときは、現在の実効順位を全員分 prRanks に書き出してから
  // 編集を適用し、従来の並びを壊さない。
  function ensurePrRanks(blockId, party) {
    var key = blockId + "|" + party;
    if (!Object.prototype.hasOwnProperty.call(state.prRanks, key)) {
      var ranks = {};
      currentPrList(blockId, party).forEach(function (e) { ranks[e.candidateId] = e.effRank; });
      state.prRanks[key] = ranks;
    }
    return state.prRanks[key];
  }

  function renderPrLists() {
    var wrap = document.getElementById("pr-list");
    if (!wrap) return;
    // 同順位内は惜敗率順に表示するため、現在の設定で一度シミュレーションする
    var sim = runSimulation();
    prSeki = {};
    Object.keys(sim.candResult).forEach(function (id) {
      prSeki[id] = sim.candResult[id].sekihairitsu;
    });
    var blockId = prBlockFilter.value || data.blocks[0].id;
    var partyFilter = prPartyFilter.value;
    var q = document.getElementById("pr-search").value.trim();
    var lists = data.proportionalLists[blockId] || {};
    var parties = Object.keys(lists);
    state.extraCandidates.forEach(function (c) {
      var b = c.prBlock || (districtById[c.districtId] || {}).proportionalBlock;
      var party = state.partyOverrides[c.id] || c.party;
      if (b === blockId && parties.indexOf(party) < 0) parties.push(party);
    });
    parties.sort(function (a, b2) {
      return (lists[b2] || []).length - (lists[a] || []).length;
    });
    wrap.innerHTML = "";
    var shown = 0, disabled = 0;
    parties.forEach(function (party) {
      if (partyFilter && party !== partyFilter) return;
      var entries = currentPrList(blockId, party);
      var visible = entries.filter(function (e) { return !q || e.name.indexOf(q) >= 0; });
      if (!visible.length) return;
      shown += visible.length;
      var div = document.createElement("div");
      div.className = "district";
      var tieCounts = {};
      entries.forEach(function (e) { tieCounts[e.effRank] = (tieCounts[e.effRank] || 0) + 1; });
      var html = "<h4>" + partyTag(party) + " 名簿 " + entries.length + "人</h4>";
      visible.forEach(function (e) {
        var off = !!state.prDisabled[e.candidateId];
        if (off) disabled++;
        var home = candHome[e.candidateId];
        var tied = tieCounts[e.effRank] > 1;
        var seki = e.dual && typeof prSeki[e.candidateId] === "number"
          ? "・予測惜敗率" + prSeki[e.candidateId].toFixed(1) + "%" : "";
        html += '<div class="cand-row' + (off ? " withdrawn" : "") + (tied ? " pr-tie" : "") + '">' +
          '<label class="switch" title="比例名簿の有効／無効">' +
          '<input type="checkbox" data-pr-toggle="' + e.candidateId + '"' + (off ? "" : " checked") + ">" +
          '<span class="switch-label">' + (off ? "無効" : "有効") + "</span></label>" +
          '<span class="meta">順位</span>' +
          '<input type="number" min="1" value="' + e.effRank + '" style="width:4em" ' +
          'title="同じ順位を複数の候補者に設定できます。同順位の重複候補は惜敗率順に当選が決まります" ' +
          'data-pr-rank="' + e.candidateId + '" data-pr-block="' + blockId +
          '" data-pr-party="' + party + '">' +
          (tied ? '<span class="pr-tie-badge">' + e.effRank + "位（同順位 " +
            tieCounts[e.effRank] + "人）</span>" : "") +
          '<button class="cand-name" data-profile="' + e.candidateId + '">' + esc(e.name) + "</button>" +
          '<span class="meta">' + esc(e.status || "") +
          (e.dual ? "・比例重複" + (home ? "（" + esc(districtById[currentDistrictOf(e.candidateId)].districtName) + "）" : "") : "・比例単独") +
          seki +
          "・史実順位" + e.rank + (e.isExtra ? "・新規擁立" : "") + "</span>" +
          '<span class="ops">' +
          '<button data-pr-up="' + e.candidateId + '" data-pr-block="' + blockId +
          '" data-pr-party="' + party + '">↑</button>' +
          '<button data-pr-down="' + e.candidateId + '" data-pr-block="' + blockId +
          '" data-pr-party="' + party + '">↓</button></span></div>';
      });
      div.innerHTML = html;
      wrap.appendChild(div);
    });
    document.getElementById("pr-note").textContent =
      "表示 " + shown + "人 / 名簿無効 " + disabled + "人（全政党分を編集可能）";
    bindCandidateButtons(wrap);
    wrap.querySelectorAll("[data-pr-toggle]").forEach(function (b) {
      b.addEventListener("change", function () {
        if (b.checked) delete state.prDisabled[b.dataset.prToggle];
        else state.prDisabled[b.dataset.prToggle] = true;
        renderPrLists(); saveSettings();
      });
    });
    // ↑↓: 表示上となり合う候補者と入れ替える。順位が異なる相手とは
    // 順位を交換し（同順位グループへ入る／出る）、同じ順位の相手とは
    // 名簿内の並び順だけを入れ替える（比例単独同士のタイブレーク用）。
    function movePr(btn, delta) {
      var blockId2 = btn.dataset.prBlock, party2 = btn.dataset.prParty;
      var entries = currentPrList(blockId2, party2);
      var id = btn.dataset.prUp || btn.dataset.prDown;
      var idx = entries.findIndex(function (e) { return e.candidateId === id; });
      var to = idx + delta;
      if (idx < 0 || to < 0 || to >= entries.length) return;
      var ranks = ensurePrRanks(blockId2, party2);
      var a = entries[idx], b2 = entries[to];
      if (a.effRank !== b2.effRank) {
        ranks[a.candidateId] = b2.effRank;
        ranks[b2.candidateId] = a.effRank;
      }
      var tmp = entries[idx]; entries[idx] = entries[to]; entries[to] = tmp;
      setPrOrder(blockId2, party2, entries);
      renderPrLists(); saveSettings();
    }
    wrap.querySelectorAll("[data-pr-up]").forEach(function (b) {
      b.addEventListener("click", function () { movePr(b, -1); });
    });
    wrap.querySelectorAll("[data-pr-down]").forEach(function (b) {
      b.addEventListener("click", function () { movePr(b, 1); });
    });
    // 順位入力: その候補者の順位だけを変更する。他の候補者と同じ順位を
    // 設定すれば同順位になり、重複候補間では惜敗率順に当選が決まる。
    // 他の候補者の順位は動かさない。
    wrap.querySelectorAll("[data-pr-rank]").forEach(function (input) {
      input.addEventListener("change", function () {
        var blockId2 = input.dataset.prBlock, party2 = input.dataset.prParty;
        var id = input.dataset.prRank;
        var entries = currentPrList(blockId2, party2);
        if (!entries.some(function (e) { return e.candidateId === id; })) return;
        var ranks = ensurePrRanks(blockId2, party2);
        ranks[id] = Math.max(1, parseInt(input.value, 10) || 1);
        // 名簿内の並び順では、同じ順位グループの末尾に置く
        var rest = entries.filter(function (e) { return e.candidateId !== id; });
        var moved = entries.find(function (e) { return e.candidateId === id; });
        var insertAt = rest.length;
        for (var i = 0; i < rest.length; i++) {
          if (rest[i].effRank > ranks[id]) { insertAt = i; break; }
        }
        rest.splice(insertAt, 0, moved);
        setPrOrder(blockId2, party2, rest);
        renderPrLists(); saveSettings();
      });
    });
  }
  prBlockFilter.addEventListener("change", renderPrLists);
  prPartyFilter.addEventListener("change", renderPrLists);
  document.getElementById("pr-search").addEventListener("input", renderPrLists);
  document.getElementById("reset-pr").addEventListener("click", function () {
    state.prDisabled = {}; state.prRanks = {}; state.prOrder = {};
    renderPrLists(); saveSettings();
  });

  // ---- 議員データ参照（解散前衆院478人・参院241人） ----
  var memberHouse = document.getElementById("member-house");
  var memberGroupFilter = document.getElementById("member-group-filter");
  var memberPartyFilter = document.getElementById("member-party-filter");
  function refreshMemberFilters() {
    var members = memberHouse.value === "senate" ? data.senateMembers : data.houseMembers;
    var groups = [], parties = [];
    members.forEach(function (m) {
      var g = memberHouse.value === "senate" ? m.group : m.caucus;
      if (g && groups.indexOf(g) < 0) groups.push(g);
      if (m.party && parties.indexOf(m.party) < 0) parties.push(m.party);
    });
    memberGroupFilter.innerHTML = '<option value="">全会派</option>' + groups.sort().map(function (g) {
      return '<option value="' + esc(g) + '">' + esc(g) + "</option>";
    }).join("");
    memberPartyFilter.innerHTML = '<option value="">全政党</option>' + parties.sort().map(function (p) {
      return '<option value="' + esc(p) + '">' + esc(p) + "</option>";
    }).join("");
  }
  function renderMembers() {
    var isSenate = memberHouse.value === "senate";
    var members = isSenate ? data.senateMembers : data.houseMembers;
    var q = document.getElementById("member-search").value.trim();
    var gf = memberGroupFilter.value, pf = memberPartyFilter.value;
    var traitFilter = document.getElementById("member-trait-filter").value;
    // 当選回数・年齢・特性タグを付与する。衆院の当選回数は解散時点
    // （2009年当選分を含まない）、参院の年齢は2009年時点の概算。
    var historicalWinners = historicalWinnerIds();
    var people = members.map(function (m) {
      var profile = isSenate
        ? (data.senateProfiles && data.senateProfiles[m.id])
        : data.profiles[m.candidateId2009];
      var wins = null, age = null;
      if (isSenate) {
        wins = profile && typeof profile.senateWins === "number"
          ? profile.senateWins : null;
        age = senateAge2009(profile);
      } else if (profile) {
        wins = typeof profile.houseWins === "number"
          ? profile.houseWins - (historicalWinners[m.candidateId2009] ? 1 : 0)
          : null;
        age = typeof profile.age === "number" ? profile.age : null;
      }
      return {
        member: m, name: m.name, reading: profile && profile.reading,
        partyName: m.party, house: isSenate ? "参" : "衆",
        female: typeof m.female === "boolean" ? m.female : null,
        wins: wins, age: age, traits: personTraits(profile, isSenate
          ? { name: m.name, senateId: m.id }
          : { name: m.name, candidateId: m.candidateId2009 })
      };
    });
    var rows = people.filter(function (person) {
      var m = person.member;
      var g = isSenate ? m.group : m.caucus;
      if (gf && g !== gf) return false;
      if (pf && m.party !== pf) return false;
      if (!matchesTraitFilter(person, traitFilter)) return false;
      if (q && (m.name + " " + (m.constituency || "") + " " + (m.party || "")).indexOf(q) < 0) return false;
      return true;
    });
    sortPeople(rows, document.getElementById("member-sort").value);
    var html = "<table><tr><th>氏名</th><th>政党</th><th>会派</th><th>選挙区・区分</th>" +
      "<th class='num'>当選回数</th><th class='num'>年齢</th><th>特性タグ</th><th>" +
      (isSenate ? "改選年" : "2009年出馬") + "</th></tr>";
    rows.forEach(function (person) {
      var m = person.member;
      var groupId = MEMBER_PARTY_GROUP[m.party];
      html += "<tr><td>" +
        (isSenate
          ? '<button class="cand-name" data-senate-profile="' + m.id + '">' + esc(m.name) + "</button>"
          : m.candidateId2009
            ? '<button class="cand-name" data-profile="' + m.candidateId2009 + '">' + esc(m.name) + "</button>"
            : "<strong>" + esc(m.name) + "</strong>") +
        "</td><td>" + (groupId ? partyTag(groupId) + " " : "") + esc(m.party || "") +
        "</td><td>" + esc((isSenate ? m.group : m.caucus) || "") +
        "</td><td>" + esc(m.constituency || m.proportionalBlock || "") +
        (m.note ? '<div class="meta">' + esc(m.note) + "</div>" : "") +
        "</td><td class='num'>" + (person.wins === null ? "—" : person.wins + "回") +
        "</td><td class='num'>" + (person.age === null ? "—" : person.age + "歳") +
        "</td><td>" + traitTagsHtml(person.traits) +
        "</td><td>" +
        (isSenate ? esc(m.termEndYear || "") : (m.ranIn2009 ? "出馬" : "不出馬")) +
        "</td></tr>";
    });
    html += "</table>";
    var wrap = document.getElementById("member-list");
    wrap.innerHTML = html;
    bindCandidateButtons(wrap);
    wrap.querySelectorAll("[data-senate-profile]").forEach(function (b) {
      b.addEventListener("click", function () { showSenateProfile(b.dataset.senateProfile); });
    });
    document.getElementById("member-note").textContent =
      (isSenate ? "参議院" : "衆議院（解散前）") + " 表示 " + rows.length + " / " + members.length + "人";
  }
  memberHouse.addEventListener("change", function () { refreshMemberFilters(); renderMembers(); });
  memberGroupFilter.addEventListener("change", renderMembers);
  memberPartyFilter.addEventListener("change", renderMembers);
  document.getElementById("member-search").addEventListener("input", renderMembers);
  document.getElementById("member-sort").addEventListener("change", renderMembers);
  fillTraitFilter(document.getElementById("member-trait-filter"));
  document.getElementById("member-trait-filter").addEventListener("change", renderMembers);
  refreshMemberFilters();

  // ---- 開票・速報表示（地図・テロップ演出）----
  var counting = window.SimCounting;
  // 選挙区マップ: 日本地図の形は模さず、都道府県ごとの行に選挙区セルを
  // 大きめに並べる（北海道から沖縄まで、選挙区番号順）。色分けの進行が見やすい。
  var cs = null; // 開票・速報表示の状態

  function buildCountingMap() {
    var byPref = {}, prefOrder = [];
    data.constituencies.forEach(function (d) {
      if (!byPref[d.prefecture]) { byPref[d.prefecture] = []; prefOrder.push(d.prefecture); }
      byPref[d.prefecture].push(d);
    });
    var html = "";
    prefOrder.forEach(function (pref) {
      var districts = byPref[pref].slice().sort(function (a, b) { return a.number - b.number; });
      html += '<div class="pref-row"><div class="pref-head">' + esc(pref) +
        ' <span class="pref-count" id="pref-count-' + esc(pref) + '">0/' + districts.length +
        '確定</span></div><div class="pref-cells">';
      districts.forEach(function (d) {
        html += '<button type="button" class="district-cell uncalled" id="cell-' + d.districtId +
          '" data-pref="' + esc(pref) + '" title="' + esc(d.districtName) + '（未確定）">' +
          '<span class="cell-num">' + d.number + '</span>' +
          '<span class="cell-name"></span></button>';
      });
      html += "</div></div>";
    });
    document.getElementById("counting-map").innerHTML = html;
    document.getElementById("counting-legend").innerHTML = GROUPS.map(function (g) {
      return '<span><span class="swatch" style="background:' + g.color + '"></span>' + esc(g.name) + "</span>";
    }).join("") + '<span><span class="swatch uncalled-swatch"></span>未確定</span>';
  }

  // 比例11ブロック表示: ブロックごとに定数分のセル。当選者名入り。
  function buildCountingPr(result) {
    cs.prSummary = counting.prBlockSummary(result, engine);
    var html = "";
    cs.prSummary.forEach(function (bs) {
      html += '<div class="pref-row pr-block-row" id="pr-block-' + bs.block.id + '">' +
        '<div class="pref-head">' + esc(bs.block.name) + 'ブロック' +
        '<span class="pref-count">定数' + bs.seats + '・<span class="pr-state">未確定</span></span></div>' +
        '<div><div class="pref-cells">';
      bs.cells.forEach(function (cell, i) {
        html += '<button type="button" class="district-cell pr-cell uncalled" ' +
          'id="pr-cell-' + bs.block.id + "-" + i + '" title="' +
          esc(bs.block.name) + 'ブロック（未確定）">' +
          '<span class="cell-num">' + (i + 1) + '</span><span class="cell-name"></span></button>';
      });
      html += '</div><div class="pr-block-detail meta">配分確定後に政党別議席・得票率を表示します</div></div></div>';
    });
    document.getElementById("counting-pr").innerHTML = html;
  }

  function revealPrBlock(br, minute) {
    var bs = (cs.prSummary || []).filter(function (x) { return x.block.id === br.block.id; })[0];
    if (!bs) return;
    bs.cells.forEach(function (cell, i) {
      var el = document.getElementById("pr-cell-" + bs.block.id + "-" + i);
      if (!el) return;
      if (!cell) {
        el.className = "district-cell pr-cell vacant";
        el.title = bs.block.name + "ブロック 空席（候補者不足）";
        el.querySelector(".cell-name").textContent = "空席";
        return;
      }
      var g = groupById[cell.group];
      el.className = "district-cell pr-cell just-called";
      el.style.background = g.color;
      el.style.color = g.text || "#fff";
      el.title = bs.block.name + "ブロック " + cell.name + "（" + g.name +
        "）比例当選確実 " + counting.clockLabel(minute);
      el.querySelector(".cell-name").textContent = cell.name;
      el.onclick = function () { showProfile(cell.candidateId); };
      setTimeout(function () { el.classList.remove("just-called"); }, 2000);
    });
    var row = document.getElementById("pr-block-" + bs.block.id);
    if (row) {
      row.querySelector(".pr-state").textContent =
        "確定 " + counting.clockLabel(minute);
      row.querySelector(".pr-block-detail").innerHTML = bs.parties
        .filter(function (pr) { return pr.seats > 0 || pr.votesShare >= 1; })
        .map(function (pr) {
          return partyTag(pr.party) + " " + pr.winnerCount + "議席（得票率" +
            pr.votesShare.toFixed(1) + "%）";
        }).join("　");
    }
  }

  function updatePrefCounts() {
    var counts = {}, totals = {};
    document.querySelectorAll("#counting-map .district-cell").forEach(function (cell) {
      var pref = cell.dataset.pref;
      totals[pref] = (totals[pref] || 0) + 1;
      if (!cell.classList.contains("uncalled")) counts[pref] = (counts[pref] || 0) + 1;
    });
    Object.keys(totals).forEach(function (pref) {
      var el = document.getElementById("pref-count-" + pref);
      if (el) el.textContent = (counts[pref] || 0) + "/" + totals[pref] + "確定";
    });
  }

  function initCounting() {
    if (cs && cs.timer) clearInterval(cs.timer);
    var result = runSimulation();
    cs = {
      result: result,
      timeline: counting.buildTimeline(result, engine),
      minute: -1,       // 未開始
      eventIndex: 0,    // 次に消化するイベント
      timer: null,
      finished: false
    };
    buildCountingMap();
    buildCountingPr(result);
    document.getElementById("ticker-log").innerHTML = "";
    document.getElementById("counting-recent").innerHTML = "";
    document.getElementById("ticker-text").textContent = "開票開始を押してください";
    document.getElementById("counting-to-results").classList.add("hidden");
    document.getElementById("counting-start").disabled = false;
    document.getElementById("counting-pause").disabled = true;
    renderCountingBoard();
    updateCountingClock();
  }

  function updateCountingClock() {
    var m = Math.max(cs.minute, 0);
    document.getElementById("counting-clock").textContent = counting.clockLabel(m);
    var t = counting.tallyAt(cs.timeline, m, engine);
    document.getElementById("counting-progress").textContent =
      "開票率 約" + (cs.minute < 0 ? 0 : counting.countingRate(m)) + "% / 確定 " +
      t.seats + "・" + cs.timeline.totalSeats + "議席（小選挙区 " + t.calledDistricts +
      "/300・比例ブロック " + t.calledBlocks + "/11）";
  }

  function renderCountingBoard() {
    var t = counting.tallyAt(cs.timeline, Math.max(cs.minute, 0), engine);
    var maxTotal = Math.max.apply(null, GROUPS.map(function (g) { return t.tally[g.id]; }).concat([241]));
    var html = "<table><tr><th>政党</th><th class='num'>確定議席</th><th></th></tr>";
    GROUPS.slice().sort(function (a, b) { return t.tally[b.id] - t.tally[a.id]; }).forEach(function (g) {
      html += "<tr><td>" + partyTag(g.id) + "</td><td class='num'><strong>" + t.tally[g.id] +
        "</strong></td><td style='width:45%'><div class='seat-bar' style='background:" + g.color +
        ";width:" + (t.tally[g.id] / maxTotal * 100) + "%'></div></td></tr>";
    });
    html += "</table><p>過半数 241議席 / 3分の2 320議席</p>";
    document.getElementById("counting-board").innerHTML = html;
  }

  function pushTicker(minute, text) {
    var tt = document.getElementById("ticker-text");
    tt.textContent = text;
    tt.classList.remove("flash");
    void tt.offsetWidth; // アニメーション再始動
    tt.classList.add("flash");
    var li = document.createElement("li");
    li.innerHTML = '<span class="time">' + counting.clockLabel(minute) + "</span>" + esc(text);
    var log = document.getElementById("ticker-log");
    log.insertBefore(li, log.firstChild);
  }

  // minute まで時刻を進め、跨いだイベントを消化する
  function advanceCountingTo(minute) {
    if (!cs || cs.finished && minute <= cs.minute) return;
    cs.minute = Math.min(minute, cs.timeline.finalMinute);
    var recent = [];
    while (cs.eventIndex < cs.timeline.events.length &&
           cs.timeline.events[cs.eventIndex].minute <= cs.minute) {
      var ev = cs.timeline.events[cs.eventIndex++];
      if (ev.type === "district") {
        var dr = ev.districtResult;
        var cell = document.getElementById("cell-" + dr.district.districtId);
        if (cell) {
          var g = groupById[engine.PARTY_TO_GROUP[dr.winner.party] || "shoha"];
          cell.className = "district-cell just-called";
          cell.style.background = g.color;
          cell.style.color = g.text || "#fff";
          cell.title = dr.district.districtName + " " + dr.winner.name + "（" + g.name +
            "）当選確実 " + counting.clockLabel(ev.minute);
          cell.querySelector(".cell-name").textContent = dr.winner.name;
          cell.onclick = function () { showProfile(dr.winner.id); };
          (function (c) {
            setTimeout(function () { c.classList.remove("just-called"); }, 2000);
          })(cell);
        }
        recent.push(ev);
      }
      if (ev.type === "pr") revealPrBlock(ev.blockResult, ev.minute);
      ev.tickers.forEach(function (text) { pushTicker(ev.minute, text); });
    }
    if (recent.length) {
      var ul = document.getElementById("counting-recent");
      recent.slice(-8).reverse().forEach(function (ev) {
        var dr = ev.districtResult;
        var li = document.createElement("li");
        li.innerHTML = '<span class="time">' + counting.clockLabel(ev.minute) + "</span> " +
          esc(dr.district.districtName) + " " + partyTag(dr.winner.party) + " " +
          '<button class="cand-name" data-profile="' + dr.winner.id + '">' + esc(dr.winner.name) +
          "</button> 当選確実";
        ul.insertBefore(li, ul.firstChild);
      });
      while (ul.children.length > 10) ul.removeChild(ul.lastChild);
      bindCandidateButtons(ul);
    }
    renderCountingBoard();
    updateCountingClock();
    updatePrefCounts();
    if (cs.eventIndex >= cs.timeline.events.length) finishCounting();
  }

  function finishCounting() {
    if (cs.finished) return;
    cs.finished = true;
    if (cs.timer) { clearInterval(cs.timer); cs.timer = null; }
    document.getElementById("counting-pause").disabled = true;
    document.getElementById("counting-start").disabled = true;
    document.getElementById("counting-to-results").classList.remove("hidden");
  }

  document.getElementById("counting-start").addEventListener("click", function () {
    if (!cs) initCounting();
    if (cs.timer || cs.finished) return;
    if (cs.minute < 0) advanceCountingTo(0);
    document.getElementById("counting-start").disabled = true;
    document.getElementById("counting-pause").disabled = false;
    cs.timer = setInterval(function () {
      var speed = parseFloat(document.getElementById("counting-speed").value); // 1秒あたりの進行分
      advanceCountingTo(cs.minute + speed * 0.1);
    }, 100);
  });
  document.getElementById("counting-pause").addEventListener("click", function () {
    if (cs && cs.timer) { clearInterval(cs.timer); cs.timer = null; }
    document.getElementById("counting-start").disabled = false;
    document.getElementById("counting-start").textContent = "再開";
    document.getElementById("counting-pause").disabled = true;
  });
  document.getElementById("counting-skip").addEventListener("click", function () {
    if (!cs) initCounting();
    advanceCountingTo(Math.max(cs.minute, 0) + 30);
  });
  document.getElementById("counting-finish").addEventListener("click", function () {
    if (!cs) initCounting();
    advanceCountingTo(cs.timeline.finalMinute);
  });
  document.getElementById("counting-reset").addEventListener("click", function () {
    document.getElementById("counting-start").textContent = "開票開始";
    initCounting();
    setCountingView("live");
  });
  // 開票終了後は同じ画面内の結果表示へ進む
  document.getElementById("counting-to-results").addEventListener("click", function () {
    setCountingView("results");
    setHash("results");
    var screen = document.getElementById("screen-counting");
    if (screen && screen.scrollIntoView) screen.scrollIntoView();
  });

  // ---- 内閣編成（解散前）・首班指名・組閣（開票後） ----
  // 史実当選者のID集合（衆院議員の解散時点の当選回数を出すために使う）
  var historicalWinnersCache = null;
  function historicalWinnerIds() {
    if (historicalWinnersCache) return historicalWinnersCache;
    var result = engine.simulate(data, {});
    var ids = {};
    result.districtResults.forEach(function (dr) {
      if (dr.winner) ids[dr.winner.id] = true;
    });
    Object.keys(result.prWinners).forEach(function (id) { ids[id] = true; });
    historicalWinnersCache = ids;
    return ids;
  }
  // 閣僚候補プール: 解散前衆院478人・参院241人。
  // 各要素は名前・政党・選挙区・当選回数・年齢・女性判定・特性タグを持つ。
  // 衆院の当選回数は解散時点（2009年当選分を含まない）、参院の年齢は
  // 2009年時点の概算。年齢・当選回数が判定できない人は null。
  var memberPool = [];
  (function buildMemberPool() {
    var winners = historicalWinnerIds();
    data.houseMembers.forEach(function (m) {
      var profile = data.profiles[m.candidateId2009];
      memberPool.push({
        name: m.name, house: "衆", partyName: m.party, caucus: m.caucus || "",
        constituency: m.constituency || m.proportionalBlock || "",
        group: MEMBER_PARTY_GROUP[m.party] || "ind",
        candidateId: m.candidateId2009 || undefined,
        reading: profile && profile.reading,
        wins: profile && typeof profile.houseWins === "number"
          ? profile.houseWins - (winners[m.candidateId2009] ? 1 : 0) : null,
        age: profile && typeof profile.age === "number" ? profile.age : null,
        female: typeof m.female === "boolean" ? m.female : null,
        traits: personTraits(profile,
          { name: m.name, candidateId: m.candidateId2009 }),
        cabinetExperience: cabinetExperienceOf(profile,
          { name: m.name, candidateId: m.candidateId2009 }),
        label: m.name + "（衆・" + m.party + (m.constituency ? "・" + m.constituency : "") + "）"
      });
    });
    data.senateMembers.forEach(function (m) {
      var profile = data.senateProfiles && data.senateProfiles[m.id];
      memberPool.push({
        name: m.name, house: "参", partyName: m.party, caucus: m.group || "",
        constituency: m.constituency || "",
        group: MEMBER_PARTY_GROUP[m.party] || "ind",
        senateId: m.id, houseType: "senate",
        reading: profile && profile.reading,
        wins: profile && typeof profile.senateWins === "number"
          ? profile.senateWins : null,
        age: senateAge2009(profile),
        female: typeof m.female === "boolean" ? m.female : null,
        traits: personTraits(profile, { name: m.name, senateId: m.id }),
        cabinetExperience: cabinetExperienceOf(profile,
          { name: m.name, senateId: m.id }),
        label: m.name + "（参・" + m.party + (m.constituency ? "・" + m.constituency : "") + "）"
      });
    });
  })();
  var memberPoolByKey = peopleByKey(memberPool);

  // 内閣布陣エントリを作る。person はピッカーで選んだ人物オブジェクト
  // （候補者ID・参院ID付き）でも、旧形式設定の移行用の氏名文字列でもよい。
  function memberEntry(post, person) {
    var pool = typeof person === "string"
      ? memberPoolByKey[person] : person;
    if (!pool || !pool.name) return null;
    var entry = { post: post, name: pool.name, group: pool.group };
    if (pool.candidateId) entry.candidateId = pool.candidateId;
    if (pool.senateId) entry.senateId = pool.senateId;
    return entry;
  }

  // ---- 兼任表示ヘルパー ----
  // 現在編集中の行（excludeIndex）を除いた、人物キー -> 他ポスト一覧。
  // ピッカーで「既に他ポストを兼任中」と分かるようにするために使う。
  // IDのある行は人物キーで、IDのない行（旧設定の氏名保存分）は氏名で
  // 引けるよう両方に登録し、同名の別人へ兼任バッジを付けない。
  function otherPostsByPerson(rows, nameKey, excludeIndex) {
    var map = {};
    (rows || []).forEach(function (row, i) {
      if (i === excludeIndex) return;
      var name = row && row[nameKey];
      if (!name) return;
      var key = engine.personKey(row);
      if (key && key !== "name:" + name) {
        (map[key] = map[key] || []).push(row.post);
      } else {
        (map[name] = map[name] || []).push(row.post);
      }
    });
    return map;
  }

  // ---- 議員ピッカー（ポップアップ式選択）----
  // pool の各要素: {name, house:"衆"|"参", partyName, caucus, constituency,
  //   group, wins, age, female, traits, candidateId?, senateId?}
  // 一覧には名前・政党・選挙区・当選回数・年齢・特性タグを小さく表示する。
  // 選択ボタンは人物キー（候補者ID・参院ID優先）で人物を特定するため、
  // 同名の別人もそれぞれ選択できる。
  // opts.assignments: {人物キーまたは氏名: [他ポスト,...]} があれば
  // 兼任中バッジを表示する。
  // 既に他ポストに入っている人物もそのまま選択できる（兼任可能）。
  var pickerState = null;
  function openPicker(opts) {
    pickerState = opts;
    document.getElementById("picker-title").textContent = opts.title || "議員を選択";
    var parties = [], caucuses = [];
    opts.pool.forEach(function (m) {
      if (m.partyName && parties.indexOf(m.partyName) < 0) parties.push(m.partyName);
      if (m.caucus && caucuses.indexOf(m.caucus) < 0) caucuses.push(m.caucus);
    });
    document.getElementById("picker-party").innerHTML =
      '<option value="">全政党</option>' + parties.sort().map(function (x) {
        return '<option value="' + esc(x) + '">' + esc(x) + "</option>";
      }).join("");
    document.getElementById("picker-caucus").innerHTML =
      '<option value="">全会派</option>' + caucuses.sort().map(function (x) {
        return '<option value="' + esc(x) + '">' + esc(x) + "</option>";
      }).join("");
    ["picker-search", "picker-constituency"]
      .forEach(function (id) { document.getElementById(id).value = ""; });
    fillTraitFilter(document.getElementById("picker-trait-filter"));
    document.getElementById("picker-house").value = "";
    document.getElementById("picker-party").value = "";
    document.getElementById("picker-caucus").value = "";
    document.getElementById("picker-trait-filter").value = "";
    document.getElementById("picker-sort").value = "name";
    document.getElementById("picker-modal").classList.remove("hidden");
    renderPickerList();
  }
  function closePicker() {
    document.getElementById("picker-modal").classList.add("hidden");
    pickerState = null;
  }
  function renderPickerList() {
    if (!pickerState) return;
    var house = document.getElementById("picker-house").value;
    var q = document.getElementById("picker-search").value.trim();
    var party = document.getElementById("picker-party").value;
    var caucus = document.getElementById("picker-caucus").value;
    var cq = document.getElementById("picker-constituency").value.trim();
    var traitFilter = document.getElementById("picker-trait-filter").value;
    var sortMode = document.getElementById("picker-sort").value;
    var rows = pickerState.pool.filter(function (m) {
      if (house && m.house !== house) return false;
      if (q && m.name.indexOf(q) < 0) return false;
      if (party && m.partyName !== party) return false;
      if (caucus && m.caucus !== caucus) return false;
      if (cq && (m.constituency || "").indexOf(cq) < 0) return false;
      if (!matchesTraitFilter(m, traitFilter)) return false;
      return true;
    });
    sortPeople(rows, sortMode);
    // 該当者全員を表示する。首班指名では衆院当選議員480人＋参議院議員
    // 238人の718人（無変更時）、内閣編成では解散前衆参719人が対象になりうるが、
    // この規模の表描画は問題ない。
    // 先頭だけに絞ると、氏名順で後ろの議員（鳩山由紀夫など）が
    // 検索しない限り選択できず、他党候補を選べないように見えてしまう。
    var shown = rows;
    var html = "<table><tr><th>衆/参</th><th>名前</th><th>政党</th><th>会派</th>" +
      "<th>選挙区</th><th class='num'>当選回数</th><th class='num'>年齢</th><th></th></tr>";
    shown.forEach(function (m) {
      var assignments = pickerState.assignments || {};
      var others = assignments[engine.personKey(m)] ||
        assignments[m.name] || [];
      var concurrent = others.length
        ? ' <span class="concurrent-badge" title="兼任中: ' + esc(others.join("・")) +
          '">兼任中（他' + others.length + "ポスト）</span>" +
          '<br><span class="meta">' + esc(others.join("・")) + "</span>"
        : "";
      html += "<tr><td>" + esc(m.house) + "</td><td><strong>" + esc(m.name) + "</strong>" +
        concurrent + traitTagsHtml(m.traits) + "</td>" +
        "<td>" + partyTag(m.group) + " " + esc(m.partyName || "") + "</td>" +
        "<td>" + esc(m.caucus || "") + "</td><td>" + esc(m.constituency || "") + "</td>" +
        "<td class='num'>" + (typeof m.wins === "number" ? m.wins + "回" : "—") + "</td>" +
        "<td class='num'>" + (typeof m.age === "number" ? m.age + "歳" : "—") + "</td>" +
        '<td><button data-picker-select="' + esc(engine.personKey(m)) +
        '">選択</button></td></tr>';
    });
    html += "</table>";
    if (!shown.length) html = "<p>条件に合う議員がいません。</p>";
    var wrap = document.getElementById("picker-list");
    wrap.innerHTML = html;
    document.getElementById("picker-note").textContent =
      "該当 " + rows.length + "人（全員表示）";
    wrap.querySelectorAll("[data-picker-select]").forEach(function (b) {
      b.addEventListener("click", function () {
        var chosen = pickerState.pool.filter(function (m) {
          return engine.personKey(m) === b.dataset.pickerSelect;
        })[0];
        var cb = pickerState.onSelect;
        closePicker();
        if (cb) cb(chosen);
      });
    });
  }
  ["picker-house", "picker-party", "picker-caucus", "picker-sort",
   "picker-trait-filter"].forEach(function (id) {
    document.getElementById(id).addEventListener("change", renderPickerList);
  });
  ["picker-search", "picker-constituency"]
    .forEach(function (id) {
      document.getElementById(id).addEventListener("input", renderPickerList);
    });
  document.getElementById("picker-close").addEventListener("click", closePicker);
  document.getElementById("picker-cancel").addEventListener("click", closePicker);
  document.getElementById("picker-clear").addEventListener("click", function () {
    var cb = pickerState && pickerState.onSelect;
    closePicker();
    if (cb) cb(null);
  });
  document.getElementById("picker-modal").addEventListener("click", function (e) {
    if (e.target === this) closePicker();
  });

  function renderPreCabinet() {
    state.cabinetLineup = engine.sortCabinetPosts(state.cabinetLineup);
    var lineup = state.cabinetLineup;
    var isHistorical = JSON.stringify(lineup.map(function (e) { return e.post + "|" + e.name; })) ===
      JSON.stringify(engine.sortCabinetPosts(engine.HISTORICAL_CABINET).map(function (e) { return e.post + "|" + e.name; }));
    document.getElementById("cabinet-summary").innerHTML =
      (isHistorical
        ? "<p>現在の布陣は史実の麻生内閣（解散時点）です。</p>" : "") +
      cabinetSummaryHtml(lineup, memberPool);

    var html = '<div class="toolbar"><button id="reset-lineup">史実の麻生内閣に戻す</button>' +
      '<span class="meta">「選択」で議員ピッカーから大臣を選べます。' +
      "特命担当大臣は下で創設できます。</span></div>" +
      "<table><tr><th>ポスト</th><th>大臣</th><th>政党</th><th></th></tr>";
    lineup.forEach(function (row, i) {
      var person = row.name ? findPersonByRow(memberPoolByKey, row) : null;
      html += "<tr><td>" + esc(row.post) + "</td><td>" +
        (row.name ? "<strong>" + esc(row.name) + "</strong> " : "（空席） ") +
        '<button data-pick-lineup="' + i + '">選択</button>' +
        (person ? traitTagsHtml(person.traits) : "") +
        "</td><td>" + (row.name ? partyTag(row.group) : "—") +
        '</td><td><button data-remove-lineup-post="' + i + '">ポスト削除</button></td></tr>';
    });
    html += "</table>" +
      '<div class="toolbar"><input type="text" id="new-lineup-post" ' +
      'placeholder="内閣府特命担当大臣（○○担当）">' +
      '<button id="add-lineup-post">特命担当大臣を創設</button></div>';
    var wrap = document.getElementById("pre-cabinet");
    wrap.innerHTML = html;
    wrap.querySelectorAll("[data-pick-lineup]").forEach(function (b) {
      b.addEventListener("click", function () {
        var i = parseInt(b.dataset.pickLineup, 10);
        openPicker({
          title: state.cabinetLineup[i].post + " を選択",
          pool: memberPool,
          assignments: otherPostsByPerson(state.cabinetLineup, "name", i),
          onSelect: function (chosen) {
            if (!chosen) {
              state.cabinetLineup[i] = { post: state.cabinetLineup[i].post, name: "", group: "ind" };
            } else {
              state.cabinetLineup[i] = memberEntry(state.cabinetLineup[i].post, chosen);
            }
            state.result = null;
            renderPreCabinet(); saveSettings();
          }
        });
      });
    });
    wrap.querySelectorAll("[data-remove-lineup-post]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.cabinetLineup.splice(parseInt(b.dataset.removeLineupPost, 10), 1);
        state.result = null;
        renderPreCabinet(); saveSettings();
      });
    });
    document.getElementById("add-lineup-post").addEventListener("click", function () {
      var input = document.getElementById("new-lineup-post");
      var name = input.value.trim() || "内閣府特命担当大臣";
      if (name.indexOf("特命担当大臣") < 0) name = "内閣府特命担当大臣（" + name + "）";
      state.cabinetLineup.push({ post: name, name: "", group: "ind" });
      state.cabinetLineup = engine.sortCabinetPosts(state.cabinetLineup);
      renderPreCabinet(); saveSettings();
    });
    document.getElementById("reset-lineup").addEventListener("click", function () {
      state.cabinetLineup = engine.sortCabinetPosts(cloneLineup(engine.HISTORICAL_CABINET));
      state.result = null;
      renderPreCabinet(); saveSettings();
    });
  }

  // ---- 首班指名 ----
  // 党首デフォルト（2009年8月30日投開票時点の党首。自党候補がデフォルト）。
  // 社民党党首の福島瑞穂（福島みずほ）は参議院議員のため、指名対象には
  // 参院議員も含める。ただし連立相手の社民・国民新は、党首デフォルトより
  // 連立デフォルト（engine.PM_COALITION_DEFAULTS＝鳩山由紀夫）が優先される。
  // 連立相手でなくなった場合や投票先を選び直す場合の基準が党首デフォルト。
  // 国民新党は投開票時点の代表・綿貫民輔が落選して代表代行の亀井静香が
  // 代表に昇格したため亀井静香、諸派は参院の改革クラブ代表・渡辺秀央、
  // 無所属は党首がないため史実の首班指名で無所属票を受けた平沼赳夫とする。
  // 幸福実現党総裁・大川隆法は落選し議席もないため通常は表示されないが、
  // シミュレーションで当選した場合は党首デフォルトとして使われる。
  var PM_LEADERS = {
    dpj: "鳩山由紀夫", ldp: "麻生太郎", komei: "太田昭宏", jcp: "志位和夫",
    sdp: "福島瑞穂", your: "渡辺喜美", pnp: "亀井静香", nippon: "田中康夫",
    daichi: "鈴木宗男", hrp: "大川隆法", shoha: "渡辺秀央", ind: "平沼赳夫"
  };
  // 党首が落選等で指名対象（衆院当選議員・参院議員）にいない場合の代替。
  // 公明党代表・太田昭宏は落選し、後任代表の山口那津男（参院議員）が
  // 史実の首班指名でも公明党票を受けた。シミュレーションで太田昭宏が
  // 当選した場合は党首デフォルト（太田昭宏）が使われる。
  var PM_LEADER_FALLBACKS = { komei: "山口那津男" };
  function electedMembers(result) {
    // [{name, house, partyName, caucus, constituency, group, wins, age,
    //   female, traits, cabinetExperience, candidateId}]
    // 当選回数は2009年当選分を含む
    var list = [], seen = {};
    function add(id, name, party, constituency) {
      if (seen[id]) return;
      seen[id] = true;
      var profile = data.profiles[id];
      list.push({ name: name, house: "衆",
        partyName: groupById[engine.PARTY_TO_GROUP[party] || "shoha"].name,
        caucus: "", constituency: constituency,
        group: engine.PARTY_TO_GROUP[party] || "shoha",
        reading: profile && profile.reading,
        wins: profile && typeof profile.houseWins === "number"
          ? profile.houseWins : null,
        age: profile && typeof profile.age === "number" ? profile.age : null,
        female: profile && typeof profile.female === "boolean"
          ? profile.female : null,
        traits: personTraits(profile, { name: name, candidateId: id }),
        cabinetExperience: cabinetExperienceOf(profile,
          { name: name, candidateId: id }),
        candidateId: id });
    }
    result.districtResults.forEach(function (dr) {
      if (dr.winner) add(dr.winner.id, dr.winner.name, dr.winner.party,
        dr.district.districtName);
    });
    Object.keys(result.prWinners).forEach(function (id) {
      var w = result.prWinners[id];
      add(id, w.entry.name, w.party,
        (data.profiles[id] || {}).districtName || "比例単独");
    });
    return list;
  }
  // 開票後の参院議員プール。衆院へ立候補している参院議員3人
  // （浅尾慶一郎・青木愛・田中康夫。対応表 data.senateHouseCandidates）は
  // 参院側レコードを除き、候補者調整で不出馬に切り替えた人だけ
  // 参院議員として戻す。解散前の内閣編成・議員データでは除かない。
  function activeSenatePool() {
    var excluded = engine.excludedSenateIds(
      data.senateHouseCandidates, state.withdrawn);
    return memberPool.filter(function (m) {
      return m.house === "参" && !excluded[m.senateId];
    });
  }
  // 参院の党派別集計（首班指名の参院票・母数・過半数の基準）。
  // 衆院立候補中の参院議員は除き、不出馬に切り替えれば戻る。
  function senateTally() {
    var tally = {};
    GROUPS.forEach(function (g) { tally[g.id] = 0; });
    var counted = engine.senateTally(data.senateMembers,
      data.senateHouseCandidates, state.withdrawn, MEMBER_PARTY_GROUP);
    Object.keys(counted).forEach(function (gid) { tally[gid] = counted[gid]; });
    return tally;
  }
  // 首班指名の指名対象: 衆院当選議員＋参議院議員（無変更時は480＋238＝
  // 718人。首相は国会議員から指名されるため、参院議員の党首・福島瑞穂
  // なども指名できる。どの政党も全員を指名可能で、決選投票でも同じ
  // プールを使う。衆院へ転じた3人は当選衆院議員としてのみ現れる）。
  function nomineeMembers(result) {
    return electedMembers(result).concat(activeSenatePool());
  }
  function defaultPmVotes(result) {
    var nominees = nomineeMembers(result);
    var votes = {};
    GROUPS.forEach(function (g) {
      var mine = nominees.filter(function (m) { return m.group === g.id; });
      if (!mine.length) return;
      // 連立デフォルトが党首デフォルトに優先する（社民・国民新→鳩山由紀夫）
      var coalitionLeader = (engine.PM_COALITION_DEFAULTS || {})[g.id];
      if (coalitionLeader && nominees.some(function (m) { return m.name === coalitionLeader; })) {
        votes[g.id] = coalitionLeader;
        return;
      }
      var leader = PM_LEADERS[g.id];
      if (leader && mine.some(function (m) { return m.name === leader; })) {
        votes[g.id] = leader;
        return;
      }
      var fallbackLeader = PM_LEADER_FALLBACKS[g.id];
      if (fallbackLeader && mine.some(function (m) { return m.name === fallbackLeader; })) {
        votes[g.id] = fallbackLeader;
        return;
      }
      // 党首・代替とも指名対象にいない場合は、当選回数最多の自党議員
      // （衆院当選議員を優先し、いなければ参院議員から選ぶ）
      var houseMine = mine.filter(function (m) { return m.house === "衆"; });
      var pool = houseMine.length ? houseMine : mine;
      pool.sort(function (a, b) {
        var wa = (data.profiles[a.candidateId] || {}).houseWins || a.wins || 0;
        var wb = (data.profiles[b.candidateId] || {}).houseWins || b.wins || 0;
        return wb - wa;
      });
      votes[g.id] = pool[0].name;
    });
    return votes;
  }

  // 首班指名の得票グラフ: 候補者ごとに、投票政党の色で積み上げた横棒。
  // breakdown は engine.pmElection の breakdown1 / runoffBreakdown。
  function pmGraphHtml(title, breakdown, totalSeats, majority) {
    if (!breakdown) return "";
    var names = Object.keys(breakdown).sort(function (a, b) {
      return breakdown[b].total - breakdown[a].total;
    });
    var html = "<h4>" + esc(title) + "（過半数" + majority + "票）</h4>" +
      '<div class="pm-graph">';
    names.forEach(function (name) {
      var row = breakdown[name];
      html += '<div class="pm-graph-row"><span class="pm-graph-name">' + esc(name) +
        '</span><span class="pm-graph-bar">';
      GROUPS.forEach(function (g) {
        var v = row.byParty[g.id];
        if (!v) return;
        var pct = v / totalSeats * 100;
        html += '<span class="pm-graph-seg" title="' + esc(g.name) + " " + v + '票" ' +
          'style="background:' + g.color + ";color:" + (g.text || "#fff") +
          ";width:" + pct + '%">' + (pct >= 4 ? v : "") + "</span>";
      });
      html += '<span class="pm-majority-line" style="left:' +
        (majority / totalSeats * 100) + '%" title="過半数' + majority + '票"></span>';
      html += '</span><span class="pm-graph-total">' + row.total + "票</span></div>";
    });
    html += "</div>";
    return html;
  }

  // 首班指名の計算コンテキスト。首班指名選挙（上段）と組閣（下段）で
  // 共有し、勝者・勝者を指名した政党が組閣段へ引き継がれる。
  function pmContext() {
    var r = runSimulation();
    var elected = electedMembers(r);
    var nominees = nomineeMembers(r);
    var nomineeNames = {};
    nominees.forEach(function (m) { nomineeNames[m.name] = m; });
    var defaults = defaultPmVotes(r);
    GROUPS.forEach(function (g) {
      // 保存済みの投票先が指名対象（衆院当選議員・参院議員）にいれば保持し、
      // いない場合だけデフォルトへ戻す（参院議員への投票先も保持される）
      if (!state.pmVotes[g.id] || !nomineeNames[state.pmVotes[g.id]]) {
        if (defaults[g.id]) state.pmVotes[g.id] = defaults[g.id];
        else delete state.pmVotes[g.id];
      }
    });
    var houseTally = {}, sTally = senateTally();
    GROUPS.forEach(function (g) { houseTally[g.id] = r.tally[g.id].total; });
    var pm = engine.pmElection(houseTally, sTally, state.pmVotes, state.pmRunoffVotes);
    return { result: r, elected: elected, nominees: nominees,
      houseTally: houseTally, senateTally: sTally, pm: pm };
  }

  function renderPm() {
    var ctx = pmContext();
    var nominees = ctx.nominees;
    var houseTally = ctx.houseTally, sTally = ctx.senateTally, pm = ctx.pm;

    function totalsText(totals) {
      return Object.keys(totals).sort(function (a, b) { return totals[b] - totals[a]; })
        .map(function (n) { return esc(n) + " " + totals[n] + "票"; }).join("／") || "—";
    }
    // 参院の母数・過半数は衆院立候補中の参院議員を除いた実数で決まる
    // （無変更時は238人・過半数120票。不出馬に切り替えれば参院に戻る）
    var senateExcluded = data.senateMembers.length - pm.senate.total;
    var html =
      "<p>政党ごとに衆院当選議員・参議院議員から投票先を選べます。" +
      "過半数は衆" + pm.house.majority + "票・参" + pm.senate.majority +
      "票（参院は定数242・欠員1" +
      (senateExcluded > 0
        ? "、衆院立候補の参院議員" + senateExcluded + "人を除く実数" +
          pm.senate.total + "人"
        : "で実数" + pm.senate.total + "人") +
      "）です。</p>" +
      "<table><tr><th>政党</th><th class='num'>衆議院議席</th><th class='num'>参議院議席</th>" +
      "<th>投票先候補者</th>" +
      (pm.house.decisiveRound === 2 || pm.senate.decisiveRound === 2
        ? "<th>決選投票の投票先（空欄＝第1回と同じ／脱落候補なら棄権）</th>" : "") +
      "</tr>";
    GROUPS.filter(function (g) { return houseTally[g.id] > 0 || sTally[g.id] > 0; })
      .sort(function (a, b) { return houseTally[b.id] - houseTally[a.id]; })
      .forEach(function (g) {
        html += "<tr><td>" + partyTag(g.id) + "</td><td class='num'>" + houseTally[g.id] +
          "</td><td class='num'>" + sTally[g.id] + "</td><td>" +
          (state.pmVotes[g.id] ? "<strong>" + esc(state.pmVotes[g.id]) + "</strong> " : "（未選択） ") +
          '<button data-pick-pm-vote="' + g.id + '">選択</button></td>';
        if (pm.house.decisiveRound === 2 || pm.senate.decisiveRound === 2) {
          html += "<td>" +
            (state.pmRunoffVotes[g.id]
              ? "<strong>" + esc(state.pmRunoffVotes[g.id]) + "</strong> " : "（第1回と同じ） ") +
            '<button data-pick-pm-runoff="' + g.id + '">選択</button></td>';
        }
        html += "</tr>";
      });
    html += "</table>" +
      "<p>衆議院 第1回投票: " + totalsText(pm.house.round1) +
      (pm.house.runoff ? "<br>衆議院 決選投票（" + pm.house.finalists.map(esc).join(" vs ") +
        "）: " + totalsText(pm.house.runoff) : "") +
      "<br>参議院 第1回投票: " + totalsText(pm.senate.round1) +
      (pm.senate.runoff ? "<br>参議院 決選投票（" + pm.senate.finalists.map(esc).join(" vs ") +
        "）: " + totalsText(pm.senate.runoff) : "") +
      "</p><p>首班指名の勝者: <strong>" + esc(pm.winner || "—") + "</strong>" +
      (pm.house.winner !== pm.senate.winner
        ? "（両院で結果が異なるため、憲法の規定により衆議院の議決が優先します）" : "") +
      "<br>勝者を指名した政党（組閣の母体）: " +
      (pm.nominatingParties.length
        ? pm.nominatingParties.map(function (gid) { return partyTag(gid); }).join(" ")
        : "—") + "</p>";
    html += pmGraphHtml("衆議院 第1回投票", pm.house.breakdown1,
        pm.house.total, pm.house.majority) +
      (pm.house.runoffBreakdown
        ? pmGraphHtml("衆議院 決選投票", pm.house.runoffBreakdown,
            pm.house.total, pm.house.majority) : "") +
      pmGraphHtml("参議院 第1回投票", pm.senate.breakdown1,
        pm.senate.total, pm.senate.majority) +
      (pm.senate.runoffBreakdown
        ? pmGraphHtml("参議院 決選投票", pm.senate.runoffBreakdown,
            pm.senate.total, pm.senate.majority) : "") +
      '<p class="meta">棒の色は投票した政党の色、縦線は過半数ラインです。</p>' +
      '<div class="toolbar"><button id="go-formation">組閣へ進む</button></div>';
    var wrap = document.getElementById("pm-vote");
    wrap.innerHTML = html;
    document.getElementById("go-formation").addEventListener("click", function () {
      renderFormationScreen();
      setHash("formation");
      var stage = document.getElementById("pm-stage-formation");
      if (stage && stage.scrollIntoView) stage.scrollIntoView();
    });
    wrap.querySelectorAll("[data-pick-pm-vote]").forEach(function (b) {
      b.addEventListener("click", function () {
        var gid = b.dataset.pickPmVote;
        openPicker({
          title: groupById[gid].name + " の投票先候補者を選択",
          pool: nominees,
          onSelect: function (chosen) {
            if (chosen) state.pmVotes[gid] = chosen.name;
            else delete state.pmVotes[gid];
            renderPmAndFormation(); saveSettings();
          }
        });
      });
    });
    wrap.querySelectorAll("[data-pick-pm-runoff]").forEach(function (b) {
      b.addEventListener("click", function () {
        var gid = b.dataset.pickPmRunoff;
        openPicker({
          title: groupById[gid].name + " の決選投票先を選択",
          pool: nominees,
          onSelect: function (chosen) {
            if (chosen) state.pmRunoffVotes[gid] = chosen.name;
            else delete state.pmRunoffVotes[gid];
            renderPmAndFormation(); saveSettings();
          }
        });
      });
    });

  }

  function renderFormationScreen() {
    var ctx = pmContext();
    renderFormation(ctx.result, ctx.pm, ctx.elected);
  }
  // 首班指名タブの2段（首班指名選挙→組閣）をまとめて描く。
  // 投票先が変わると組閣の母体・制約も変わるため、両段を描き直す。
  function renderPmAndFormation() {
    renderPm();
    renderFormationScreen();
  }

  // 組閣プール: 勝者を指名した政党の当選衆院議員＋参議院議員。
  // 衆院へ立候補している参院議員の参院側レコードは除く（activeSenatePool）
  // ため、転じた3人は当選衆院議員としてのみ現れ、不出馬に切り替えれば
  // 参院議員として戻る。
  // 勝者が参院議員で組閣母体に含まれない場合も首相ポストに置けるよう加える
  function formationPool(pm, elected) {
    var eligible = {};
    pm.nominatingParties.forEach(function (gid) { eligible[gid] = true; });
    var pool = [];
    elected.forEach(function (m) {
      if (eligible[m.group]) pool.push(m);
    });
    activeSenatePool().forEach(function (m) {
      if (eligible[m.group]) pool.push(m);
    });
    if (pm.winner && !pool.some(function (m) { return m.name === pm.winner; })) {
      var winnerEntry = elected.concat(activeSenatePool()).filter(function (m) {
        return m.name === pm.winner;
      })[0];
      if (winnerEntry) pool.push(winnerEntry);
    }
    return pool;
  }

  function renderFormation(result, pm, elected) {
    var pool = formationPool(pm, elected);
    var poolMap = peopleByKey(pool);

    if (!state.formationCabinet) {
      // 初回表示時のみ自動提案を適用する（案B: 首相は勝者、解散前内閣の
      // 当選・母体内閣僚は同じポストへ再任、空きは専門タグで提案）。
      // 初期ポストは基本14ポストのみで、追加ポストには提案しない。
      // 一度配置が決まった後は、手動変更を勝手に上書きしない。
      state.formationCabinet = engine.proposeFormationCabinet({
        winner: pm.winner, preCabinet: state.cabinetLineup, pool: pool,
        senateHouseCandidates: data.senateHouseCandidates
      });
    }
    state.formationCabinet = engine.sortCabinetPosts(state.formationCabinet);
    // 制約外の選択は外す（従来仕様）。首相ポストは勝者にする。
    // それ以外の行は、投票先変更などで再提案せず現在の配置を保つ。
    // 照合は候補者ID・参院ID優先で、IDのない行（旧設定の氏名保存分）は
    // 氏名でプールの人物へ結び直してIDを補う。
    state.formationCabinet.forEach(function (row) {
      if (row.member) {
        var person = findPersonByRow(poolMap, row);
        // IDのある行は、そのIDの人物がプールにいる場合だけ残す
        // （同名の別人がプールにいても残さない）
        var inPool = person && (!(row.candidateId || row.senateId) ||
          engine.personKey(person) === engine.personKey(row) ||
          poolMap[engine.personKey(row)] === person);
        if (!inPool) {
          row.member = ""; row.source = ""; row.reason = "";
          delete row.candidateId; delete row.senateId;
        } else {
          if (person.candidateId) row.candidateId = person.candidateId;
          else delete row.candidateId;
          if (person.senateId) row.senateId = person.senateId;
          else delete row.senateId;
        }
      }
      if (row.post === "内閣総理大臣" && pm.winner && poolMap[pm.winner]) {
        var winnerPerson = poolMap[pm.winner];
        row.member = pm.winner;
        if (winnerPerson.candidateId) row.candidateId = winnerPerson.candidateId;
        else delete row.candidateId;
        if (winnerPerson.senateId) row.senateId = winnerPerson.senateId;
        else delete row.senateId;
        row.source = "winner"; row.reason = "首班指名の勝者";
      }
    });

    var html = "<p>勝者「" + esc(pm.winner || "—") + "」を指名した政党（" +
      (pm.nominatingParties.map(function (gid) { return groupById[gid].name; }).join("・") || "—") +
      "）の当選衆議院議員と参議院議員" + pool.length + "人から閣僚を選べます。" +
      "初期配置は自動提案です（再任・専門タグ一致の根拠を各行に表示）。" +
      "基本14ポストのみで、特命担当大臣などは下で追加できます。兼任も可能です。</p>" +
      '<div class="toolbar">' +
      '<button id="formation-repropose">自動提案を再適用</button>' +
      '<button id="formation-clear">空欄に戻す（首相以外）</button>' +
      '<span class="meta">再適用は基本ポストのみ（追加ポストは保持）</span></div>' +
      cabinetSummaryHtml(state.formationCabinet, pool) +
      "<table><tr><th>ポスト</th><th>大臣</th><th>政党</th><th></th></tr>";
    state.formationCabinet.forEach(function (row, i) {
      var person = row.member ? findPersonByRow(poolMap, row) : null;
      html += "<tr><td>" + esc(row.post) + "</td><td>" +
        (row.member ? "<strong>" + esc(row.member) + "</strong> " : "（空席） ") +
        '<button data-pick-formation="' + i + '">選択</button>' +
        (row.member && row.reason
          ? '<span class="formation-reason">' + esc(row.reason) + "</span>" : "") +
        (person ? traitTagsHtml(person.traits) : "") +
        "</td><td>" + (person ? partyTag(person.group) : "—") + "</td>" +
        '<td><button data-remove-formation-post="' + i + '">ポスト削除</button></td></tr>';
    });
    html += "</table>" +
      '<div class="toolbar"><input type="text" id="new-formation-post" ' +
      'placeholder="国家公安委員会委員長／内閣府特命担当大臣（○○担当）など">' +
      '<button id="add-formation-post">ポストを追加</button></div>';
    var wrap = document.getElementById("cabinet-posts");
    wrap.innerHTML = html;
    wrap.querySelectorAll("[data-pick-formation]").forEach(function (b) {
      b.addEventListener("click", function () {
        var i = parseInt(b.dataset.pickFormation, 10);
        openPicker({
          title: state.formationCabinet[i].post + " を選択",
          pool: pool,
          assignments: otherPostsByPerson(state.formationCabinet, "member", i),
          onSelect: function (chosen) {
            // 手動変更として記録し、以後は自動提案で上書きしない。
            // 候補者ID・参院IDも保持して同名の別人と区別する
            // （設定保存時は氏名のみに戻る）
            var row = state.formationCabinet[i];
            row.member = chosen ? chosen.name : "";
            if (chosen && chosen.candidateId) row.candidateId = chosen.candidateId;
            else delete row.candidateId;
            if (chosen && chosen.senateId) row.senateId = chosen.senateId;
            else delete row.senateId;
            row.source = chosen ? "manual" : "";
            row.reason = "";
            renderFormationScreen(); saveSettings();
          }
        });
      });
    });
    wrap.querySelectorAll("[data-remove-formation-post]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.formationCabinet.splice(parseInt(b.dataset.removeFormationPost, 10), 1);
        renderFormationScreen(); saveSettings();
      });
    });
    document.getElementById("add-formation-post").addEventListener("click", function () {
      var input = document.getElementById("new-formation-post");
      var name = input.value.trim() || "内閣府特命担当大臣";
      if (name.indexOf("大臣") < 0 && name.indexOf("委員長") < 0) {
        name = "内閣府特命担当大臣（" + name + "）";
      }
      // 追加ポストには自動提案を適用しない（空欄から手動で選ぶ）
      state.formationCabinet.push({ post: name, member: "", source: "", reason: "" });
      state.formationCabinet = engine.sortCabinetPosts(state.formationCabinet);
      renderFormationScreen(); saveSettings();
    });
    document.getElementById("formation-clear").addEventListener("click", function () {
      state.formationCabinet = engine.clearFormationCabinet(state.formationCabinet);
      renderFormationScreen(); saveSettings();
    });
    document.getElementById("formation-repropose").addEventListener("click", function () {
      // 明示操作のときだけ再提案する。基本ポストは提案し直し（削除分は復活）、
      // 追加ポストの配置は保持する。
      state.formationCabinet = engine.proposeFormationCabinet({
        winner: pm.winner, preCabinet: state.cabinetLineup, pool: pool,
        senateHouseCandidates: data.senateHouseCandidates,
        existing: state.formationCabinet
      });
      renderFormationScreen(); saveSettings();
    });
  }

  renderPreCabinet();
  bindSettings();
  applyHash();
})();
