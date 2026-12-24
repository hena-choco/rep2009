/* 2009衆議院議員選挙シミュレーター - 開票エンジン (v1)
 * ブラウザ (window.SimEngine) と Node (module.exports) の両方で使える。
 *
 * 得票モデル（史実校正済み）:
 *   候補者の予測得票率 = 選挙区の政党基礎票 × 候補者補正
 *     ×（固定票割合 + 浮動票割合 × 支持率変化率）
 *   政党基礎票 = その選挙区の当該政党の史実候補の baseSupport ÷ その候補の補正係数
 *   → 史実どおりの配置・支持率無変更（変化率1.0）では固定票割合によらず
 *     予測 = 史実得票率となり、結果が完全再現される。比例も同じ式を使う。
 *   政党がその選挙区に候補を立てていなかった場合は、比例ブロックの政党得票率
 *   (blocks2009.baseShares) を政党基礎票の推計値とする。
 *   固定票割合の初期値は仮定であり、政党ごとに利用者が変更できる。
 *   ここでいう固定票は「絶対に動かない票」ではなく、「一般的な支持率変動に
 *   対して動きにくい票（組織動員・支持習慣・地域/候補者関係・強い帰属意識）」
 *   を指す。無所属は小選挙区候補者ごとに、諸派は党派（政党コード）ごとに
 *   固定票割合を設定できる（比例の無所属は従来のグループ値を使う）。
 *
 * 票の配分（候補者調整で不出馬にした候補者から同じ選挙区の残りの候補者へ）:
 *   撤退候補の予測得票は、同じ選挙区の残りの候補者全員へ思想座標の近さに
 *   応じて自動配分される。各残存候補への従来の移転率（思想座標4軸・
 *   各-5〜+5の距離から計算）を重みとし、自動配分は合計80%を上限とする
 *   （最低20%は棄権・白票）。重み合計が80%を超える場合は配分比率を
 *   保ったまま比例縮小して合計80%にし、80%以下の場合は重みどおり
 *   配分して残りを棄権・白票扱いで消える。座標は公約に基づく
 *   暫定評価であり、政党ごとに利用者が変更できる。配分先ごとの割合は
 *   スライダーで手動調整でき（自動配分の上限は適用されず合計100%まで）、
 *   手動調整した配分は
 *   座標を変更しても上書きされない。「自動配分に戻す」で初期配分に戻る。
 *   複数候補が撤退した場合はそれぞれ独立に配分して合算する。配分先候補が
 *   後から不出馬になった場合、自動配分は残りの候補者で再計算し
 *   （上限80%適用）、手動配分は再正規化せず、その分を棄権扱いとする。
 *
 * 候補者補正係数 correction(candidate, profile):
 *   1.00 を基準に、現職(前)+0.08 / 元職(元)+0.04、当選回数×0.01 (上限10回)、
 *   地方経験タグ数×0.02 (上限3)、推薦支持あり+0.05、
 *   略歴に「大臣」「首相」を含む場合+0.06。
 *   これは候補者本人の選挙区得票に対する補正で、史実再現の校正の一部として残す。
 *
 * 内閣布陣と選挙結果:
 *   解散前の内閣布陣は選挙結果に影響しない。閣僚の顔ぶれへの評価は、
 *   利用者が支持率スライダーで表現する。単一の数値で議員を順位付けする
 *   能力値は廃止し、代わりに略歴から抽出した特性タグ（閣僚経験・党役員経験・
 *   地方首長経験・官僚出身・民間出身・専門分野など）を表示する。
 *   布陣の構成サマリー（平均年齢・初入閣人数・閣僚経験者人数・参院議員人数・
 *   女性人数など）は事実の集計のみで、点数化はしない。
 */
