/* 2009衆議院議員選挙シミュレーター - 開票エンジン (v1)
 * ブラウザ (window.SimEngine) と Node (module.exports) の両方で使える。
 *
 * 得票モデル（史実校正済み）:
 *   候補者の予測得票率 = 選挙区の政党基礎票 × 候補者補正 × 支持率変化率
 *   政党基礎票 = その選挙区の当該政党の史実候補の baseSupport ÷ その候補の補正係数
 *   → 史実どおりの配置・支持率無変更では予測 = 史実得票率となり、結果が完全再現される。
 *   政党がその選挙区に候補を立てていなかった場合は、比例ブロックの政党得票率
 *   (blocks2009.baseShares) を政党基礎票の推計値とする。
 *
 * 候補者補正係数 correction(candidate, profile):
 *   1.00 を基準に、現職(前)+0.08 / 元職(元)+0.04、当選回数×0.01 (上限10回)、
 *   地方経験タグ数×0.02 (上限3)、推薦支持あり+0.05、
 *   略歴に「大臣」「首相」を含む場合+0.06。
 *
 * 能力値（IQ類似尺度）:
 *   経験スコア（rawAbilityScore）を解散前衆院478人・参院241人（計719人）の
 *   分布で標準化し、平均100・標準偏差15の尺度にしたもの。
 *   経験スコア = 現職10 / 元職6 / 新人0 + 当選回数×1.6（上限12回）
 *     + 地方経験タグ数×1.5（上限3）+ 推薦支持1
 *     + 略歴の役職段階（首相14 / 大臣・長官10 / 委員長・党代表・幹事長等7 /
 *       副大臣・政務官・知事・市長・教授5 / 秘書1）。
 *   参院議員も衆院議員と同じ定義で算出する（現職10 + 参院当選回数×1.6
 *   （上限12回、落選後繰上当選で表示がない新顔は1回）+ 地方経験・推薦・
 *   略歴の役職段階）。参院プロフィールは朝日2010参院選（2016年改選組）・
 *   2007参院選（2013年改選組）の候補者詳細が出典で、略歴は当該選挙時点。
 *   解散前衆院議員のうち2009年不出馬でプロフィールがない議員は
 *   現職平均の当選5回で代替する。
 *   校正定数は解散前衆参719人の経験スコアの平均21.535・標準偏差7.466。
 *   候補者にも同じ尺度を適用する（新人候補は平均より低くなる）。
 *
 * 解散前の内閣布陣の補正（cabinetFactors / 閣僚本人の選挙区補正）:
 *   大臣ポストは兼任可能で、史実内閣は28ポストを19人が兼任する形で表す。
 *   補正計算では兼任者をポスト数ではなく1人として数える（平均能力値・
 *   政党別閣僚数とも「人」ベース）。
 *   政党への補正 = 1 + 0.0035 × (自党閣僚の平均能力値 − 基準能力値)
 *     × √(自党閣僚数（人数）÷ 史実閣僚総数19人)。閣僚を総入れ替えしても
 *     補正は概ね ±20% の範囲に収まる。
 *   基準能力値は、史実内閣に閣僚がいた政党はその政党の史実閣僚の平均能力値、
 *   いなかった政党は史実内閣全体の平均能力値。
 *   閣僚本人の選挙区補正 = (1 + 0.0008×(能力値−50)) を、史実閣僚については
 *   史実時点の同係数で割る。したがってデフォルトの史実内閣（麻生内閣、
 *   解散時点の布陣）では全補正がちょうど 1.0 になり史実再現を壊さず、
 *   布陣を変更した分だけ結果が動く。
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

  // 首班指名のデフォルト投票先（連立相手は連立の首相候補を指名する）。
  // 2009年は民主党・社民党・国民新党の連立で、社民・国民新とも鳩山由紀夫を指名した。
  // 以前は各党とも自党候補がデフォルトだったため、連立相手が組閣母体に入らなかった。
  var PM_COALITION_DEFAULTS = { sdp: "鳩山由紀夫", pnp: "鳩山由紀夫" };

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

  // 閣僚エントリの人物キー。衆参719人の氏名に重複はないため氏名を主キーとし、
  // 氏名がない場合は候補者ID・参院IDで識別する。空席は null。
  function ministerKey(entry) {
    if (!entry) return null;
    var name = entry.name || entry.member;
    if (name) return "name:" + name;
    if (entry.candidateId) return "candidate:" + entry.candidateId;
    if (entry.senateId) return "senate:" + entry.senateId;
    return null;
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

  // ---- 能力値（平均100・標準偏差15のIQ類似尺度）----
  var ABILITY_CALIBRATION = { meanRaw: 21.534770514603746, sdRaw: 7.465836025662429 };

  function careerTier(career) {
    var c = career || "";
    if (/(首相|総理)/.test(c)) return 14;
    if (/(大臣|長官)/.test(c)) return 10;
    if (/(委員長|党代表|代表・|幹事長|政調会長)/.test(c)) return 7;
    if (/(副大臣|政務官|知事|市長|教授)/.test(c)) return 5;
    if (/秘書/.test(c)) return 1;
    return 0;
  }

  // 経験スコア。input: {status, houseWins, localExperience, recommendation,
  //   career, house:"house"|"senate", termEndYear, incumbent}
  function rawAbilityScore(input) {
    input = input || {};
    var score;
    if (input.house === "senate") {
      var sWins = typeof input.senateWins === "number" ? input.senateWins
        : typeof input.houseWins === "number" ? input.houseWins : 1;
      score = 10 + Math.min(sWins, 12) * 1.6;
    } else {
      score = input.status === "前" || input.incumbent ? 10
        : input.status === "元" ? 6 : 0;
      var wins = typeof input.houseWins === "number" ? input.houseWins
        : input.incumbent ? 5 : 0; // 不出馬現職は現職平均の当選5回で代替
      score += Math.min(wins, 12) * 1.6;
    }
    var local = input.localExperience ? input.localExperience.length : 0;
    score += Math.min(local, 3) * 1.5;
    if (input.recommendation) score += 1;
    score += careerTier(input.career);
    return score;
  }

  function abilityFromRaw(raw) {
    return 100 + 15 * (raw - ABILITY_CALIBRATION.meanRaw) / ABILITY_CALIBRATION.sdRaw;
  }

  // 候補者プロフィールから能力値を算出する
  function candidateAbility(profile) {
    if (!profile) return abilityFromRaw(rawAbilityScore({}));
    return abilityFromRaw(rawAbilityScore(profile));
  }

  // 解散前衆院議員・参院議員の能力値。member はデータの議員レコード、
  // profile は候補者プロフィール（あれば）。
  function memberAbility(member, profile, house) {
    if (house === "senate") {
      return abilityFromRaw(rawAbilityScore({
        house: "senate",
        senateWins: profile && typeof profile.senateWins === "number"
          ? profile.senateWins : undefined,
        localExperience: profile && profile.localExperience,
        recommendation: profile && profile.recommendation,
        career: profile && profile.career
      }));
    }
    if (profile) return candidateAbility(profile);
    return abilityFromRaw(rawAbilityScore({ incumbent: true }));
  }

  // 閣僚の能力値。entry は {name, group, candidateId?, houseWins?, career?,
  //   status?, house?, termEndYear?, localExperience?, ability?}
  function ministerAbility(entry, profiles, senateProfiles) {
    if (!entry) return 100;
    if (typeof entry.ability === "number") return entry.ability;
    if (entry.senateId && senateProfiles && senateProfiles[entry.senateId]) {
      return memberAbility({ id: entry.senateId },
        senateProfiles[entry.senateId], "senate");
    }
    var p = (entry.candidateId && profiles && profiles[entry.candidateId]) || null;
    if (p && !entry.house && typeof entry.houseWins !== "number" && !entry.career) {
      return candidateAbility(p);
    }
    return abilityFromRaw(rawAbilityScore({
      status: entry.status || (p && p.status),
      houseWins: typeof entry.houseWins === "number" ? entry.houseWins
        : p && typeof p.houseWins === "number" ? p.houseWins : undefined,
      localExperience: entry.localExperience || (p && p.localExperience),
      recommendation: p && p.recommendation,
      career: entry.career || (p && p.career),
      house: entry.house, senateWins: entry.senateWins
    }));
  }

  // 内閣布陣から政党別補正係数を算出する。史実内閣では全政党 1.0 になる。
  // 兼任者はポスト数ではなく1人として数える（平均能力値・閣僚数とも人数ベース）。
  function cabinetFactors(lineup, profiles, senateProfiles) {
    var histByGroup = {}, histSum = 0;
    var histMinisters = uniqueMinisters(HISTORICAL_CABINET);
    histMinisters.forEach(function (e) {
      var a = ministerAbility(e, profiles, senateProfiles);
      histSum += a;
      (histByGroup[e.group] = histByGroup[e.group] || []).push(a);
    });
    var reference = histSum / histMinisters.length;
    var baseline = {};
    DISPLAY_GROUPS.forEach(function (g) {
      var arr = histByGroup[g.id];
      baseline[g.id] = arr ? arr.reduce(function (x, y) { return x + y; }, 0) / arr.length
                           : reference;
    });
    var deviation = {}, counts = {};
    DISPLAY_GROUPS.forEach(function (g) { deviation[g.id] = 0; counts[g.id] = 0; });
    uniqueMinisters(lineup).forEach(function (e) {
      if (!e || !e.name) return;
      var g = e.group || "ind";
      if (typeof deviation[g] !== "number") { deviation[g] = 0; counts[g] = 0; }
      deviation[g] += ministerAbility(e, profiles, senateProfiles) - (baseline[g] || reference);
      counts[g]++;
    });
    var factors = {};
    DISPLAY_GROUPS.forEach(function (g) {
      var n = counts[g.id] || 0;
      factors[g.id] = n === 0 ? 1
        : 1 + 0.0035 * (deviation[g.id] / n) * Math.sqrt(n / HISTORICAL_MINISTER_COUNT);
    });
    return { factors: factors, baseline: baseline, reference: reference,
             deviation: deviation, counts: counts };
  }

  // 閣僚本人の選挙区補正。史実閣僚が史実どおり在任していれば 1.0。
  function ministerDistrictFactors(lineup, profiles, senateProfiles) {
    var hist = {};
    uniqueMinisters(HISTORICAL_CABINET).forEach(function (e) {
      if (e.candidateId) hist[e.candidateId] = 1 + 0.0005 * (ministerAbility(e, profiles, senateProfiles) - 100);
    });
    var current = {};
    uniqueMinisters(lineup).forEach(function (e) {
      if (e && e.candidateId)
        current[e.candidateId] = 1 + 0.0005 * (ministerAbility(e, profiles, senateProfiles) - 100);
    });
    var out = {};
    Object.keys(hist).forEach(function (id) { out[id] = (current[id] || 1) / hist[id]; });
    Object.keys(current).forEach(function (id) {
      if (!(id in out)) out[id] = current[id];
    });
    return out;
  }

  /**
   * 首班指名選挙の計算。
   * houseTally / senateTally: {groupId: 議席数}
   * votes: {groupId: 投票先候補者名}（第1回投票）
   * runoffVotes: {groupId: 投票先候補者名}（決選投票。省略時は第1回と同じで、
   *   脱落候補へ投票した政党は棄権として扱う）
   * 過半数は衆議院241・参議院121（定数242・欠員1で実数241）。過半数に届かなければ上位2名の決選投票で
   * 相対多数により決める。両院で結果が異なれば憲法の規定により衆議院の議決が優先する。
   * 戻り値: {house: {round1, runoff, winner, decisiveRound},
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
    function runHouse(tally, majority) {
      var round1 = count(tally, votes, null);
      var breakdown1 = breakdown(tally, votes, null);
      var ranked = topTwo(round1);
      if (ranked.length && round1[ranked[0]] >= majority) {
        return { round1: round1, runoff: null, breakdown1: breakdown1,
                 runoffBreakdown: null, winner: ranked[0], decisiveRound: 1 };
      }
      if (ranked.length < 2) {
        return { round1: round1, runoff: null, breakdown1: breakdown1,
                 runoffBreakdown: null, winner: ranked[0] || null, decisiveRound: 1 };
      }
      var runoffMap = {};
      Object.keys(tally || {}).forEach(function (g) {
        runoffMap[g] = (runoffVotes && runoffVotes[g]) || (votes && votes[g]);
      });
      var runoff = count(tally, runoffMap, ranked);
      var winner = (runoff[ranked[0]] || 0) >= (runoff[ranked[1]] || 0) ? ranked[0] : ranked[1];
      return { round1: round1, runoff: runoff, breakdown1: breakdown1,
               runoffBreakdown: breakdown(tally, runoffMap, ranked),
               winner: winner, decisiveRound: 2, finalists: ranked };
    }
    var house = runHouse(houseTally, 241);
    var senate = runHouse(senateTally, 121);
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
   *   withdrawn: {candidateId: true}      // 小選挙区の不出馬（全政党分）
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
   *   cabinetLineup: [{post,name,group,candidateId?,...}] // 解散前の内閣布陣
   *                                        // 1ポスト1行。同一人物の複数行は兼任で、
   *                                        // 補正計算では1人として数える。
   *                                        // 省略時は史実内閣（補正なしと等価）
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
    var profiles = data.profiles || {};
    var cabinetLineup = state.cabinetLineup || HISTORICAL_CABINET;
    var cabFactors = cabinetFactors(cabinetLineup, profiles, data.senateProfiles).factors;
    var ministerFactors = ministerDistrictFactors(cabinetLineup, profiles, data.senateProfiles);

    function factor(party) {
      var g = PARTY_TO_GROUP[party] || "shoha";
      var f = typeof factors[g] === "number" ? factors[g] : 1.0;
      return f * (typeof cabFactors[g] === "number" ? cabFactors[g] : 1.0);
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

    // 小選挙区の予測得票率と勝者
    var districtResults = [];
    var candResult = {}; // id -> {share, districtId, won, sekihairitsu}
    data.constituencies.forEach(function (d) {
      var rows = (districtCands[d.districtId] || []).map(function (c) {
        var base = partyBase[d.districtId][c.party];
        if (typeof base !== "number") {
          var blk = blockById[d.proportionalBlock];
          base = blk && blk.baseShares[c.party] ? blk.baseShares[c.party] : 1.0;
        }
        var share = base * correction(c, profiles[c.id]) * factor(c.party) *
          (typeof ministerFactors[c.id] === "number" ? ministerFactors[c.id] : 1.0);
        return { candidate: c, share: share };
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
        partyVotes[party] = share * factor(party);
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
      tally: tally,
      cabinetFactors: cabFactors
    };
  }

  var api = {
    DISPLAY_GROUPS: DISPLAY_GROUPS,
    PARTY_TO_GROUP: PARTY_TO_GROUP,
    HISTORICAL_CABINET: HISTORICAL_CABINET,
    HISTORICAL_MINISTER_COUNT: HISTORICAL_MINISTER_COUNT,
    ministerKey: ministerKey,
    uniqueMinisters: uniqueMinisters,
    splitCabinetPost: splitCabinetPost,
    expandCabinetPosts: expandCabinetPosts,
    cabinetPostRank: cabinetPostRank,
    sortCabinetPosts: sortCabinetPosts,
    FORMATION_DEFAULT_POSTS: FORMATION_DEFAULT_POSTS,
    formationDefaultCabinet: formationDefaultCabinet,
    correction: correction,
    ABILITY_CALIBRATION: ABILITY_CALIBRATION,
    rawAbilityScore: rawAbilityScore,
    abilityFromRaw: abilityFromRaw,
    candidateAbility: candidateAbility,
    memberAbility: memberAbility,
    ministerAbility: ministerAbility,
    cabinetFactors: cabinetFactors,
    ministerDistrictFactors: ministerDistrictFactors,
    pmElection: pmElection,
    PM_COALITION_DEFAULTS: PM_COALITION_DEFAULTS,
    simulate: simulate
  };
  global.SimEngine = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
