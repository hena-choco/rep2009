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
  // lineup: [{post, name|member, group?}]（兼任者は1人として数える）
  // peopleByName: {氏名: {age, house:"衆"|"参", female, cabinetExperience, group}}
  //   age / female / cabinetExperience が判定できない人は null/undefined とし、
  //   その項目の集計対象から除く（known* に判定可能人数を返す）。
  function cabinetSummary(lineup, peopleByName) {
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
      var person = (peopleByName && peopleByName[name]) || {};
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
    var profiles = data.profiles || {};
    // 内閣布陣（state.cabinetLineup）は選挙結果に影響しない。
    // 旧形式設定に残っていても無視する。

    function factor(party) {
      var g = PARTY_TO_GROUP[party] || "shoha";
      return typeof factors[g] === "number" ? factors[g] : 1.0;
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
        var share = base * correction(c, profiles[c.id]) * factor(c.party);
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
      tally: tally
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
    TRAIT_DEFS: TRAIT_DEFS,
    TRAIT_LABEL: TRAIT_LABEL,
    extractTraits: extractTraits,
    POLICY_QUESTIONS_2009: POLICY_QUESTIONS_2009,
    cabinetSummary: cabinetSummary,
    pmElection: pmElection,
    PM_COALITION_DEFAULTS: PM_COALITION_DEFAULTS,
    simulate: simulate
  };
  global.SimEngine = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