(function (global) {
  "use strict";

  // 政党カラーは指定色に統一（背景が政党カラーの要素の文字色は全政党 #fff）
  var DISPLAY_GROUPS = [
    { id: "dpj", name: "民主党", color: "#BC3533", text: "#fff" },
    { id: "ldp", name: "自民党", color: "#357945", text: "#fff" },
    { id: "komei", name: "公明党", color: "#F06292", text: "#fff" },
    { id: "jcp", name: "共産党", color: "#7957DA", text: "#fff" },
    { id: "sdp", name: "社民党", color: "#4FC3F7", text: "#fff" },
    { id: "your", name: "みんなの党", color: "#4598DA", text: "#fff" },
    { id: "pnp", name: "国民新党", color: "#FFA500", text: "#fff" },
    { id: "nippon", name: "新党日本", color: "#EA392D", text: "#fff" },
    { id: "daichi", name: "新党大地", color: "#2E7D32", text: "#fff" },
    { id: "hrp", name: "幸福実現党", color: "#479CD6", text: "#fff" },
    { id: "shoha", name: "諸派", color: "#757575", text: "#fff" },
    { id: "ind", name: "無所属", color: "#BDBDBD", text: "#fff" }
  ];
  // 政党コード -> 表示区分
  var PARTY_TO_GROUP = {
    dpj: "dpj", ldp: "ldp", komei: "komei", jcp: "jcp", sdp: "sdp",
    your: "your", pnp: "pnp", nippon: "nippon", daichi: "daichi",
    hrp: "hrp", kaikakuClub: "shoha", honshitsu: "shoha", other: "shoha", ind: "ind"
  };

  // 首班指名の連立デフォルト（連立相手は連立の首相候補を指名する）。
  // 2009年は民主党・社民党・国民新党の連立で、社民・国民新とも鳩山由紀夫を指名した。
  // 党首デフォルト（社民＝福島瑞穂、国民新＝亀井静香など）は app.js の
  // PM_LEADERS にあり、連立デフォルトがそれに優先する。指名対象は
  // 衆院当選議員480人＋参議院議員で、参院議員の党首も指名できる。
  // 衆院へ立候補した参院議員3人（浅尾慶一郎・青木愛・田中康夫）は参院側の
  // レコードを除くため、無変更時の指名対象は480＋238＝718人になる
  // （候補者調整で不出馬にすると参院議員として戻る）。
  var PM_COALITION_DEFAULTS = { sdp: "鳩山由紀夫", pnp: "鳩山由紀夫" };

  // ---- 固定票・浮動票 ----
  // 得票 = 基礎票 ×（固定票割合 + 浮動票割合 × 支持率変化率）。
  // 変化率1.0では固定票割合によらず基礎票どおりになり、史実再現を維持する。
  // 固定票は「絶対に動かない票」ではなく、「一般的な支持率変動に対して
  // 動きにくい票（組織動員・支持習慣・地域/候補者関係・強い帰属意識）」を指す。
  // 初期値は仮定であり、支持率・政策画面で政党ごとに変更できる。
  // shoha（諸派全体）50・ind（無所属グループ）70は、党派別・候補者別の値が
  // ない場合のフォールバックであり、比例の無所属には従来どおり ind の
  // グループ値を使う。小選挙区の無所属は候補者別（下記）、諸派は党派別
  // （政党コード別、下記）の値が優先される。
  var FIXED_VOTE_DEFAULTS = {
    dpj: 35, ldp: 50, komei: 75, jcp: 70, sdp: 60, your: 25,
    pnp: 55, nippon: 35, daichi: 65, hrp: 60, shoha: 50, ind: 70
  };
  // 無所属・小選挙区候補者の固定票割合初期値（%）。候補者の新前元で分ける
  // 仮定であり、候補者調整画面で候補者ごとに変更できる。
  // 現職70・前職60・元職55・新人40（データ上の「前」は前職、「現」と
  // 記録された候補者は現職として扱う）。
  var IND_FIXED_VOTE_DEFAULTS_BY_STATUS = {
    "現": 70, "前": 60, "元": 55, "新": 40
  };
  // 諸派に集約される党派（政党コード）ごとの固定票割合初期値（%）。
  // 組織基盤のある党派は高めに置く仮定であり、支持率・政策画面で党派ごとに
  // 変更できる。ここにない政党コードは諸派グループ値（初期50%）を使う。
  var SHOHA_PARTIES = [
    { id: "kaikakuClub", name: "改革クラブ" },
    { id: "honshitsu", name: "新党本質" },
    { id: "other", name: "諸派その他" }
  ];
  var SHOHA_FIXED_VOTE_DEFAULTS = {
    kaikakuClub: 60, honshitsu: 50, other: 50
  };

  function groupOf(party) {
    return PARTY_TO_GROUP[party] || "shoha";
  }
  function clampNumber(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }
  function validFixedVote(v) {
    return typeof v === "number" && isFinite(v) ? clampNumber(v, 0, 100) : null;
  }
  // 固定票割合（%）。overrides は表示区分ID -> % で、範囲外は丸める。
  function fixedVoteShare(groupId, overrides) {
    var v = overrides ? validFixedVote(overrides[groupId]) : null;
    if (v === null) v = validFixedVote(FIXED_VOTE_DEFAULTS[groupId]);
    return v === null ? 50 : v;
  }
  // 無所属候補者の新前元による固定票割合初期値（%）。不明な場合は null。
  function independentFixedVoteDefault(status) {
    var v = IND_FIXED_VOTE_DEFAULTS_BY_STATUS[status];
    return typeof v === "number" ? v : null;
  }
  // 諸派党派（政党コード）の固定票割合初期値（%）。対象外は null。
  function shohaFixedVoteDefault(party) {
    var v = SHOHA_FIXED_VOTE_DEFAULTS[party];
    return typeof v === "number" ? v : null;
  }
  /**
   * 実際に適用される固定票割合（%）。
   * options: {
   *   fixedVoteShares: {groupId: %}        // 表示区分（グループ）別の値
   *   shohaFixedVoteShares: {partyCode: %} // 諸派の党派別の値
   *   indFixedVoteShares: {candidateId: %} // 無所属候補者別の値
   *   candidateId, status                  // 小選挙区候補者（無所属用）
   *   scope: "smd" | "pr"                  // 省略時は "smd"
   * }
   * 優先順位: 無所属候補者別 > 無所属の新前元初期値（小選挙区のみ）、
   * 諸派党派別 > 諸派党派初期値、それ以外はグループ値。
   * 比例の無所属は候補者別・新前元初期値を使わず従来のグループ値を使う。
   */
  function fixedVoteShareFor(party, options) {
    options = options || {};
    var groupId = groupOf(party);
    if (party === "ind" && options.scope !== "pr") {
      var byCandidate = options.indFixedVoteShares && options.candidateId
        ? validFixedVote(options.indFixedVoteShares[options.candidateId]) : null;
      if (byCandidate !== null) return byCandidate;
      var byStatus = independentFixedVoteDefault(options.status);
      if (byStatus !== null) return byStatus;
    }
    if (groupId === "shoha") {
      var byParty = options.shohaFixedVoteShares
        ? validFixedVote(options.shohaFixedVoteShares[party]) : null;
      if (byParty !== null) return byParty;
      var partyDefault = shohaFixedVoteDefault(party);
      if (partyDefault !== null) return partyDefault;
    }
    return fixedVoteShare(groupId, options.fixedVoteShares);
  }
  // 支持率変化率に固定票・浮動票分離を適用した実効変化率。
  // 第3引数は従来どおり表示区分別の上書き、第4引数は fixedVoteShareFor の
  // options（党派別・候補者別など。fixedVoteShares は第3引数が優先）。
  function effectiveSupportFactor(party, supportFactor, fixedOverrides, options) {
    var raw = typeof supportFactor === "number" && isFinite(supportFactor)
      ? Math.max(0, supportFactor) : 1.0;
    var opts = {};
    if (options) Object.keys(options).forEach(function (k) { opts[k] = options[k]; });
    if (fixedOverrides) opts.fixedVoteShares = fixedOverrides;
    var fixed = fixedVoteShareFor(party, opts) / 100;
    return fixed + (1 - fixed) * raw;
  }

  // ---- 思想座標と票の移転率 ----
  // 4軸（各-5〜+5）。座標は公約に基づく暫定評価であり、支持率・政策画面で
  // 政党ごとに変更できる。無所属・諸派には座標を置かない。
  var COORDINATE_AXES = [
    { id: "economy", label: "経済", name: "経済", negative: "市場重視", positive: "再分配" },
    { id: "constitution", label: "安全保障", name: "安全保障", negative: "護憲", positive: "改憲" },
    { id: "society", label: "価値観", name: "価値観", negative: "保守", positive: "リベラル" },
    { id: "energy", label: "エネルギー", name: "エネルギー", negative: "原発推進", positive: "脱原発" }
  ];
  // 表示区分ID -> [経済, 安全保障, 価値観, エネルギー]
  // エネルギー軸（-5原発推進／+5脱原発）の初期値は暫定評価で、2009年は
  // 自民-4・民主-3・公明-2・共産+3・社民+5・みんな-2・国民新-3・
  // 新党日本+2・新党大地-2・幸福実現-5。
  var PARTY_COORDINATES = {
    ldp: [-1, 4, -3, -4],
    dpj: [3, -1, 2, -3],
    komei: [2, -1, 1, -2],
    jcp: [5, -5, 4, 3],
    sdp: [4, -5, 5, 5],
    your: [-4, 2, 0, -2],
    pnp: [2, 2, -3, -3],
    nippon: [3, -1, 2, 2],
    daichi: [2, -1, 0, -2],
    hrp: [-4, 5, -5, -5]
    // shoha（諸派）・ind（無所属）は座標なし（移転率は一律30%）
  };
  // 連立関係（解散前の自民＋公明、選挙後の民主＋社民＋国民新）。
  // 移転率の自動計算で +15 のボーナス対象になる。
  var COALITION_PAIRS = [
    ["ldp", "komei"], ["dpj", "sdp"], ["dpj", "pnp"], ["sdp", "pnp"]
  ];
  function isCoalitionPair(groupA, groupB) {
    return COALITION_PAIRS.some(function (pair) {
      return (pair[0] === groupA && pair[1] === groupB) ||
        (pair[0] === groupB && pair[1] === groupA);
    });
  }
  // 旧設定の座標配列を現行の4軸 [経済, 安全保障, 価値観, エネルギー] へ
  // 変換する。version 8〜10 の5要素配列は2番目の要素を除き、version 7以前の
  // 4要素配列（エネルギー軸なし）は2番目の要素を除いてエネルギーに初期値
  // （base の4番目）を補う。version 省略時は要素数で判定し、4要素は現行形式
  // として扱う。変換できない場合は null。
  function normalizeCoordinateOverride(over, base, version) {
    if (!Array.isArray(over)) return null;
    if (over.length >= 5) return [over[0], over[2], over[3], over[4]];
    if (over.length === 4 && typeof version === "number" && version <= 7) {
      return [over[0], over[2], over[3], base ? base[3] : undefined];
    }
    return over.slice();
  }
  // 初期座標に利用者の上書き（表示区分ID -> [4軸]）を重ねる。
  // 旧設定の上書きは normalizeCoordinateOverride で現行形式へ変換する
  // （version は設定バージョン。省略時は要素数で判定する）。
  // 座標のない諸派・無所属への上書きは受け付けない（一律30%の扱いを保つ）。
  function mergedCoordinates(overrides, version) {
    var out = {};
    Object.keys(PARTY_COORDINATES).forEach(function (g) {
      var base = PARTY_COORDINATES[g];
      var over = overrides
        ? normalizeCoordinateOverride(overrides[g], base, version) : null;
      out[g] = base.map(function (v, i) {
        var o = over && typeof over[i] === "number" && isFinite(over[i])
          ? over[i] : v;
        return clampNumber(o, -5, 5);
      });
    });
    return out;
  }
  // 4軸差のRMS（二乗平均平方根）。座標がなければ null。
  function coordinateDistance(coordsA, coordsB) {
    if (!coordsA || !coordsB) return null;
    var sum = 0;
    for (var i = 0; i < COORDINATE_AXES.length; i++) {
      var d = (coordsA[i] || 0) - (coordsB[i] || 0);
      sum += d * d;
    }
    return Math.sqrt(sum / COORDINATE_AXES.length);
  }
  // プロフィールの推薦・支持欄（例: "公明"、"社民 / 国民"）を
  // 推薦元の表示区分ID配列へ変換する。
  var RECOMMENDATION_TOKENS = {
    "民主": "dpj", "自民": "ldp", "公明": "komei", "共産": "jcp",
    "社民": "sdp", "みんな": "your", "国民": "pnp", "日本": "nippon",
    "大地": "daichi", "幸福": "hrp", "改革": "shoha", "本質": "shoha"
  };
  function recommendationGroups(profile) {
    if (!profile || !profile.recommendation) return [];
    return String(profile.recommendation).split(/[/・\s]+/)
      .map(function (t) { return RECOMMENDATION_TOKENS[t.trim()]; })
      .filter(function (g) { return !!g; });
  }
  /**
   * 票の移転率（%）の自動計算。
   *   移転率 = 5 + 70 × exp(-(距離÷5)²)   距離は思想座標4軸差のRMS
   *   連立相手・推薦関係なら +15（上限85）。同政党内は90。
   *   無所属・諸派が関わる場合は一律30。
   * options: {coordinates: 座標の上書き, coordinatesVersion: 旧設定の
   *           設定バージョン（旧形式の座標配列の変換用）,
   *           recommended: 推薦関係を明示する場合 true,
   *           fromProfile / toProfile: 推薦欄から推薦関係を判定する場合のプロフィール}
   * 戻り値: {rate, baseRate, bonus, distance, reason}
   *   reason: "sameParty" | "independent" | "distance" | "coalitionOrRecommendation"
   */
  function transferRateDetail(fromParty, toParty, options) {
    options = options || {};
    var gFrom = groupOf(fromParty), gTo = groupOf(toParty);
    if (gFrom === "ind" || gFrom === "shoha" || gTo === "ind" || gTo === "shoha") {
      return { rate: 30, baseRate: 30, bonus: 0, distance: null, reason: "independent" };
    }
    if (gFrom === gTo) {
      return { rate: 90, baseRate: 90, bonus: 0, distance: 0, reason: "sameParty" };
    }
    var coords = mergedCoordinates(options.coordinates, options.coordinatesVersion);
    var distance = coordinateDistance(coords[gFrom], coords[gTo]);
    if (distance === null) {
      return { rate: 30, baseRate: 30, bonus: 0, distance: null, reason: "independent" };
    }
    var baseRate = 5 + 70 * Math.exp(-Math.pow(distance / 5, 2));
    var recommended = options.recommended === true ||
      recommendationGroups(options.fromProfile).indexOf(gTo) >= 0 ||
      recommendationGroups(options.toProfile).indexOf(gFrom) >= 0;
    var bonus = isCoalitionPair(gFrom, gTo) || recommended ? 15 : 0;
    return {
      rate: Math.min(85, baseRate + bonus),
      baseRate: baseRate,
      bonus: bonus,
      distance: distance,
      reason: bonus ? "coalitionOrRecommendation" : "distance"
    };
  }
  function transferRate(fromParty, toParty, options) {
    return transferRateDetail(fromParty, toParty, options).rate;
  }

  // 自動配分の上限（%）。最低20%は棄権・白票になる。手動配分には
  // 適用されず、合計100%まで配分できる（一本化も可能）。
  var AUTO_ALLOCATION_CAP = 80;

  /**
   * 不出馬候補の票の配分（%）。
   * recipients: 同じ選挙区の残りの候補者 [{id, party, profile}]。
   * options: {coordinates: 座標の上書き, coordinatesVersion: 旧設定の
   *           設定バージョン, fromProfile,
   *           manualShares: {候補者ID: %} | null}
   *
   * 自動配分（manualShares なし）:
   *   各残存候補への移転率（transferRateDetail）を重みとし、合計80%
   *   （AUTO_ALLOCATION_CAP）を上限とする。重み合計が80%を超える場合は
   *   配分比率（配分先同士の割合）を保ったまま比例縮小して合計80%にし
   *   （棄権20%）、重み合計が80%以下の場合は重みどおり配分して残り
   *   （100%−合計、20%以上）を棄権・白票扱いで消す。
   *   配分先が後から不出馬になれば recipients から外れるため、
   *   残りの候補者で自動的に再計算される（上限80%適用）。座標変更にも追従する。
   *
   * 手動配分（manualShares あり）:
   *   指定された割合をそのまま使う（座標変更では上書きされない）。
   *   recipients にいない候補者（後から不出馬・移動等）への分は
   *   再正規化せず棄権扱いとし、他の配分先の割合も変えない。
   *   recipients にいて指定のない候補者は0%。手動配分に自動配分の
   *   上限80%は適用されず、合計100%まで配分できる。合計が100%を超える
   *   設定は画面側で制限するが、ここでも比例縮小して100%に収める。
   *
   * 戻り値: {manual, normalized, totalRate, abstainRate,
   *          unappliedManualRate,
   *          allocations: [{toId, toParty, weight, rate,
   *                         distance, bonus, reason}]}
   *   weight は自動配分の重み（移転率）、rate は実際に配分される割合。
   *   totalRate は rate の合計（自動配分は80%以下、手動配分は100%以下）、
   *   abstainRate は棄権・白票分（自動配分では20%以上）。
   */
  function voteAllocation(fromParty, recipients, options) {
    options = options || {};
    var manualShares = options.manualShares &&
      typeof options.manualShares === "object" ? options.manualShares : null;
    var allocations = (recipients || []).map(function (r) {
      var detail = transferRateDetail(fromParty, r.party, {
        coordinates: options.coordinates,
        coordinatesVersion: options.coordinatesVersion,
        fromProfile: options.fromProfile,
        toProfile: r.profile
      });
      var rate;
      if (manualShares) {
        var v = manualShares[r.id];
        rate = typeof v === "number" && isFinite(v) ? clampNumber(v, 0, 100) : 0;
      } else {
        rate = detail.rate;
      }
      return {
        toId: r.id, toParty: r.party, weight: detail.rate, rate: rate,
        distance: detail.distance, bonus: detail.bonus, reason: detail.reason
      };
    });
    var total = allocations.reduce(function (a, x) { return a + x.rate; }, 0);
    var normalized = false;
    // 自動配分は合計80%が上限（最低20%は棄権・白票）。重み合計が上限を
    // 超えた場合のみ、配分比率を保ったまま比例縮小する。
    // 手動配分は上限80%の対象外で、合計100%を超えた場合のみ比例縮小する。
    var cap = manualShares ? 100 : AUTO_ALLOCATION_CAP;
    if (total > cap) {
      var scale = cap / total;
      allocations.forEach(function (x) { x.rate *= scale; });
      total = cap;
      normalized = true;
    }
    // 手動配分で recipients にいない候補者への分（棄権扱いになる分）。
    var unappliedManualRate = 0;
    if (manualShares) {
      var recipientIds = {};
      allocations.forEach(function (x) { recipientIds[x.toId] = true; });
      Object.keys(manualShares).forEach(function (id) {
        if (recipientIds[id]) return;
        var v = manualShares[id];
        if (typeof v === "number" && isFinite(v)) {
          unappliedManualRate += clampNumber(v, 0, 100);
        }
      });
    }
    return {
      manual: !!manualShares,
      normalized: normalized,
      totalRate: total,
      abstainRate: Math.max(0, 100 - total),
      unappliedManualRate: unappliedManualRate,
      allocations: allocations
    };
  }

  // 旧方式（「票を譲る相手を1人選ぶ」）の設定 {to, rate} を、
  // その相手への一本化配分（手動配分）へ移行する。rate が手動値なら
  // その割合、自動計算（null/省略）なら移行時点の自動移転率 autoRate を
  // そのまま割合として保持し、移行前後で配分される票が変わらないように
  // する（他の候補者への配分は0%、残りは棄権）。移行後は手動配分として
  // 扱われるため、座標を変更しても上書きされない。
  function migrateLegacyVoteTransfer(transfer, autoRate) {
    if (!transfer || typeof transfer.to !== "string" || !transfer.to) return null;
    var rate = typeof transfer.rate === "number" && isFinite(transfer.rate)
      ? clampNumber(transfer.rate, 0, 100)
      : (typeof autoRate === "number" && isFinite(autoRate)
        ? clampNumber(autoRate, 0, 100) : 0);
    var shares = {};
    shares[transfer.to] = rate;
    return { manual: true, shares: shares };
  }

  function correction(candidate, profile) {
    var c = 1.0;
    var status = (profile && profile.status) || candidate.status;
    if (status === "前") c += 0.08;
    else if (status === "元") c += 0.04;
    var wins = profile && typeof profile.houseWins === "number" ? profile.houseWins : 0;
    c += Math.min(wins, 10) * 0.01;
    var local = profile && profile.localExperience ? profile.localExperience.length : 0;
    c += Math.min(local, 3) * 0.02;
    if (profile && profile.recommendation) c += 0.05;
    if (profile && profile.career && /(大臣|首相)/.test(profile.career)) c += 0.06;
    return c;
  }

  // 麻生内閣（2008年9月24日発足）の解散時点（2009年7月21日）の布陣。
  // 首相官邸「第92代 麻生 太郎」ページで確認。連立は自民＋公明（公明からの
  // 入閣は斉藤鉄夫のみ）。参議院議員の閣僚は中曽根弘文・舛添要一・林芳正の3人で
  // senateId で参院プロフィール（data/senateProfiles2009.json）を参照する。
  // 兼務ポストは1ポスト1行に分割。全29ポスト・18人。
  var HISTORICAL_CABINET = [
    { post: "内閣総理大臣", name: "麻生太郎", group: "ldp", candidateId: "fukuoka-8-2" },
    { post: "総務大臣", name: "佐藤勉", group: "ldp", candidateId: "tochigi-4-1" },
    { post: "内閣府特命担当大臣（地方分権改革）", name: "佐藤勉", group: "ldp", candidateId: "tochigi-4-1" },
    { post: "法務大臣", name: "森英介", group: "ldp", candidateId: "chiba-11-1" },
    { post: "外務大臣", name: "中曽根弘文", group: "ldp", house: "senate", senateId: "senate-014" },
    { post: "財務大臣", name: "与謝野馨", group: "ldp", candidateId: "tokyo-1-2" },
    { post: "内閣府特命担当大臣（金融）", name: "与謝野馨", group: "ldp", candidateId: "tokyo-1-2" },
    { post: "文部科学大臣", name: "塩谷立", group: "ldp", candidateId: "shizuoka-8-1" },
    { post: "厚生労働大臣", name: "舛添要一", group: "ldp", house: "senate", senateId: "senate-234" },
    { post: "農林水産大臣", name: "石破茂", group: "ldp", candidateId: "tottori-1-2" },
    { post: "経済産業大臣", name: "二階俊博", group: "ldp", candidateId: "wakayama-3-3" },
    { post: "国土交通大臣", name: "金子一義", group: "ldp", candidateId: "gifu-4-2" },
    { post: "環境大臣", name: "斉藤鉄夫", group: "komei", candidateId: "pr-chugoku-komei-1" },
    { post: "防衛大臣", name: "浜田靖一", group: "ldp", candidateId: "chiba-12-1" },
    { post: "内閣官房長官", name: "河村建夫", group: "ldp", candidateId: "yamaguchi-3-1" },
    { post: "拉致問題担当大臣", name: "河村建夫", group: "ldp", candidateId: "yamaguchi-3-1" },
    { post: "国家公安委員会委員長", name: "林幹雄", group: "ldp", candidateId: "chiba-10-3" },
    { post: "内閣府特命担当大臣（沖縄及び北方対策）", name: "林幹雄", group: "ldp", candidateId: "chiba-10-3" },
    { post: "内閣府特命担当大臣（防災）", name: "林幹雄", group: "ldp", candidateId: "chiba-10-3" },
    { post: "内閣府特命担当大臣（経済財政政策）", name: "林芳正", group: "ldp", house: "senate", senateId: "senate-179" },
    { post: "内閣府特命担当大臣（規制改革）", name: "甘利明", group: "ldp", candidateId: "kanagawa-13-3" },
    { post: "行政改革担当大臣", name: "甘利明", group: "ldp", candidateId: "kanagawa-13-3" },
    { post: "公務員制度改革担当大臣", name: "甘利明", group: "ldp", candidateId: "kanagawa-13-3" },
    { post: "内閣府特命担当大臣（科学技術政策）", name: "野田聖子", group: "ldp", candidateId: "gifu-1-2" },
    { post: "内閣府特命担当大臣（食品安全）", name: "野田聖子", group: "ldp", candidateId: "gifu-1-2" },
    { post: "消費者行政推進担当大臣", name: "野田聖子", group: "ldp", candidateId: "gifu-1-2" },
    { post: "宇宙開発担当大臣", name: "野田聖子", group: "ldp", candidateId: "gifu-1-2" },
    { post: "内閣府特命担当大臣（少子化対策）", name: "小渕優子", group: "ldp", candidateId: "gunma-5-3" },
    { post: "内閣府特命担当大臣（男女共同参画）", name: "小渕優子", group: "ldp", candidateId: "gunma-5-3" }
  ];

  // 人物キー。候補者ID・参院IDを優先し、IDがない場合（旧設定の氏名保存分
  // など）だけ氏名で識別する。同名の別人や、解散前衆院と候補者で氏名の
  // 表記が違う同一人物を、氏名キーで取り違えないための基準。空席は null。
  function personKey(entry) {
    if (!entry) return null;
    if (entry.candidateId) return "candidate:" + entry.candidateId;
    if (entry.senateId) return "senate:" + entry.senateId;
    var name = entry.name || entry.member;
    if (name) return "name:" + name;
    return null;
  }
  // 閣僚エントリの人物キー（personKey と同じ基準）。
  function ministerKey(entry) {
    return personKey(entry);
  }

  // 参院から衆院へ転じた議員の対応表（data.senateHouseCandidates:
  // [{senateId, candidateId, name}]）から、参院側レコードを除くべき
  // 参院IDの集合を返す。衆院に立候補している間は参院議員ではないため
  // 首班指名・組閣のプールと参院集計から除き、候補者調整で不出馬
  // （withdrawn[candidateId]）に切り替えた場合は参院議員として戻す。
  function excludedSenateIds(senateHouseCandidates, withdrawn) {
    var excluded = {};
    (senateHouseCandidates || []).forEach(function (link) {
      if (!link || !link.senateId || !link.candidateId) return;
      if (!(withdrawn && withdrawn[link.candidateId])) {
        excluded[link.senateId] = true;
      }
    });
    return excluded;
  }
  // 参院の党派別集計。衆院へ立候補している参院議員（上記対応表で
  // 不出馬でない人）を除いて数える。groupByParty は政党名 -> 表示区分ID
  // の対応表で、対応のない政党は数えない。
  function senateTally(senateMembers, senateHouseCandidates, withdrawn,
      groupByParty) {
    var excluded = excludedSenateIds(senateHouseCandidates, withdrawn);
    var tally = {};
    (senateMembers || []).forEach(function (m) {
      if (!m || excluded[m.id]) return;
      var gid = groupByParty && groupByParty[m.party];
      if (gid) tally[gid] = (tally[gid] || 0) + 1;
    });
    return tally;
  }

  // 兼任者を1人として数えるための一意化（最初に現れたエントリを残す）。
  function uniqueMinisters(lineup) {
    var seen = {}, out = [];
    (lineup || []).forEach(function (e) {
      var key = ministerKey(e);
      if (!key || seen[key]) return;
      seen[key] = true;
      out.push(e);
    });
    return out;
  }

  var HISTORICAL_MINISTER_COUNT = uniqueMinisters(HISTORICAL_CABINET).length; // 18人

  // 結合表記のポスト名を個別ポストへ分割する（旧形式設定の移行用）。
  // 例: 「副総理・内閣府特命担当大臣（行政刷新）」
  //       → ["副総理", "内閣府特命担当大臣（行政刷新）"]
  //     「内閣府特命担当大臣（金融・新しい公共・少子化対策・男女共同参画）」
  //       → 特命担当大臣4ポスト
  //     「総務大臣・内閣府特命担当大臣（沖縄及び北方対策）国家公安委員会委員長・…」
  //       のように区切りが欠けた結合表記にも対応する。
  function splitCabinetPost(post) {
    if (!post) return [post];
    var s = String(post).trim().replace(/）(?=[^\s・）])/g, "）・");
    var parts = [], depth = 0, cur = "";
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (ch === "（") depth++;
      else if (ch === "）") depth = Math.max(0, depth - 1);
      if (ch === "・" && depth === 0) { parts.push(cur); cur = ""; }
      else cur += ch;
    }
    if (cur) parts.push(cur);
    var out = [];
    parts.forEach(function (part) {
      part = part.trim();
      if (!part) return;
      var m = part.match(/^内閣府特命担当大臣（(.+)）$/);
      if (m && m[1].indexOf("・") >= 0) {
        m[1].split("・").forEach(function (inner) {
          inner = inner.trim();
          if (inner) out.push("内閣府特命担当大臣（" + inner + "）");
        });
      } else {
        out.push(part);
      }
    });
    return out.length ? out : [post];
  }

  // 結合ポストを含む布陣（旧形式設定）を、兼任の形（1ポスト1行）へ展開する。
  // {post, name, ...} 形式と {post, member} 形式の両方に対応し、担当者は保持する。
  function expandCabinetPosts(lineup) {
    var out = [];
    (lineup || []).forEach(function (e) {
      if (!e) return;
      splitCabinetPost(e.post).forEach(function (post) {
        var copy = {};
        Object.keys(e).forEach(function (k) { copy[k] = e[k]; });
        copy.post = post;
        out.push(copy);
      });
    });
    return out;
  }


  // ---- 建制順（公式の閣僚名簿の順序）----
  // 内閣総理大臣 → 副総理 → 各省大臣（建制順）→ 内閣官房長官 → 復興大臣
  // → 国家公安委員会委員長 → 内閣府特命担当大臣 → その他の担当大臣。
  // 兼任ポストはそれぞれの建制順の位置に分散して表示する。
  var MINISTRY_ORDER = ["総務大臣", "法務大臣", "外務大臣", "財務大臣",
    "文部科学大臣", "厚生労働大臣", "農林水産大臣", "経済産業大臣",
    "国土交通大臣", "環境大臣", "防衛大臣"];
  function cabinetPostRank(post) {
    var p = String(post || "");
    if (p === "内閣総理大臣") return 0;
    if (p === "副総理") return 1;
    var mi = MINISTRY_ORDER.indexOf(p);
    if (mi >= 0) return 10 + mi;
    if (p === "内閣官房長官") return 30;
    if (p === "復興大臣") return 31;
    if (p === "国家公安委員会委員長") return 32;
    if (p.indexOf("内閣府特命担当大臣") === 0) return 40;
    return 50; // その他の担当大臣・ユーザーが追加したポスト
  }
  // 同順位内では史実内閣での並びを優先し、未知のポストは入力順を保つ（安定ソート）。
  function sortCabinetPosts(lineup) {
    var known = {};
    HISTORICAL_CABINET.forEach(function (e, i) {
      if (!(e.post in known)) known[e.post] = i;
    });
    return (lineup || []).map(function (e, i) { return { e: e, i: i }; })
      .sort(function (a, b) {
        var ra = cabinetPostRank(a.e && a.e.post), rb = cabinetPostRank(b.e && b.e.post);
        if (ra !== rb) return ra - rb;
        var ka = a.e && a.e.post in known ? known[a.e.post] : 10000 + a.i;
        var kb = b.e && b.e.post in known ? known[b.e.post] : 10000 + b.i;
        return ka - kb;
      }).map(function (x) { return x.e; });
  }
  // 組閣（開票後）の初期ポスト: 基本ポストのみ。
  // 国家公安委員会委員長・内閣府特命担当大臣・その他の○○担当大臣は含めず、
  // 必要に応じてユーザーがポスト追加で入れる。
  var FORMATION_DEFAULT_POSTS = ["内閣総理大臣", "副総理"].concat(MINISTRY_ORDER,
    ["内閣官房長官"]);
  function formationDefaultCabinet() {
    return FORMATION_DEFAULT_POSTS.map(function (post) {
      return { post: post, member: "" };
    });
  }

  // ---- 特性タグ（略歴から抽出）----
  // 略歴は「現在の役職〈元〉過去の役職・過去の役職…」形式で、役職は
  // 「・」区切り。役職単位（セグメント）で判定し、判定できない人には付けない。
  // 「党次の内閣○○相」は閣僚経験に数えない（専門分野の判定には使う）。
  var TRAIT_DEFS = [
    { id: "cabinet", label: "閣僚経験" },
    { id: "partyExec", label: "党役員経験" },
    { id: "localChief", label: "地方首長経験" },
    { id: "localAssembly", label: "地方議員経験" },
    { id: "bureaucrat", label: "官僚出身" },
    { id: "private", label: "民間出身" },
    { id: "secretary", label: "秘書出身" },
    { id: "finance", label: "財務分野" },
    { id: "foreign", label: "外交分野" },
    { id: "defense", label: "防衛分野" },
    { id: "health", label: "厚労分野" },
    { id: "agriculture", label: "農林分野" },
    { id: "transport", label: "国交分野" },
    { id: "education", label: "文教分野" },
    { id: "industry", label: "経産分野" },
    { id: "internalAffairs", label: "総務分野" },
    { id: "justice", label: "法務分野" },
    { id: "environment", label: "環境分野" },
    { id: "reform", label: "行革分野" }
  ];
  var TRAIT_LABEL = {};
  TRAIT_DEFS.forEach(function (t) { TRAIT_LABEL[t.id] = t.label; });

  function careerSegments(career) {
    if (!career) return [];
    return String(career).split(/〈元〉|・/)
      .map(function (x) { return x.trim(); })
      .filter(function (x) { return x.length > 0; });
  }
  function isCabinetSegment(seg) {
    if (seg.indexOf("次の内閣") >= 0) return false; // シャドウキャビネットは閣僚ではない
    if (/副大臣|政務官|政務次官/.test(seg)) return false;
    if (seg === "首相" || seg === "内閣総理大臣") return true;
    if (/(官房長官|国家公安委員長|国家公安委長)$/.test(seg)) return true;
    if (/大臣$/.test(seg)) return true;
    if (/庁長官$/.test(seg)) return true;
    if (/相$/.test(seg) && seg.indexOf("相談") < 0) return true; // 財務相・少子化担当相等
    if (seg.indexOf("相兼") >= 0) return true; // 財務相兼金融相
    return false;
  }
  function isPartyExecSegment(seg) {
    // 主要な党役員のみ（代表・幹事長・政調会長・総務会長・国対委員長等）。
    // 地方組織の役職（党県会長・党道幹事長・党岩手県副代表等）は除く
    if (/^党(道|県|府|都)/.test(seg)) return false;
    if (/^党.{1,4}(県|府|都|道)(代表|副代表|会長|幹事長|総務会長|政調会長)/.test(seg)) return false;
    if (/^(党首|総裁|副総裁|代表|幹事長|政調会長|総務会長)$/.test(seg)) return true;
    if (/(自由党首|新進党首|党総裁)$/.test(seg)) return true;
    return /^党(代表|副代表|幹事長|副幹事長|幹事長代理|政調会長|政調副会長|総務会長|国対委員長|選対委員長|選挙対策委員長|両院議員総会長|代議士会長|参院議員会長|衆院議員会長|政審会長|参院政審会長|衆院政審会長|代表代行)(代理|代行)?$/.test(seg);
  }
  function isLocalChiefSegment(seg) {
    if (/(副知事|副市長|副町長|副村長|副区長)$/.test(seg)) return false;
    return /(知事|市長|町長|村長|区長)$/.test(seg);
  }
  var MINISTRY_NAMES = "(大蔵省|通産省|建設省|運輸省|郵政省|文部省|厚生省|労働省|" +
    "農林水産省|外務省|法務省|財務省|総務省|自治省|経済産業省|国土交通省|環境省|" +
    "防衛省|文部科学省|厚生労働省|内閣府|金融庁|警察庁|防衛庁|科学技術庁|経済企画庁|" +
    "環境庁|国土庁|総務庁|会計検査院|人事院|公正取引委員会)";
  function isBureaucratSegment(seg) {
    if (/(省|庁)職員$/.test(seg)) return true;
    // 省庁名で始まる役職（通産省経済協力調整室長等）。大臣・副大臣・政務官・長官は除く
    if (new RegExp("^" + MINISTRY_NAMES).test(seg) &&
        !/(副大臣|政務官|政務次官|大臣|長官)$/.test(seg)) return true;
    if (/^(検事|裁判官|判事|事務次官)$/.test(seg)) return true;
    if (/(日銀|日本銀行)(職員|理事|総裁|副総裁|審議委員)$/.test(seg)) return true;
    return false;
  }
  function isPrivateSegment(seg) {
    // 民間企業・専門職・文化人等の経歴。政治家秘書・地方議員・官僚は含めない
    return /(会社長|会社社長|社長|会社役員|会社員|社員|銀行員|記者|キャスター|アナウンサー|弁護士|医師|獣医師|歯科医師|薬剤師|教授|助教授|教諭|経営者|実業家|作家|歌手|女優|俳優|タレント|棋士|プロ野球|自営業|商店主|農家|漁師)/.test(seg) ||
      /(新聞|テレビ|放送|出版社|銀行|証券|保険|商社|ホテル|鉄道|電力|ガス|石油|自動車|電機|製薬|食品|不動産)[^・]*(社員|役員|職員|記者|会長|社長|常務|専務|理事)$/.test(seg);
  }
  var FIELD_DEFS = [
    ["finance", /(財務|大蔵|蔵相|税調|金融|予算)/],
    ["foreign", /(外務|外交|外相)/],
    ["defense", /(防衛|国防|安全保障)/],
    ["health", /(厚労|厚生|労働|医療|年金|社会保障)/],
    ["agriculture", /(農水|農林|農業|水産|林野)/],
    ["transport", /(国交|国土交通|建設|運輸|道路)/],
    ["education", /(文部科学|文教|文相|教育|科学技術|科技)/],
    ["industry", /(経済産業|経産|通産|商工|中小企業)/],
    ["internalAffairs", /(総務|自治|郵政|地方分権)/],
    ["justice", /(法務|法相|司法)/],
    ["environment", /(環境)/],
    ["reform", /(行革|行政改革|規制改革)/]
  ];
  var FIELD_ROLE_RE = /(相$|大臣|副大臣|政務官|政務次官|委員長|部会長|税調|調査会|政審会長|長官$)/;

  // プロフィール（career / localExperience）から特性タグID配列を抽出する。
  // 略歴が未収録の場合は空配列（判定できない人に無理に付けない）。
  function extractTraits(profile) {
    var found = {};
    if (!profile) return [];
    careerSegments(profile.career).forEach(function (seg) {
      if (isCabinetSegment(seg)) found.cabinet = true;
      if (isPartyExecSegment(seg)) found.partyExec = true;
      if (isLocalChiefSegment(seg)) found.localChief = true;
      if (/(県議|市議|町議|村議|区議|都議|府議|道議)/.test(seg)) found.localAssembly = true;
      if (isBureaucratSegment(seg)) found.bureaucrat = true;
      if (isPrivateSegment(seg)) found.private = true;
      if (/議員秘書/.test(seg)) found.secretary = true;
      if (FIELD_ROLE_RE.test(seg)) {
        FIELD_DEFS.forEach(function (fd) {
          if (fd[1].test(seg)) found[fd[0]] = true;
        });
      }
    });
    return TRAIT_DEFS.filter(function (t) { return found[t.id]; })
      .map(function (t) { return t.id; });
  }

  // 朝日新聞2009総選挙・候補者詳細ページの政策質問（その年の項目そのまま）。
  // 回答は profile.policy の配列（同順）。「－」は無回答、全問無回答は null。
  // 6問目の「国家像」はデータ未収録のため表示しない。
  var POLICY_QUESTIONS_2009 = [
    "「憲法を改正すべきだ」の意見に賛成ですか、反対ですか。",
    "「道路予算を維持すべきだ」の意見に賛成ですか、反対ですか。",
    "「５年以内の消費税率引き上げはやむをえない」の意見に賛成ですか、反対ですか。",
    "「永住外国人の地方参政権を認めるべきだ」の意見に賛成ですか、反対ですか。",
    "Ａ「日米同盟は日本外交の基軸」、Ｂ「日本外交は国連中心主義で」のどちらに近いですか。"
  ];

  // 内閣布陣の構成サマリー（事実の集計のみ。点数化しない・選挙結果に影響しない）。
  // lineup: [{post, name|member, candidateId?, senateId?, group?}]
  //   （兼任者は1人として数える。一意化は候補者ID・参院ID優先の
  //   personKey 基準で、同名の別人は別人として数える。IDのない旧設定の
  //   行だけ氏名で一意化する）
  // peopleByKey: {人物キーまたは氏名: {age, house:"衆"|"参", female,
  //   cabinetExperience, group}}。人物キーで引けない場合は氏名で引く
  //   （氏名キーの旧来の呼び出しとの互換）。
  //   age / female / cabinetExperience が判定できない人は null/undefined とし、
  //   その項目の集計対象から除く（known* に判定可能人数を返す）。
  function cabinetSummary(lineup, peopleByKey) {
    var ministers = uniqueMinisters(lineup).filter(function (e) {
      return e && (e.name || e.member);
    });
    var summary = {
      count: ministers.length,
      posts: (lineup || []).filter(function (e) { return e && (e.name || e.member); }).length,
      averageAge: null, knownAge: 0,
      cabinetExperienced: 0, firstTime: 0, knownCabinetExperience: 0,
      senate: 0, house: 0, knownHouse: 0,
      female: 0, knownFemale: 0,
      byGroup: {}
    };
    var ageSum = 0;
    ministers.forEach(function (e) {
      var name = e.name || e.member;
      var person = (peopleByKey &&
        (peopleByKey[personKey(e)] || peopleByKey[name])) || {};
      var group = e.group || person.group;
      if (group) summary.byGroup[group] = (summary.byGroup[group] || 0) + 1;
      if (typeof person.age === "number" && isFinite(person.age)) {
        ageSum += person.age;
        summary.knownAge++;
      }
      if (person.cabinetExperience === true) {
        summary.cabinetExperienced++;
        summary.knownCabinetExperience++;
      } else if (person.cabinetExperience === false) {
        summary.firstTime++;
        summary.knownCabinetExperience++;
      }
      if (person.house === "参") { summary.senate++; summary.knownHouse++; }
      else if (person.house === "衆") { summary.house++; summary.knownHouse++; }
      if (person.female === true) { summary.female++; summary.knownFemale++; }
      else if (person.female === false) { summary.knownFemale++; }
    });
    if (summary.knownAge > 0) summary.averageAge = ageSum / summary.knownAge;
    return summary;
  }

  // ---- 組閣（開票後）のデフォルト配置（案B）----
  // 1) 首相ポストは首班指名の勝者。
  // 2) 解散前内閣（preCabinet）の閣僚が当選していて組閣母体（pool）に
  //    含まれる場合は、同じポストへ再任として引き継ぐ（兼任も引き継ぐ。
  //    落選者・母体外の人は pool にいないため置かれない）。
  // 3) 空いた基本ポストは、専門分野タグが合う閣僚経験者を優先して提案する。
  //    該当者がいなければ専門タグのみ→閣僚経験のみの順に探し、どちらも
  //    いなければ空欄のままにする。副総理・内閣官房長官は専門分野がないため
  //    閣僚経験＋党役員経験→閣僚経験の順。同条件では当選回数の多い順、
  //    次に衆院議員、読み（なければ氏名）順で決定的に選ぶ。
  //    同一人物の重複配置は避ける（兼任は再任の引き継ぎ分のみ。
  //    勝者は首相ポストのみに置く）。
  // 追加ポスト（基本14ポスト以外）には提案を適用しない。existing を渡すと
  // 追加ポストの行はそのまま保持し、基本ポストだけを提案し直す
  // （「自動提案を再適用」用。削除されていた基本ポストは復活する）。
  // 人物の照合は候補者ID・参院ID優先（personKey）で行い、氏名はIDのない
  // 行だけのフォールバックとする。解散前衆院と候補者で氏名の表記が違う
  // 人も候補者IDで照合でき、同名の別人は取り違えない。参院から衆院へ
  // 転じた人は、対応表（options.senateHouseCandidates）で参院IDと
  // 候補者IDを結んで照合する（解散前内閣で参院議員として入っていた人が
  // 当選衆院議員として再任される場合など）。
  // 各行は {post, member, candidateId?, senateId?, source, reason}。
  // member は氏名で、IDは画面内の照合用（設定保存時は氏名のみに戻す）。
  // source は "winner"（首班指名の勝者）/ "reappointed"（再任）/
  // "proposed"（自動提案）/ "manual"（手動・追加ポストの保持分）/ ""（空欄）。
  var FORMATION_POST_FIELD_TRAITS = {
    "総務大臣": "internalAffairs", "法務大臣": "justice",
    "外務大臣": "foreign", "財務大臣": "finance",
    "文部科学大臣": "education", "厚生労働大臣": "health",
    "農林水産大臣": "agriculture", "経済産業大臣": "industry",
    "国土交通大臣": "transport", "環境大臣": "environment",
    "防衛大臣": "defense"
  };
  function proposeFormationCabinet(options) {
    var opts = options || {};
    var winner = opts.winner || "";
    var pool = opts.pool || [];
    var poolByKey = {}, poolByName = {};
    pool.forEach(function (m) {
      if (!m || !m.name) return;
      var key = personKey(m);
      if (key && !poolByKey[key]) poolByKey[key] = m;
      (poolByName[m.name] = poolByName[m.name] || []).push(m);
    });
    // 参院ID <-> 候補者ID の対応（参院から衆院へ転じた人）
    var senateIdByCandidateId = {}, candidateIdBySenateId = {};
    (opts.senateHouseCandidates || []).forEach(function (link) {
      if (!link || !link.senateId || !link.candidateId) return;
      senateIdByCandidateId[link.candidateId] = link.senateId;
      candidateIdBySenateId[link.senateId] = link.candidateId;
    });
    // 解散前内閣の行に対応する組閣プールの人物をID優先で引く。
    // IDがあるのにプールにいなければ落選・母体外として氏名では引かない
    // （同名の別人を再任しないため）。対応表にある人は、参院IDの行から
    // 当選候補者、候補者IDの行から参院議員（不出馬で戻った場合）も引ける。
    function findPoolPerson(entry) {
      var name = entry.name || entry.member || "";
      if (entry.candidateId || entry.senateId) {
        var byId = entry.candidateId
          ? poolByKey["candidate:" + entry.candidateId] ||
            poolByKey["senate:" + senateIdByCandidateId[entry.candidateId]]
          : poolByKey["senate:" + entry.senateId] ||
            poolByKey["candidate:" + candidateIdBySenateId[entry.senateId]];
        if (byId) return byId;
        // プール側にID情報がない同名者だけなら氏名で結ぶ。同名でも
        // 違うIDを持つ人がいる場合は別人として結ばない
        var sameNameOnly = name ? poolByName[name] : null;
        if (sameNameOnly && sameNameOnly.length &&
            sameNameOnly.every(function (m) {
              return !m.candidateId && !m.senateId;
            })) {
          return sameNameOnly[0];
        }
        return null;
      }
      var sameName = name ? poolByName[name] : null;
      return sameName && sameName.length ? sameName[0] : null;
    }
    function setRowPerson(row, person, source, reason) {
      row.member = person.name;
      if (person.candidateId) row.candidateId = person.candidateId;
      else delete row.candidateId;
      if (person.senateId) row.senateId = person.senateId;
      else delete row.senateId;
      row.source = source;
      row.reason = reason;
    }
    var rows = FORMATION_DEFAULT_POSTS.map(function (post) {
      return { post: post, member: "", source: "", reason: "" };
    });
    var rowByPost = {};
    rows.forEach(function (row) { rowByPost[row.post] = row; });
    var used = {}; // 提案で重複配置しない人物キー（再任・勝者を含む）
    var usedNames = {}; // 勝者がプール外のときだけ氏名でも重複を避ける
    // 1) 首相は勝者。勝者が参院議員で組閣母体（pool）に含まれない場合も
    // 首相ポストに置けるよう、pool の有無によらず勝者を配置する
    // （app.js 側でも勝者を組閣プールへ加えて選択・表示できるようにする）。
    // 勝者は氏名で渡されるため、プール内の同名者は先頭の人を勝者とみなす。
    var winnerPerson = winner && poolByName[winner]
      ? poolByName[winner][0] : null;
    if (winner) {
      if (winnerPerson) {
        setRowPerson(rowByPost["内閣総理大臣"], winnerPerson,
          "winner", "首班指名の勝者");
        used[personKey(winnerPerson)] = true;
      } else {
        rowByPost["内閣総理大臣"].member = winner;
        rowByPost["内閣総理大臣"].source = "winner";
        rowByPost["内閣総理大臣"].reason = "首班指名の勝者";
        usedNames[winner] = true;
      }
    }
    // 2) 解散前内閣から同じポストへ再任（兼任も引き継ぐ）。
    // 行の氏名表記が候補者と違う場合も、プール側の氏名で配置する。
    (opts.preCabinet || []).forEach(function (entry) {
      if (!entry) return;
      var row = rowByPost[entry.post];
      var name = entry.name || entry.member || "";
      if (!row || row.member || !name) return;
      var person = findPoolPerson(entry);
      if (!person) return; // 落選・組閣母体外は置かない
      // 勝者は首相ポストのみ。同名でもIDが違う別人は再任できる
      if (winnerPerson && personKey(person) === personKey(winnerPerson)) return;
      if (!winnerPerson && winner && name === winner &&
          !entry.candidateId && !entry.senateId) return;
      setRowPerson(row, person, "reappointed",
        "再任（解散前内閣から引き継ぎ）");
      used[personKey(person)] = true;
    });
    // 3) 空きポストへ自動提案。各省大臣（専門分野あり）を先に決め、
    // 副総理・内閣官房長官は最後に決めて専門人材を先に確保する。
    function hasTrait(person, id) {
      return (person.traits || []).indexOf(id) >= 0 ||
        (id === "cabinet" && person.cabinetExperience === true);
    }
    function compareCandidates(a, b) {
      var wa = typeof a.wins === "number" ? a.wins : -1;
      var wb = typeof b.wins === "number" ? b.wins : -1;
      if (wa !== wb) return wb - wa;
      var ha = a.house === "衆" ? 0 : 1, hb = b.house === "衆" ? 0 : 1;
      if (ha !== hb) return ha - hb;
      return String(a.reading || a.name).localeCompare(
        String(b.reading || b.name), "ja");
    }
    function tiersFor(post) {
      var field = FORMATION_POST_FIELD_TRAITS[post];
      if (field) {
        var label = TRAIT_LABEL[field] || field;
        return [
          { test: function (m) {
              return hasTrait(m, field) && hasTrait(m, "cabinet");
            }, reason: "自動提案：" + label + "タグ＋閣僚経験" },
          { test: function (m) { return hasTrait(m, field); },
            reason: "自動提案：" + label + "タグ" },
          { test: function (m) { return hasTrait(m, "cabinet"); },
            reason: "自動提案：閣僚経験（専門タグ一致なし）" }
        ];
      }
      return [
        { test: function (m) {
            return hasTrait(m, "cabinet") && hasTrait(m, "partyExec");
          }, reason: "自動提案：閣僚経験＋党役員経験" },
        { test: function (m) { return hasTrait(m, "cabinet"); },
          reason: "自動提案：閣僚経験" }
      ];
    }
    // 優先度の高い条件から全ポスト分を先に割り当てる。ポストごとに
    // 下位条件まで探すと、他分野の専門人材を閣僚経験枠で先に使ってしまう。
    // 副総理・内閣官房長官は各省大臣の後（専門人材を先に確保する）。
    var proposalOrder = MINISTRY_ORDER.concat(["副総理", "内閣官房長官"]);
    for (var tierIndex = 0; tierIndex < 3; tierIndex++) {
      proposalOrder.forEach(function (post) {
        var row = rowByPost[post];
        if (!row || row.member) return;
        var tier = tiersFor(post)[tierIndex];
        if (!tier) return;
        var candidates = pool.filter(function (m) {
          return m && m.name && !used[personKey(m)] &&
            !usedNames[m.name] && tier.test(m);
        }).sort(compareCandidates);
        if (!candidates.length) return; // 次の優先度で探す／空欄のまま
        setRowPerson(row, candidates[0], "proposed", tier.reason);
        used[personKey(candidates[0])] = true;
      });
    }
    // 追加ポストは提案対象外。既存行があればそのまま保持する。
    var added = (opts.existing || []).filter(function (row) {
      return row && FORMATION_DEFAULT_POSTS.indexOf(row.post) < 0;
    }).map(function (row) {
      var kept = { post: row.post, member: row.member || "",
        source: row.member ? (row.source || "manual") : "",
        reason: row.member ? (row.reason || "") : "" };
      if (row.member && row.candidateId) kept.candidateId = row.candidateId;
      if (row.member && row.senateId) kept.senateId = row.senateId;
      return kept;
    });
    return sortCabinetPosts(rows.concat(added));
  }
  // 「空欄に戻す」: 首相ポスト以外を空欄化する（追加ポストも含む）。
  // 首相は勝者表示を保つため、member・ID・source・reason をそのまま残す。
  function clearFormationCabinet(rows) {
    return (rows || []).map(function (row) {
      if (row && row.post === "内閣総理大臣") {
        var kept = { post: row.post, member: row.member || "",
          source: row.source || (row.member ? "winner" : ""),
          reason: row.reason || (row.member ? "首班指名の勝者" : "") };
        if (row.member && row.candidateId) kept.candidateId = row.candidateId;
        if (row.member && row.senateId) kept.senateId = row.senateId;
        return kept;
      }
      return { post: row && row.post, member: "", source: "", reason: "" };
    });
  }

  /**
   * 首班指名選挙の計算。
   * houseTally / senateTally: {groupId: 議席数}
   * votes: {groupId: 投票先候補者名}（第1回投票）
   * runoffVotes: {groupId: 投票先候補者名}（決選投票。省略時は第1回と同じで、
   *   脱落候補へ投票した政党は棄権として扱う）
   * 過半数は各院の母数（集計の合計）から求める。衆院は480人で241票、
   * 参院は定数242・欠員1の241人から衆院立候補の参院議員を除いた実数が
   * 母数になる（無変更時は238人で過半数120票、不出馬で戻れば増える）。
   * 過半数に届かなければ上位2名の決選投票で相対多数により決める。
   * 両院で結果が異なれば憲法の規定により衆議院の議決が優先する。
   * 戻り値: {house: {round1, runoff, winner, decisiveRound, total, majority},
   *          senate: 同様, winner, nominatingParties}
   * nominatingParties は、衆議院の決定的な投票で勝者を指名した政党（組閣の母体）。
   */
  function pmElection(houseTally, senateTally, votes, runoffVotes) {
    function count(tally, voteMap, allowed) {
      var totals = {};
      Object.keys(tally || {}).forEach(function (g) {
        var cand = voteMap && voteMap[g];
        if (!cand || !(tally[g] > 0)) return;
        if (allowed && allowed.indexOf(cand) < 0) return; // 脱落候補への投票は棄権
        totals[cand] = (totals[cand] || 0) + tally[g];
      });
      return totals;
    }
    // 候補者ごとの得票を投票政党別に分解する（グラフ表示用）。
    // 戻り値: {candidate: {total, byParty:{groupId:票数}}, abstain:{total,byParty}}
    function breakdown(tally, voteMap, allowed) {
      var out = {};
      Object.keys(tally || {}).forEach(function (g) {
        if (!(tally[g] > 0)) return;
        var cand = voteMap && voteMap[g];
        var key = cand && (!allowed || allowed.indexOf(cand) >= 0) ? cand : "棄権";
        if (!out[key]) out[key] = { total: 0, byParty: {} };
        out[key].total += tally[g];
        out[key].byParty[g] = (out[key].byParty[g] || 0) + tally[g];
      });
      return out;
    }
    function topTwo(totals) {
      return Object.keys(totals).sort(function (a, b) { return totals[b] - totals[a]; }).slice(0, 2);
    }
    function runHouse(tally) {
      var total = Object.keys(tally || {}).reduce(function (sum, g) {
        return sum + (tally[g] > 0 ? tally[g] : 0);
      }, 0);
      var majority = Math.floor(total / 2) + 1;
      var round1 = count(tally, votes, null);
      var breakdown1 = breakdown(tally, votes, null);
      var ranked = topTwo(round1);
      if (ranked.length && round1[ranked[0]] >= majority) {
        return { round1: round1, runoff: null, breakdown1: breakdown1,
                 runoffBreakdown: null, winner: ranked[0], decisiveRound: 1,
                 total: total, majority: majority };
      }
      if (ranked.length < 2) {
        return { round1: round1, runoff: null, breakdown1: breakdown1,
                 runoffBreakdown: null, winner: ranked[0] || null,
                 decisiveRound: 1, total: total, majority: majority };
      }
      var runoffMap = {};
      Object.keys(tally || {}).forEach(function (g) {
        runoffMap[g] = (runoffVotes && runoffVotes[g]) || (votes && votes[g]);
      });
      var runoff = count(tally, runoffMap, ranked);
      var winner = (runoff[ranked[0]] || 0) >= (runoff[ranked[1]] || 0) ? ranked[0] : ranked[1];
      return { round1: round1, runoff: runoff, breakdown1: breakdown1,
               runoffBreakdown: breakdown(tally, runoffMap, ranked),
               winner: winner, decisiveRound: 2, finalists: ranked,
               total: total, majority: majority };
    }
    var house = runHouse(houseTally);
    var senate = runHouse(senateTally);
    var winner = house.winner; // 衆議院の優越
    var decisiveVotes = {};
    Object.keys(houseTally || {}).forEach(function (g) {
      decisiveVotes[g] = house.decisiveRound === 2
        ? ((runoffVotes && runoffVotes[g]) || (votes && votes[g]))
        : (votes && votes[g]);
    });
    var nominatingParties = Object.keys(houseTally || {}).filter(function (g) {
      return houseTally[g] > 0 && decisiveVotes && decisiveVotes[g] === winner;
    });
    return { house: house, senate: senate, winner: winner, nominatingParties: nominatingParties };
  }

  /**
   * state: {
   *   supportFactors: {groupId: 変化率}  // 1.0 = 基準（史実）
   *   fixedVoteShares: {groupId: 固定票割合%} // 省略時は FIXED_VOTE_DEFAULTS。
   *                                        // 得票 = 基礎票×(固定+浮動×変化率)
   *   shohaFixedVoteShares: {partyCode: 固定票割合%}
   *                                        // 諸派の党派別。省略時は
   *                                        // SHOHA_FIXED_VOTE_DEFAULTS
   *   indFixedVoteShares: {candidateId: 固定票割合%}
   *                                        // 無所属・小選挙区候補者別。
   *                                        // 省略時は新前元による初期値
   *   partyCoordinates: {groupId: [4軸]} // 思想座標の上書き。省略時は初期座標
   *   partyCoordinatesVersion / version: 旧形式の座標配列を渡す場合の
   *                                        設定バージョン（変換用）
   *   withdrawn: {candidateId: true}      // 小選挙区の不出馬（全政党分）
   *   voteAllocations: {candidateId: {manual: true, shares: {candidateId: %}}}
   *                                        // 不出馬候補の票の配分の手動調整分のみ。
   *                                        // 指定のない不出馬候補は、同じ選挙区の
   *                                        // 残りの候補者全員へ思想座標の近さで
   *                                        // 自動配分される（合計80%まで。
   *                                        // 重み合計が80%超のときだけ比例縮小し、
   *                                        // 最低20%は棄権・白票）。
   *                                        // 手動配分で残りの候補者でなくなった
   *                                        // 相手への分は再正規化せず棄権扱い。
   *   voteTransfers: {candidateId: {to: candidateId, rate: %|null}}
   *                                        // 旧方式（譲る相手を1人選ぶ）の設定。
   *                                        // voteAllocations がない候補者については
   *                                        // その相手への一本化配分として移行して
   *                                        // 扱う（rate が自動計算なら移行時点の
   *                                        // 自動移転率を割合として保持する）
   *   placement: {candidateId: districtId} // 入れ替え・移動後の配置（省略時は史実の選挙区）
   *   partyOverrides: {candidateId: partyCode} // 所属政党の変更
   *   extraCandidates: [{id,name,party,status,districtId,dual,prBlock,prRank}]
   *                                        // 新規擁立（dual=trueで比例重複にも追加）
   *   prDisabled: {candidateId: true}     // 比例名簿の無効化（小選挙区出馬とは別）
   *   prRanks: {"blockId|partyCode": {candidateId: 順位}}
   *                                        // 比例名簿順位の上書き。同順位可。
   *                                        // キーが存在する名簿では、指定のない
   *                                        // 候補者は史実順位（新規擁立は prRank）を使う
   *   prOrder: {"blockId|partyCode": [candidateId,...]}
   *                                        // 名簿内の並び順。同順位・同惜敗率時の
   *                                        // 決定的なタイブレークに使う。
   *                                        // prRanks がない旧形式設定では、並び順の
   *                                        // 位置（1始まり）を順位として扱い、
   *                                        // 従来の挙動をそのまま再現する
   *   cabinetLineup: 旧形式設定との互換のため受け付けるが、選挙結果には
   *                                        // 影響しない（布陣への評価は支持率で表現する）
   * }
   * data: {constituencies, proportionalLists, blocks, profiles}
   */
  function simulate(data, state) {
    state = state || {};
    var factors = state.supportFactors || {};
    var withdrawn = state.withdrawn || {};
    var placement = state.placement || {};
    var partyOverrides = state.partyOverrides || {};
    var extraCandidates = state.extraCandidates || [];
    var prDisabled = state.prDisabled || {};
    var prOrder = state.prOrder || {};
    var prRanks = state.prRanks || {};
    var fixedVoteShares = state.fixedVoteShares || {};
    var shohaFixedVoteShares = state.shohaFixedVoteShares || {};
    var indFixedVoteShares = state.indFixedVoteShares || {};
    var partyCoordinates = state.partyCoordinates || {};
    var partyCoordinatesVersion =
      typeof state.partyCoordinatesVersion === "number"
        ? state.partyCoordinatesVersion
        : (typeof state.version === "number" ? state.version : undefined);
    var voteAllocations = state.voteAllocations || {};
    var legacyVoteTransfers = state.voteTransfers || {};
    var profiles = data.profiles || {};
    // 内閣布陣（state.cabinetLineup）は選挙結果に影響しない。
    // 旧形式設定に残っていても無視する。

    // 固定票・浮動票分離を適用した実効変化率。
    // 支持率変化率1.0では固定票割合によらず1.0になり史実を再現する。
    // 小選挙区は無所属候補者別・諸派党派別の値を、比例は無所属に
    // 従来のグループ値、諸派に党派別の値を適用する。
    function factor(party, candidate) {
      var g = PARTY_TO_GROUP[party] || "shoha";
      var raw = typeof factors[g] === "number" ? factors[g] : 1.0;
      var profile = candidate ? profiles[candidate.id] : null;
      return effectiveSupportFactor(party, raw, fixedVoteShares, {
        shohaFixedVoteShares: shohaFixedVoteShares,
        indFixedVoteShares: indFixedVoteShares,
        candidateId: candidate ? candidate.id : null,
        status: (profile && profile.status) || (candidate && candidate.status),
        scope: "smd"
      });
    }
    function factorPr(party) {
      var g = PARTY_TO_GROUP[party] || "shoha";
      var raw = typeof factors[g] === "number" ? factors[g] : 1.0;
      return effectiveSupportFactor(party, raw, fixedVoteShares, {
        shohaFixedVoteShares: shohaFixedVoteShares,
        scope: "pr"
      });
    }

    var blockById = {};
    data.blocks.forEach(function (b) { blockById[b.id] = b; });

    // 候補者の史実の選挙区と、選挙区×政党の基礎票
    var candById = {};
    var partyBase = {}; // districtId -> party -> 基礎票
    data.constituencies.forEach(function (d) {
      partyBase[d.districtId] = {};
      d.candidates.forEach(function (c) {
        candById[c.id] = { candidate: c, homeDistrict: d };
        var corr = correction(c, profiles[c.id]);
        var base = c.baseSupport / corr;
        // 同一政党が複数いる場合は最大の基礎票を採用
        if (!partyBase[d.districtId][c.party] || base > partyBase[d.districtId][c.party]) {
          partyBase[d.districtId][c.party] = base;
        }
      });
    });

    // 新規擁立候補を登録（史実候補と同じ扱い。基礎票は政党基礎票/ブロック得票率から推計）
    var districtById = {};
    data.constituencies.forEach(function (d) { districtById[d.districtId] = d; });
    extraCandidates.forEach(function (c) {
      var home = districtById[c.districtId];
      if (!home || candById[c.id]) return;
      candById[c.id] = {
        candidate: {
          id: c.id, name: c.name, party: c.party, partyName: c.partyName || c.party,
          status: c.status || "新", baseSupport: 0, dual: !!c.dual,
          proportionalBlock: home.proportionalBlock, isExtra: true, smd: !c.prOnly
        },
        homeDistrict: home
      };
    });
    function effCandidate(c) {
      var party = partyOverrides[c.id];
      if (!party || party === c.party) return c;
      var copy = {};
      Object.keys(c).forEach(function (k) { copy[k] = c[k]; });
      copy.party = party;
      copy.originalParty = c.party;
      return copy;
    }

    // 配置後の選挙区ごとに候補者を集める
    var districtCands = {};
    data.constituencies.forEach(function (d) { districtCands[d.districtId] = []; });
    Object.keys(candById).forEach(function (id) {
      if (withdrawn[id]) return;
      if (candById[id].candidate.smd === false) return; // 比例単独の新規擁立
      var entry = candById[id];
      var districtId = placement[id] || entry.homeDistrict.districtId;
      if (!districtCands[districtId]) districtCands[districtId] = [];
      districtCands[districtId].push(effCandidate(entry.candidate));
    });

    // 候補者の予測得票率（出馬していた場合の値）。撤退候補の票の配分でも使う。
    function predictedShare(c, district) {
      var base = partyBase[district.districtId][c.party];
      if (typeof base !== "number") {
        var blk = blockById[district.proportionalBlock];
        base = blk && blk.baseShares[c.party] ? blk.baseShares[c.party] : 1.0;
      }
      return base * correction(c, profiles[c.id]) * factor(c.party, c);
    }

    // 票の配分: 不出馬候補ごとに、配置先の選挙区・予測得票率と、
    // 同じ選挙区の残りの候補者全員への配分を先に求める。
    // 手動調整（voteAllocations）がない候補者は思想座標による自動配分。
    // 旧方式（voteTransfers）の指定しかない候補者は、その相手への
    // 一本化配分として移行する。複数候補が撤退した場合はそれぞれ
    // 独立に配分し、配分先の得票へ合算する（撤退候補同士では配分しない）。
    var allocationsByDistrict = {}; // districtId -> [{fromId, fromParty, fromShare, allocation}]
    Object.keys(withdrawn).forEach(function (fromId) {
      if (!withdrawn[fromId]) return;
      var entry = candById[fromId];
      if (!entry || entry.candidate.smd === false) return;
      var districtId = placement[fromId] || entry.homeDistrict.districtId;
      var district = districtById[districtId];
      if (!district) return;
      var fromCand = effCandidate(entry.candidate);
      var recipients = (districtCands[districtId] || [])
        .filter(function (c) { return c.id !== fromId; })
        .map(function (c) {
          return { id: c.id, party: c.party, profile: profiles[c.id] };
        });
      var manualShares = null;
      var setting = voteAllocations[fromId];
      if (setting && setting.manual && setting.shares &&
          typeof setting.shares === "object") {
        manualShares = setting.shares;
      } else if (legacyVoteTransfers[fromId]) {
        var legacy = legacyVoteTransfers[fromId];
        var legacyEntry = legacy && candById[legacy.to];
        var autoRate = null;
        if (legacyEntry) {
          autoRate = transferRate(fromCand.party,
            effCandidate(legacyEntry.candidate).party, {
              coordinates: partyCoordinates,
              coordinatesVersion: partyCoordinatesVersion,
              fromProfile: profiles[fromId],
              toProfile: profiles[legacy.to]
            });
        }
        var migrated = migrateLegacyVoteTransfer(legacy, autoRate);
        if (migrated) manualShares = migrated.shares;
      }
      var allocation = voteAllocation(fromCand.party, recipients, {
        coordinates: partyCoordinates,
        coordinatesVersion: partyCoordinatesVersion,
        fromProfile: profiles[fromId],
        manualShares: manualShares
      });
      (allocationsByDistrict[districtId] =
        allocationsByDistrict[districtId] || []).push({
        fromId: fromId,
        fromParty: fromCand.party,
        fromShare: predictedShare(fromCand, district),
        allocation: allocation
      });
    });

    // 小選挙区の予測得票率と勝者
    var districtResults = [];
    var candResult = {}; // id -> {share, districtId, won, sekihairitsu}
    data.constituencies.forEach(function (d) {
      var rows = (districtCands[d.districtId] || []).map(function (c) {
        return { candidate: c, share: predictedShare(c, d), transferIn: 0 };
      });
      var rowById = {};
      rows.forEach(function (r) { rowById[r.candidate.id] = r; });
      // 撤退候補の予測得票 × 配分割合を各配分先に上乗せする
      // （棄権分は消える）。transfers は実際に移った分（割合>0）の記録、
      // allocations は棄権分を含む配分内訳の記録。
      var appliedTransfers = [];
      var allocationRecords = [];
      (allocationsByDistrict[d.districtId] || []).forEach(function (t) {
        var shares = t.allocation.allocations.map(function (a) {
          var amount = t.fromShare * a.rate / 100;
          var row = rowById[a.toId];
          if (row && amount > 0) {
            row.share += amount;
            row.transferIn += amount;
            appliedTransfers.push({
              fromId: t.fromId, toId: a.toId,
              fromParty: t.fromParty, toParty: a.toParty,
              fromShare: t.fromShare, rate: a.rate, amount: amount,
              auto: !t.allocation.manual, manual: t.allocation.manual,
              weight: a.weight,
              distance: a.distance, bonus: a.bonus, reason: a.reason
            });
          }
          return {
            toId: a.toId, toParty: a.toParty, weight: a.weight,
            rate: a.rate, amount: amount,
            distance: a.distance, bonus: a.bonus, reason: a.reason
          };
        });
        allocationRecords.push({
          fromId: t.fromId, fromParty: t.fromParty, fromShare: t.fromShare,
          manual: t.allocation.manual, normalized: t.allocation.normalized,
          totalRate: t.allocation.totalRate,
          abstainRate: t.allocation.abstainRate,
          abstainAmount: t.fromShare * t.allocation.abstainRate / 100,
          unappliedManualRate: t.allocation.unappliedManualRate,
          shares: shares
        });
      });
      rows.sort(function (a, b) { return b.share - a.share; });
      var winnerShare = rows.length ? rows[0].share : 0;
      rows.forEach(function (r, i) {
        candResult[r.candidate.id] = {
          share: r.share,
          districtId: d.districtId,
          won: i === 0,
          sekihairitsu: winnerShare > 0 ? (r.share / winnerShare) * 100 : 0
        };
      });
      districtResults.push({
        district: d,
        rows: rows,
        transfers: appliedTransfers,
        allocations: allocationRecords,
        winner: rows.length ? rows[0].candidate : null
      });
    });

    // 比例: ブロックごとにドント方式で政党議席を決め、名簿順（同順位は惜敗率順）で当選者を決める
    var blockResults = [];
    var prWinners = {}; // candidateId -> {block, party}
    data.blocks.forEach(function (b) {
      var lists = {};
      Object.keys(data.proportionalLists[b.id] || {}).forEach(function (party) {
        lists[party] = data.proportionalLists[b.id][party].slice();
      });
      extraCandidates.forEach(function (c) {
        if (!c.dual && !c.prOnly) return;
        var blockId = c.prBlock || (districtById[c.districtId] || {}).proportionalBlock;
        if (blockId !== b.id) return;
        var party = partyOverrides[c.id] || c.party;
        (lists[party] = lists[party] || []).push({
          name: c.name, rank: typeof c.prRank === "number" ? c.prRank : 999,
          candidateId: c.id, dual: !!c.dual, status: c.status || "新", isExtra: true
        });
      });
      var partyVotes = {};
      Object.keys(lists).forEach(function (party) {
        var share = b.baseShares[party] || 0;
        partyVotes[party] = share * factorPr(party);
      });
      // 当選可能な名簿候補（小選挙区当選者・得票率10%未満の重複候補・
      // 無効化された候補を除く）を先に確定する。その人数が政党ごとの
      // 獲得議席の上限になる。
      var eligibleByParty = {};
      Object.keys(lists).forEach(function (party) {
        var key = b.id + "|" + party;
        var order = prOrder[key];
        var hasRanks = Object.prototype.hasOwnProperty.call(prRanks, key);
        var rankOverrides = hasRanks ? (prRanks[key] || {}) : null;
        // 実効順位: prRanks の指定があればそれ、なければ史実順位。
        // prRanks がなく prOrder だけがある旧形式設定では、並び順の位置を
        // 順位として扱い従来の挙動を再現する（未掲載者はその後ろ）。
        function effRank(e) {
          if (rankOverrides) {
            var r = rankOverrides[e.candidateId];
            if (typeof r === "number" && isFinite(r)) return Math.max(1, Math.floor(r));
            return e.rank;
          }
          if (order) {
            var i = order.indexOf(e.candidateId);
            return i >= 0 ? i + 1 : order.length + e.rank;
          }
          return e.rank;
        }
        var eligible = lists[party].filter(function (e) {
          if (prDisabled[e.candidateId]) return false;
          if (e.dual && withdrawn[e.candidateId]) return false;
          var cr = candResult[e.candidateId];
          if (e.dual) {
            if (!cr) return false;          // 撤退等で小選挙区に出ていない
            if (cr.won) return false;       // 小選挙区当選者は比例対象外
            if (cr.share < 10) return false; // 得票が有効投票総数の10%未満（供託物没収）は比例復活対象外
          }
          return true;
        }).map(function (e) {
          // 元データを書き換えないよう複製し、実効順位と惜敗率を持たせる。
          // 惜敗率は小選挙区得票率÷当選者得票率（得票数比と同値）。
          // 比例単独候補には惜敗率がないため 0 とする。
          var copy = {};
          Object.keys(e).forEach(function (k) { copy[k] = e[k]; });
          copy.effRank = effRank(e);
          copy.sekihairitsu = e.dual && candResult[e.candidateId]
            ? candResult[e.candidateId].sekihairitsu : 0;
          copy._origIndex = lists[party].indexOf(e);
          copy._orderIndex = order ? order.indexOf(e.candidateId) : -1;
          return copy;
        });
        // 当選順: 名簿順位の昇順 → 同順位内は惜敗率の高い順
        // （実際の制度どおり）→ 同惜敗率は名簿内の並び順（prOrder、
        // なければ史実名簿の並び順）。比例単独候補は惜敗率0として扱うため、
        // 同順位の重複候補（得票率10%以上）より後になり、比例単独同士では
        // 名簿内の並び順で決まる。
        eligible.sort(function (a, b2) {
          if (a.effRank !== b2.effRank) return a.effRank - b2.effRank;
          if (a.sekihairitsu !== b2.sekihairitsu) return b2.sekihairitsu - a.sekihairitsu;
          var oa = a._orderIndex >= 0 ? a._orderIndex : 1e9 + a._origIndex;
          var ob = b2._orderIndex >= 0 ? b2._orderIndex : 1e9 + b2._origIndex;
          if (oa !== ob) return oa - ob;
          return a._origIndex - b2._origIndex;
        });
        eligibleByParty[party] = eligible;
      });
      // ドント方式（名簿候補者数を上限とする）。上限に達した政党は
      // 以後の配分から除外され、あふれた議席は他党へ再配分される。
      // 全党合計の当選可能候補者数が定数に満たない場合のみ欠員が出る。
      var seats = {};
      Object.keys(partyVotes).forEach(function (p) { seats[p] = 0; });
      for (var s = 0; s < b.seats; s++) {
        var best = null, bestVal = -1;
        Object.keys(partyVotes).forEach(function (p) {
          if (seats[p] >= eligibleByParty[p].length) return; // 名簿上限に達した政党は除外
          var v = partyVotes[p] / (seats[p] + 1);
          if (v > bestVal) { bestVal = v; best = p; }
        });
        if (best === null || bestVal <= 0) break;
        seats[best]++;
      }
      // 名簿から当選者を確定（配分議席数は上限以内なので当選者数と一致する）
      var partyResults = {};
      Object.keys(lists).forEach(function (party) {
        var eligible = eligibleByParty[party];
        var winners = eligible.slice(0, seats[party] || 0);
        winners.forEach(function (e) {
          prWinners[e.candidateId] = { block: b.id, party: party, entry: e };
        });
        partyResults[party] = {
          votesShare: partyVotes[party],
          seats: seats[party] || 0,
          winners: winners,
          eligible: eligible,
          cap: eligible.length
        };
      });
      blockResults.push({ block: b, partyResults: partyResults });
    });

    // 議席集計（表示12区分）
    var tally = {};
    DISPLAY_GROUPS.forEach(function (g) { tally[g.id] = { smd: 0, pr: 0, total: 0 }; });
    districtResults.forEach(function (r) {
      if (r.winner) tally[PARTY_TO_GROUP[r.winner.party] || "shoha"].smd++;
    });
    Object.keys(prWinners).forEach(function (id) {
      tally[PARTY_TO_GROUP[prWinners[id].party] || "shoha"].pr++;
    });
    DISPLAY_GROUPS.forEach(function (g) { tally[g.id].total = tally[g.id].smd + tally[g.id].pr; });

    return {
      districtResults: districtResults,
      blockResults: blockResults,
      candResult: candResult,
      prWinners: prWinners,
      tally: tally
    };
  }

  var api = {
    DISPLAY_GROUPS: DISPLAY_GROUPS,
    PARTY_TO_GROUP: PARTY_TO_GROUP,
    HISTORICAL_CABINET: HISTORICAL_CABINET,
    HISTORICAL_MINISTER_COUNT: HISTORICAL_MINISTER_COUNT,
    personKey: personKey,
    ministerKey: ministerKey,
    uniqueMinisters: uniqueMinisters,
    excludedSenateIds: excludedSenateIds,
    senateTally: senateTally,
    splitCabinetPost: splitCabinetPost,
    expandCabinetPosts: expandCabinetPosts,
    cabinetPostRank: cabinetPostRank,
    sortCabinetPosts: sortCabinetPosts,
    FORMATION_DEFAULT_POSTS: FORMATION_DEFAULT_POSTS,
    formationDefaultCabinet: formationDefaultCabinet,
    FORMATION_POST_FIELD_TRAITS: FORMATION_POST_FIELD_TRAITS,
    proposeFormationCabinet: proposeFormationCabinet,
    clearFormationCabinet: clearFormationCabinet,
    correction: correction,
    TRAIT_DEFS: TRAIT_DEFS,
    TRAIT_LABEL: TRAIT_LABEL,
    extractTraits: extractTraits,
    POLICY_QUESTIONS_2009: POLICY_QUESTIONS_2009,
    cabinetSummary: cabinetSummary,
    pmElection: pmElection,
    PM_COALITION_DEFAULTS: PM_COALITION_DEFAULTS,
    FIXED_VOTE_DEFAULTS: FIXED_VOTE_DEFAULTS,
    IND_FIXED_VOTE_DEFAULTS_BY_STATUS: IND_FIXED_VOTE_DEFAULTS_BY_STATUS,
    SHOHA_PARTIES: SHOHA_PARTIES,
    SHOHA_FIXED_VOTE_DEFAULTS: SHOHA_FIXED_VOTE_DEFAULTS,
    fixedVoteShare: fixedVoteShare,
    independentFixedVoteDefault: independentFixedVoteDefault,
    shohaFixedVoteDefault: shohaFixedVoteDefault,
    fixedVoteShareFor: fixedVoteShareFor,
    effectiveSupportFactor: effectiveSupportFactor,
    COORDINATE_AXES: COORDINATE_AXES,
    PARTY_COORDINATES: PARTY_COORDINATES,
    COALITION_PAIRS: COALITION_PAIRS,
    isCoalitionPair: isCoalitionPair,
    normalizeCoordinateOverride: normalizeCoordinateOverride,
    mergedCoordinates: mergedCoordinates,
    coordinateDistance: coordinateDistance,
    recommendationGroups: recommendationGroups,
    transferRateDetail: transferRateDetail,
    transferRate: transferRate,
    AUTO_ALLOCATION_CAP: AUTO_ALLOCATION_CAP,
    voteAllocation: voteAllocation,
    migrateLegacyVoteTransfer: migrateLegacyVoteTransfer,
    simulate: simulate
  };
  global.SimEngine = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
