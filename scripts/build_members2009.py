#!/usr/bin/env python3
"""2009年7月21日解散時点の衆参議員リストと参院プロフィールを生成する。

出典:
- 衆院: 政治データベース「第44回衆議院議員総選挙の当選者」
  https://seiji-db.jp/elections/shugiin/44/ （総務省「選挙関連資料」の加工、
  公共データ利用規約第1.0版）を転記した原料
  ~/workspace/2009-election-game/work/house2005-winners-raw.txt に、
  補欠選挙・比例繰上当選・欠員・党籍/会派異動を反映。
  会派別人数の検証基準は Wikipedia「第171回国会」(CC BY-SA)。
- 参院2013年改選組: 2012年版 senateMembers2012.json の termEndYear=2013 分を基礎に
  2009年7月以降の繰上当選4件を差し戻し、2009年時点の政党・会派に読み替え。
- 参院2010年改選組: 第20回参議院議員通常選挙（2004年）当選者に
  補欠選挙・繰上・辞職・党籍異動を反映。会派別人数は参議院公式
  「第171回国会（常会）会派別所属議員数一覧」最終日（2009-07-21）で検証。
- 参院プロフィール: 朝日新聞2007参院選（2012年版から流用+差分4人）、
  朝日新聞2004参院選候補者一覧、朝日新聞2010参院選（2012年版経由の補完）。
"""
import collections
import json
import pathlib

HOME = pathlib.Path.home()
WORK = HOME / "workspace/2009-election-game/work"
DATA09 = HOME / "workspace/codex-rep2009-complete/data"
DATA12 = HOME / "workspace/codex-rep2012-complete/data"

PARTY = {"L": "自由民主党", "D": "民主党", "K": "公明党", "C": "日本共産党",
         "S": "社会民主党", "P": "国民新党", "I": "無所属",
         "G": "新党大地", "N": "新党日本"}

# 都道府県 -> 比例ブロック
BLOCK = {}
for pref in "北海道".split():
    BLOCK[pref] = "北海道ブロック"
for pref in "青森 岩手 宮城 秋田 山形 福島".split():
    BLOCK[pref] = "東北ブロック"
for pref in "茨城 栃木 群馬 埼玉 千葉".split():
    BLOCK[pref] = "北関東ブロック"
for pref in "神奈川 山梨 長野".split():
    BLOCK[pref] = "南関東ブロック"
BLOCK["東京"] = "東京ブロック"
for pref in "新潟 富山 石川 福井".split():
    BLOCK[pref] = "北陸信越ブロック"
for pref in "岐阜 静岡 愛知 三重".split():
    BLOCK[pref] = "東海ブロック"
for pref in "滋賀 京都 大阪 兵庫 奈良 和歌山".split():
    BLOCK[pref] = "近畿ブロック"
for pref in "鳥取 島根 岡山 広島 山口".split():
    BLOCK[pref] = "中国ブロック"
for pref in "徳島 香川 愛媛 高知".split():
    BLOCK[pref] = "四国ブロック"
for pref in "福岡 佐賀 長崎 熊本 大分 宮崎 鹿児島 沖縄".split():
    BLOCK[pref] = "九州ブロック"

# 女性議員（ピッカーの属性フィルタ・内閣構成サマリー用）。
# 選挙パネルCSV（hr96-26.csv）の gender 欄と氏名確認による。
# 解散前衆院44人（2009年5月時点の公式集計44人と一致）・参院43人。
FEMALE_HOUSE = set("""仲野博子 森山眞弓 小渕優子 土屋品子 山中燁子 小池百合子 松島みどり 西村智奈美 菊田真紀子 田中眞紀子 稲田朋美 野田聖子 上川陽子
片山さつき 川条志嘉 渡嘉敷奈緒美 岡下信子 高市早苗 西川京子 丸谷佳織 飯島夕雁 高橋千鶴子 郡和子 田名部匡代 小宮山泰子 永岡桂子
古屋範子 阿部知子 高木美智代 小宮山洋子 猪口邦子 藤野真紀子 佐藤ゆかり 池坊保子 石井郁子 辻元清美 近藤三津枝 井脇ノブ子 井沢京子
阿部俊子 西本勝子 広津素子 太田和美 高井美穂""".split())
FEMALE_SENATE = set("""島田智哉子 広中和歌子 蓮舫 千葉景子 林久美子 島尻安伊子 円より子 下田敦子 神取忍 山谷えり子 南野知恵子 浜四津敏子 浮島とも子
鰐淵洋子 福島瑞穂 大河原雅子 岡崎トミ子 植松恵美子 牧山弘恵 金子恵美 吉川沙織 大石尚子 相原久美子 神本美恵子 丸川珠代 森雅子
中山恭子 山東昭子 川口順子 有村治子 橋本聖子 石井みどり 松あきら 山本香苗 姫井由美子 森裕子 青木愛 紙智子 亀井亜紀子 舟山康江
行田邦子 谷岡郁子 糸数慶子""".split())

# 2009年総選挙 引退・不出馬27人（Wikipedia「第45回衆議院議員総選挙」）
RETIRE = set("""津島雄二 遠藤武彦 森山眞弓 大野松茂 臼井日出男 鈴木恒夫 小泉純一郎
河野洋平 小杉隆 木村隆秀 岩永峯一 小野晋也 玉澤徳一郎 佐藤剛男 猪口邦子
清水清一朗 杉村太蔵 瓦力 萩山教嚴 仲村正治 佐藤錬 丸谷佳織 金田誠一
岩國哲人 石井郁子 野呂田芳成 前田雄吉""".split())


def build_house():
    members = {}  # name -> dict
    order = []
    for line in (WORK / "house2005-winners-raw.txt").read_text().splitlines():
        if line.startswith("#") or ":" not in line:
            continue
        head, rest = line.split(":", 1)
        items = [(it[:-1], PARTY[it[-1]]) for it in rest.split()]
        if head.startswith("比例"):
            block = head[2:] + "ブロック"
            for name, party in items:
                members[name] = dict(name=name, party=party, electionType="pr",
                                     constituency=None, proportionalBlock=block)
                order.append(name)
        else:
            pref = head.rstrip("続")
            start = 12 if head.endswith("続") else 1  # 愛知続は12区から
            for i, (name, party) in enumerate(items, start):
                members[name] = dict(
                    name=name, party=party, electionType="smd",
                    constituency=f"{pref}第{i}区", proportionalBlock=BLOCK[pref])
                order.append(name)
    assert len(members) == 480, len(members)

    # 2005年当選後に離職した議員を除去
    removed = {
        # 小選挙区補欠選挙で交代
        "松本和巳": "2006年辞職、千葉7区補選で太田和美当選",
        "亀井善之": "2006年死去、神奈川16区補選で亀井善太郎当選",
        "西田猛": "2006年死去、大阪9区補選で原田憲治当選",
        "達増拓也": "2007年岩手県知事選立候補で自動失職、岩手1区補選で階猛当選",
        "松岡利勝": "2007年死去、熊本3区補選で坂本哲志当選",
        "福田良彦": "2008年辞職（岩国市長選）、山口2区補選で平岡秀夫当選",
        # 比例繰上当選で交代
        "五島正規": "2005年辞職、高井美穂が比例四国で繰上当選",
        "永田寿康": "2006年辞職、池田元久が比例南関東で繰上当選",
        "北橋健治": "2006年辞職（北九州市長選）、楠田大蔵が比例九州で繰上当選",
        "荒井聰": "2007年辞職（北海道知事選）、石川知裕が比例北海道で繰上当選",
        "長浜博行": "2007年退職（参院選立候補）、藤井裕久が比例南関東で繰上当選",
        "中森福代": "2009年辞職（さいたま市長選）、大高松男が比例北関東で繰上当選",
        "鍵田忠兵衛": "2009年辞職（奈良市長選）、泉原保二が比例近畿で繰上当選",
        # 欠員（補選なし）
        "保坂武": "2008-09-21甲斐市長選告示で自動失職。山梨3区は欠員",
        "河村たかし": "2009-04-07辞職（名古屋市長選）。愛知1区は欠員",
    }
    for name in removed:
        del members[name]
        order.remove(name)

    # 補欠選挙当選者・繰上当選者を追加（平岡秀夫は比例から小選挙区へ移動）
    members["平岡秀夫"].update(electionType="smd", constituency="山口第2区",
                               proportionalBlock="中国ブロック")
    added = [
        ("太田和美", "民主党", "smd", "千葉第7区", "北関東ブロック", "2006年千葉7区補欠選挙当選"),
        ("亀井善太郎", "自由民主党", "smd", "神奈川第16区", "南関東ブロック", "2006年神奈川16区補欠選挙当選"),
        ("原田憲治", "自由民主党", "smd", "大阪第9区", "近畿ブロック", "2006年大阪9区補欠選挙当選"),
        ("階猛", "民主党", "smd", "岩手第1区", "東北ブロック", "2007年岩手1区補欠選挙当選"),
        ("坂本哲志", "自由民主党", "smd", "熊本第3区", "九州ブロック",
         "2007年熊本3区補欠選挙に無所属で当選、後に自民党入党"),
        ("高井美穂", "民主党", "pr", None, "四国ブロック", "2005年比例四国ブロック繰上当選"),
        ("池田元久", "民主党", "pr", None, "南関東ブロック", "2006年比例南関東ブロック繰上当選"),
        ("楠田大蔵", "民主党", "pr", None, "九州ブロック", "2006年比例九州ブロック繰上当選"),
        ("石川知裕", "民主党", "pr", None, "北海道ブロック", "2007年比例北海道ブロック繰上当選"),
        ("藤井裕久", "民主党", "pr", None, "南関東ブロック", "2007年比例南関東ブロック繰上当選"),
        ("和田隆志", "民主党", "pr", None, "中国ブロック",
         "2008年比例中国ブロック繰上当選（平岡秀夫の山口2区補選立候補による）"),
        ("大高松男", "自由民主党", "pr", None, "北関東ブロック", "2009年比例北関東ブロック繰上当選"),
        ("泉原保二", "自由民主党", "pr", None, "近畿ブロック", "2009年比例近畿ブロック繰上当選"),
    ]
    notes = {"平岡秀夫": "2005年比例中国ブロック当選、2008年山口2区補欠選挙で当選"}
    for name, party, etype, const, block, note in added:
        members[name] = dict(name=name, party=party, electionType=etype,
                             constituency=const, proportionalBlock=block)
        order.append(name)
        notes[name] = note

    # 解散時点の党籍・会派
    CAUCUS = {"自由民主党": "自由民主党", "民主党": "民主党・無所属クラブ",
              "公明党": "公明党", "日本共産党": "日本共産党",
              "社会民主党": "社会民主党・市民連合",
              "国民新党": "国民新党・大地・無所属の会",
              "新党大地": "国民新党・大地・無所属の会"}
    # 郵政造反組の自民復党（保坂武は欠員のため除く10人）と徳田毅の自民入党
    for name in "堀内光雄 野田聖子 古屋圭司 山口俊一 武田良太 今村雅弘 保利耕輔 江藤拓 古川禎久 森山裕 徳田毅".split():
        members[name]["party"] = "自由民主党"
    members["下地幹郎"]["party"] = "国民新党"  # 2005年無所属当選後に入党
    party_override = {
        "田中眞紀子": ("無所属", "民主党・無所属クラブ", "無所属だが民主党・無所属クラブ会派"),
        "野呂田芳成": ("無所属", "国民新党・大地・無所属の会", "無所属だが国民新党・大地・無所属の会会派"),
        "河野洋平": ("自由民主党", "無所属", "衆議院議長のため会派は無所属"),
        "横路孝弘": ("民主党", "無所属", "衆議院副議長のため会派は無所属"),
        "渡辺喜美": ("無所属", "無所属", "2009年1月自民党離党（みんなの党結党は解散後）"),
        "山内康一": ("無所属", "無所属", "2009-07-21自民党離党届提出（みんなの党結党は解散後）"),
        "平沼赳夫": ("無所属", "無所属", None),
        "江田憲司": ("無所属", "無所属", None),
        "前田雄吉": ("無所属", "無所属", "2008年10月民主党離党"),
        "滝実": ("無所属", "無所属", "2005年新党日本で当選、2007年離党。民主党入党は解散後"),
        "中村喜四郎": ("改革クラブ", "無所属", None),
        "西村真悟": ("改革クラブ", "自由民主党",
                     "2005年民主党で当選、除籍後に改革クラブ。自由民主党との統一会派"),
    }
    for name, (party, caucus, note) in party_override.items():
        members[name]["party"] = party
        members[name]["caucus"] = caucus
        if note:
            notes[name] = note
    for m in members.values():
        if "caucus" not in m:
            m["caucus"] = CAUCUS[m["party"]]

    # 2009年候補者データとの照合
    cons = json.loads((DATA09 / "constituencies2009.json").read_text())
    cand = {}
    for d in cons:
        for c in d["candidates"]:
            cand.setdefault(c["name"], []).append(c)
    pr = json.loads((DATA09 / "proportionalLists2009.json").read_text())
    pr_cand = {}
    for parties in pr.values():
        for entries in parties.values():
            for e in entries:
                pr_cand.setdefault(e["name"], e)


    # 2009年候補者データの届出・戸籍名との表記差
    ALIAS = {"笹川尭": "笹川堯", "新井悦二": "新井悅二", "保坂展人": "保阪展人",
             "松島みどり": "馬場みどり", "田中和徳": "田中和德", "桜井郁三": "櫻井郁三",
             "西村智奈美": "本多智奈美", "吉田六左ェ門": "吉田六左エ門",
             "高鳥修一": "髙鳥修一", "佐々木龍三": "笹木龍三", "小沢鋭仁": "小澤鋭仁",
             "下条みつ": "下條光康", "斉藤斗志二": "齊藤斗志二", "倉田雅人": "倉田雅年",
             "井沢京子": "井澤京子", "高市早苗": "山本早苗", "宮澤洋一": "宮沢洋一",
             "渡辺具能": "渡邉具能", "広津素子": "平林素子", "谷川弥一": "谷川彌一",
             "川内博史": "川内博", "横光克彦": "武藤勝彦", "並木正芳": "並木まさよし",
             "若宮健嗣": "若宮けんじ", "野田毅": "野田たけし", "高橋千鶴子": "高橋ちづ子"}
    out = []
    for name in order:
        m = members[name]
        ran = name not in RETIRE
        cid = cname = cparty = None
        if ran:
            hits = cand.get(ALIAS.get(name, name)) or []
            hit = next((c for c in hits if c["status"] == "前"), hits[0] if hits else None)
            if hit:
                cid, cname, cparty = hit["id"], hit["name"], hit["partyName"]
            elif ALIAS.get(name, name) in pr_cand and pr_cand[ALIAS.get(name, name)].get("candidateId"):
                cid = pr_cand[ALIAS.get(name, name)]["candidateId"]
                cname = ALIAS.get(name, name)
        out.append({
            "name": name, "party": m["party"], "caucus": m["caucus"],
            "electionType": m["electionType"], "constituency": m["constituency"],
            "proportionalBlock": m["proportionalBlock"],
            "dualConstituencyAsListed": None,
            "ranIn2009": ran, "candidateId2009": cid,
            "candidateName2009": cname, "candidateParty2009": cparty,
            "matchNote": f"2009年候補者データでは「{ALIAS[name]}」表記" if name in ALIAS and cid else None, "note": notes.get(name),
        })
    return out

# ---------------- 参議院 ----------------
GROUP_DPJ = "民主党・新緑風会・国民新・日本"
GROUP_SDP = "社会民主党・護憲連合"
PARTY_CODE = {"民主党": "dpj", "自由民主党": "ldp", "公明党": "komei",
              "日本共産党": "jcp", "社会民主党": "sdp", "国民新党": "pnp",
              "無所属": "ind", "改革クラブ": "kaikakuClub",
              "新党日本": "nippon", "沖縄社会大衆党": "okinawa-shadai"}


def senate_entry(name, party, group, constituency, prefecture, ctype, term_end, note=""):
    return {"name": name, "group": group, "party": party,
            "partyCode": PARTY_CODE[party], "constituency": constituency,
            "prefecture": prefecture, "constituencyType": ctype,
            "termEndYear": term_end,
            "termEndDate": "2010-07-25" if term_end == 2010 else "2013-07-28",
            "note": note}


def build_senate_2013():
    """2007年当選組（2013年改選）。2012年版データを2009年7月時点に差し戻す。"""
    sm12 = json.loads((DATA12 / "senateMembers2012.json").read_text())
    base = [x for x in sm12 if x["termEndYear"] == 2013]
    # 2009年7月以降の繰上当選者を、失職・死去した前任者に戻す
    replace = {
        "広野允士": "青木愛",    # 青木の衆院選立候補失職で2009-08-22繰上
        "平山誠": "田中康夫",    # 田中の衆院選立候補失職で2009-08-31繰上
        "はたともこ": "西岡武夫",  # 西岡死去で2011-11-10繰上
        "玉置一弥": "大石尚子",  # 大石辞職で2012-01-17繰上（大石は2007-12-28繰上当選）
    }
    # 2009年時点の政党（2012年時点からの読み替え）
    party09 = {}
    for n in "中村哲治 佐藤公治 友近聡朗 外山斎 姫井由美子 平山幸司 森裕子 藤原良信 水戸将史 横峯良郎 平田健二 米長晴信".split():
        party09[n] = "民主党"  # 国民の生活が第一/日本維新の会/無所属は後年の異動
    for n in "藤井孝男 中山恭子 舛添要一 長谷川大紋 尾辻秀久".split():
        party09[n] = "自由民主党"  # たちあがれ日本/新党改革/無所属は後年の異動
    party09.update({"青木愛": "民主党", "西岡武夫": "民主党", "大石尚子": "民主党",
                    "田中康夫": "新党日本", "大江康弘": "改革クラブ", "川田龍平": "無所属"})
    # 会派の例外（既定は政党から決める）
    group09 = {"山東昭子": "無所属", "川田龍平": "無所属", "糸数慶子": "無所属",
               "大江康弘": "改革クラブ"}
    for n in "亀井亜紀子 舟山康江 行田邦子 谷岡郁子 田中康夫 森田高 自見庄三郎".split():
        group09[n] = GROUP_DPJ  # 無所属/新党日本/国民新党だが民主系会派
    note09 = {"山東昭子": "参議院副議長のため各派に属しない議員",
              "川田龍平": "各派に属しない議員（みんなの党入党は2010年）",
              "糸数慶子": "沖縄社会大衆党。各派に属しない議員",
              "大石尚子": "2007-12-28繰上当選（山本孝史死去による）",
              "草川昭三": "2008-09-12繰上当選（遠山清彦辞職による）"}
    default_group = {"民主党": GROUP_DPJ, "自由民主党": "自由民主党",
                     "公明党": "公明党", "日本共産党": "日本共産党",
                     "社会民主党": GROUP_SDP, "国民新党": GROUP_DPJ,
                     "無所属": GROUP_DPJ}
    out = []
    for x in base:
        name = replace.get(x["name"], x["name"])
        party = party09.get(name, x["party"])
        group = group09[name] if name in group09 else default_group[party]
        out.append(senate_entry(name, party, group, x["constituency"],
                                x["prefecture"], x["constituencyType"], 2013,
                                note09.get(name, "")))
    return out


# 2004年当選組（2010年改選）選挙区当選者: 都道府県: 氏名+当選時党派コード
SENATE_2004_DISTRICT = """
北海道: 中川義雄L 峰崎直樹D
青森: 田名部匡省D
岩手: 主濱了D
宮城: 市川一朗L 桜井充D
秋田: 鈴木陽悦I
山形: 岸宏一L
福島: 岩城光英L 佐藤雄平D
茨城: 岡田広L 郡司彰D
栃木: 矢野哲朗L 簗瀬進D
群馬: 中曽根弘文L 富岡由紀夫D
埼玉: 島田智哉子D 関口昌一L 西田実仁K
千葉: 広中和歌子D 椎名一保L
東京: 中川雅治L 小川敏夫D 蓮舫D 沢雄二K
神奈川: 小泉昭男L 浅尾慶一郎D 千葉景子D
新潟: 近藤正道I 田中直紀L
富山: 河合常則L
石川: 岡田直樹L
福井: 山崎正昭L
山梨: 輿石東D
長野: 北澤俊美D 若林正俊L
岐阜: 松田岩夫L 山下八洲夫D
静岡: 坂本由紀子L 藤本祐司D
愛知: 浅野勝人L 佐藤泰介D 木俣佳丈D
三重: 芝博一D
滋賀: 林久美子D
京都: 福山哲郎D 二之湯智L
大阪: 尾立源幸D 山下栄一K 北川イッセイL
兵庫: 水岡俊一D 末松信介L
奈良: 前川清成D
和歌山: 鶴保庸介L
鳥取: 田村耕太郎L
島根: 青木幹雄L
岡山: 江田五月D
広島: 柳田稔D 亀井郁夫L
山口: 岸信夫L
徳島: 小池正勝L
香川: 山内俊夫L
愛媛: 山本順三L
高知: 広田一I
福岡: 大久保勉D 吉村剛太郎L
佐賀: 岩永浩美L
長崎: 犬塚直史D
熊本: 木村仁L
大分: 足立信也D
宮崎: 松下新平I
鹿児島: 野村哲郎L
沖縄: 糸数慶子I
"""
# 2004年比例当選者48人（当選時党派別。竹中平蔵は神取忍に交代済みとして記載）
SENATE_2004_PR = """
民主党: 小林正夫 加藤敏幸 内藤正光 家西悟 柳澤光美 大石正光 白眞勲 那谷屋正義 藤末健三 喜納昌吉 高嶋良充 津田弥太郎 工藤堅太郎 円より子 下田敦子 松岡徹 前田武志 直嶋正行 渡辺秀央
自由民主党: 神取忍 秋元司 長谷川憲正 西島英利 山谷えり子 中村博彦 荻原健司 加納時男 荒井広幸 水落敏栄 佐藤昭郎 南野知恵子 松村祥史 脇雅史 泉信也
公明党: 浜四津敏子 弘友和夫 谷合正明 風間昶 浮島とも子 浜田昌良 荒木清寛 鰐淵洋子
日本共産党: 市田忠義 小池晃 仁比聡平 大門実紀史
社会民主党: 福島瑞穂 渕上貞雄
"""


def build_senate_2010():
    out = []
    # 2009年7月時点の党籍・会派への読み替え
    override = {
        "亀井郁夫": ("国民新党", GROUP_DPJ, "2005年国民新党結党に参加"),
        "鈴木陽悦": ("無所属", GROUP_DPJ, "無所属だが民主系会派"),
        "広田一": ("無所属", GROUP_DPJ, "無所属だが民主系会派"),
        "近藤正道": ("社会民主党", GROUP_SDP, "2004年無所属当選後に社会民主党入党"),
        "松下新平": ("改革クラブ", "改革クラブ", "2008年改革クラブ結成に参加"),
        "田中直紀": ("無所属", "無所属", "2008年自民党離党。各派に属しない議員（民主党入党は2009年8月）"),
        "江田五月": ("民主党", "無所属", "参議院議長のため各派に属しない議員"),
        "渡辺秀央": ("改革クラブ", "改革クラブ", "2008年改革クラブ結成に参加"),
        "荒井広幸": ("改革クラブ", "改革クラブ", "2008年改革クラブ結成に参加"),
        "長谷川憲正": ("国民新党", GROUP_DPJ, "2005年自民党離党、国民新党結党に参加"),
        "神取忍": ("自由民主党", "自由民主党", "2006-10-04繰上当選（竹中平蔵辞職による）"),
    }
    default_group = {"民主党": GROUP_DPJ, "自由民主党": "自由民主党",
                     "公明党": "公明党", "日本共産党": "日本共産党",
                     "社会民主党": GROUP_SDP}
    for line in SENATE_2004_DISTRICT.strip().splitlines():
        pref, rest = line.split(":")
        pref = pref.strip()
        for it in rest.split():
            name, party = it[:-1], PARTY[it[-1]]
            if name in ("佐藤雄平", "糸数慶子", "坂本由紀子"):
                continue  # 佐藤/糸数は補選で交代、坂本辞職で欠員
            party, group, note = override.get(
                name, (party, default_group.get(party, GROUP_DPJ), ""))
            out.append(senate_entry(name, party, group, f"{pref}都道府県選挙区"
                                    .replace("都道府県", "県" if pref not in
                                             ("東京", "京都", "大阪", "北海道")
                                             else {"東京": "都", "京都": "府",
                                                   "大阪": "府", "北海道": ""}[pref]),
                                    pref + {"東京": "都", "京都": "府", "大阪": "府",
                                            "北海道": ""}.get(pref, "県"),
                                    "district", 2010, note))
    # 補欠選挙当選者
    out.append(senate_entry("増子輝彦", "民主党", GROUP_DPJ, "福島県選挙区",
                            "福島県", "district", 2010,
                            "2007年福島県選挙区補欠選挙当選（佐藤雄平辞職による）"))
    out.append(senate_entry("島尻安伊子", "自由民主党", "自由民主党", "沖縄県選挙区",
                            "沖縄県", "district", 2010,
                            "2007年沖縄県選挙区補欠選挙当選（糸数慶子退職による）。当選後自民党入党"))
    for line in SENATE_2004_PR.strip().splitlines():
        party, rest = line.split(":")
        for name in rest.split():
            p, group, note = override.get(
                name, (party.strip(), default_group[party.strip()], ""))
            out.append(senate_entry(name, p, group, "比例代表", None,
                                    "proportional", 2010, note))
    return out

# ---------------- 参院プロフィール ----------------
LOCAL_KEYWORDS = "市議 町議 村議 区議 県議 府議 都議 道議 市長 町長 村長 区長 知事 副知事".split()


def local_experience(career):
    if not career:
        return []
    return [k for k in LOCAL_KEYWORDS if k in career]


# 朝日2004参院選 選挙区候補者一覧（年齢・肩書・新現）: 氏名 年齢 肩書 新現
ASAHI2004_DISTRICT = """
中川義雄 66 党農水部会長 現
峰崎直樹 59 〈元〉党税調会長 現
田名部匡省 69 〈元〉農水相 現
主濱了 54 〈元〉県農水部次長 新
桜井充 48 医師 現
市川一朗 67 農水副大臣 現
鈴木陽悦 55 〈元〉キャスター 新
岸宏一 64 〈元〉総務政務官 現
岩城光英 54 〈元〉国交政務官 現
郡司彰 54 党県副代表 現
岡田広 57 〈元〉水戸市長 現
矢野哲朗 57 〈元〉外務副大臣 現
簗瀬進 54 〈元〉参院内閣委長 現
富岡由紀夫 40 〈元〉富士銀行員 新
中曽根弘文 58 〈元〉文相 現
島田智哉子 41 歯科医院長 新
関口昌一 51 歯科医院長 現
西田実仁 41 〈元〉経済誌編集者 新
椎名一保 52 〈元〉県議 現
広中和歌子 70 〈元〉環境庁長官 現
沢雄二 56 〈元〉テレビ局記者 新
小川敏夫 56 弁護士 現
蓮舫 36 報道キャスター 新
中川雅治 57 〈元〉環境事務次官 新
浅尾慶一郎 40 〈元〉興銀行員 現
千葉景子 56 弁護士 現
小泉昭男 58 〈元〉川崎市議長 新
近藤正道 57 〈元〉社民党県代表 新
田中直紀 64 〈元〉農水副大臣 現
河合常則 67 〈元〉県議会議長 新
岡田直樹 42 〈元〉県議 新
山崎正昭 62 官房副長官 現
輿石東 68 参院国交委員長 現
若林正俊 70 〈元〉財務副大臣 現
北澤俊美 66 〈元〉県議 現
山下八洲夫 61 〈元〉衆院議員 現
松田岩夫 67 〈元〉経産副大臣 現
藤本祐司 47 〈元〉UFJ研究員 新
佐藤泰介 60 〈元〉県教組委員長 現
木俣佳丈 39 〈元〉経団連職員 現
浅野勝人 66 〈元〉衆院議員 新
芝博一 54 〈元〉県議 新
林久美子 31 〈元〉テレビ局記者 新
二之湯智 59 〈元〉京都市議 新
福山哲郎 42 党府会長 現
北川イッセイ 61 〈元〉府議 新
山下栄一 56 〈元〉環境副大臣 現
尾立源幸 40 公認会計士 新
水岡俊一 48 〈元〉兵教組役員 新
末松信介 48 〈元〉県議 新
前川清成 41 弁護士 新
鶴保庸介 37 国土交通政務官 現
田村耕太郎 40 新聞社相談役 現
青木幹雄 70 党参院幹事長 現
江田五月 63 党副代表 現
柳田稔 49 基幹労連顧問 現
亀井郁夫 70 党県会長 現
岸信夫 45 〈元〉住友商事社員 新
小池正勝 52 〈元〉徳島市長 新
山内俊夫 57 党組織局次長 現
山本順三 49 〈元〉県議 新
広田一 35 〈元〉県議 新
吉村剛太郎 65 〈元〉国交副大臣 現
大久保勉 43 〈元〉米系証券社員 新
岩永浩美 62 参院農水委員長 現
犬塚直史 49 米ホテル会社長 新
木村仁 70 〈元〉消防庁長官 現
足立信也 47 〈元〉病院診療部長 新
松下新平 37 〈元〉県議 新
野村哲郎 60 〈元〉県農協理事 新
"""
# 朝日2004参院選 50音順一覧による比例候補者の新現
ASAHI2004_PR_STATUS = {}
for _names, _st in [
    ("小林正夫 加藤敏幸 家西悟 柳澤光美 大石正光 白眞勲 那谷屋正義 藤末健三 喜納昌吉 津田弥太郎 工藤堅太郎 下田敦子 松岡徹 前田武志", "新"),
    ("内藤正光 高嶋良充 円より子 直嶋正行 渡辺秀央", "現"),
    ("神取忍 秋元司 長谷川憲正 西島英利 山谷えり子 中村博彦 荻原健司 荒井広幸 水落敏栄 松村祥史", "新"),
    ("泉信也 加納時男 佐藤昭郎 南野知恵子 脇雅史", "現"),
    ("浮島とも子 谷合正明 浜田昌良 鰐淵洋子", "新"),
    ("浜四津敏子 弘友和夫 風間昶 荒木清寛", "現"),
    ("仁比聡平", "新"), ("市田忠義 小池晃 大門実紀史", "現"),
    ("福島瑞穂 渕上貞雄", "現"),
]:
    for _n in _names.split():
        ASAHI2004_PR_STATUS[_n] = _st

PARTY_SHORT = {"民主党": "民主", "自由民主党": "自民", "公明党": "公明",
               "日本共産党": "共産", "社会民主党": "社民", "国民新党": "国民",
               "無所属": "無所", "改革クラブ": "改革", "新党日本": "日本",
               "沖縄社会大衆党": "沖縄社大"}


def build_profiles(senate):
    prof12 = json.loads((DATA12 / "senateProfiles2012.json").read_text())
    by_name12 = {v["name"]: v for v in prof12.values()}
    district04 = {}
    for line in ASAHI2004_DISTRICT.strip().splitlines():
        name, age, career, status = line.split()
        district04[name] = (int(age), career, status)
    # 朝日2007参院選で確認した差分4人
    manual2007 = {
        "青木愛": dict(reading="あおきあい", ageAtElection=41, partyShortAtElection="民主",
                       constituencyText="比例区", statusAtElection="新", senateWins=1,
                       career="保育園理事〈元〉衆院議員・歌手", education="千葉大院",
                       birthplace="千葉県",
                       sourceUrl="https://www.asahi.com/senkyo2007/carta/C02002.html"),
        "田中康夫": dict(reading="たなかやすお", ageAtElection=51, partyShortAtElection="日本",
                         constituencyText="比例区", statusAtElection="新", senateWins=1,
                         career="党代表・作家〈元〉長野県知事", education="一橋大",
                         birthplace="東京都",
                         sourceUrl="https://www.asahi.com/senkyo2007/carta/C07002.html"),
        "西岡武夫": dict(reading="にしおかたけお", ageAtElection=71, partyShortAtElection="民主",
                         constituencyText="比例区", statusAtElection="前", senateWins=2,
                         career="党常任幹事〈元〉自民党総務会長・文相・長崎新聞常務",
                         education="早大", birthplace="長崎県",
                         sourceUrl="https://www.asahi.com/senkyo2007/carta/C02023.html"),
        "大石尚子": dict(reading="おおいしひさこ", ageAtElection=70, partyShortAtElection="民主",
                         constituencyText="比例区", statusAtElection="新", senateWins=1,
                         career="〈元〉衆院議員・民社党女性局長・神奈川県議",
                         education="横浜国大", birthplace="神奈川県",
                         sourceUrl="https://www.asahi.com/senkyo2007/carta/C02005.html",
                         note="2007年選挙では落選、2007-12-28繰上当選"),
    }
    out = {}
    for m in senate:
        name, sid = m["name"], m["id"]
        if m["termEndYear"] == 2013:
            if name in manual2007:
                p = dict(senateId=sid, name=name, electionYear=2007,
                         recommendation=None, policy=None,
                         source="朝日新聞2007参院選", note=None)
                p.update(manual2007[name])
            else:
                src = by_name12[name]
                assert src["electionYear"] == 2007, name
                p = dict(src)
                p["senateId"] = sid
                p["note"] = (src.get("note") or None)
            p["localExperience"] = local_experience(p.get("career"))
            out[sid] = p
            continue
        # 2010年改選組（2004年当選が基礎。補選・繰上は例外）
        p12 = by_name12.get(name)
        if name in ("増子輝彦", "島尻安伊子"):
            # 2007年補欠選挙当選。2010年プロフィールから逆算
            p = dict(senateId=sid, name=name, reading=p12["reading"],
                     ageAtElection=p12["ageAtElection"] - 3, electionYear=2007,
                     partyShortAtElection="民主" if name == "増子輝彦" else "無所",
                     recommendation=None,
                     constituencyText=p12["constituencyText"],
                     statusAtElection="新", senateWins=1,
                     career=p12["career"], education=p12["education"],
                     birthplace=p12["birthplace"],
                     localExperience=p12["localExperience"], policy=None,
                     source="朝日新聞2010参院選（2012年版経由）",
                     sourceUrl=p12["sourceUrl"],
                     note="2007年補欠選挙当選。年齢・当選回数は2010年時点から逆算")
            out[sid] = p
            continue
        if name == "神取忍":
            out[sid] = dict(
                senateId=sid, name=name, reading="かんどりしのぶ",
                ageAtElection=39, electionYear=2004, partyShortAtElection="自民",
                recommendation=None, constituencyText="比例区",
                statusAtElection="新", senateWins=1, career="女子プロレスラー",
                education=None, birthplace=None, localExperience=[], policy=None,
                source="朝日新聞2004参院選",
                sourceUrl="https://www.asahi.com/2004senkyo/kouho/search_aiueo.html",
                note="2004年選挙では落選、2006-10-04繰上当選")
            continue
        age = career = status = None
        if name in district04:
            age, career, status = district04[name]
        else:
            status = ASAHI2004_PR_STATUS.get(name)
        reading = education = birthplace = None
        # 2017年版プロフィール（朝日2013参院選）で読み・学歴のみ補完
        p17_path = HOME / "workspace/codex-rep2017-complete/data/senateProfiles2017.json"
        if p17_path.exists():
            by17 = {v["name"]: v for v in json.loads(p17_path.read_text()).values()}
            if name in by17:
                reading = (by17[name].get("reading") or "").replace(" ", "") or None
                education = by17[name].get("education")
        # 2012/2017年版衆院候補者プロフィールでも読み・学歴のみ補完
        # （朝日2004参院選の詳細ページ本文は画像のため取得できない）
        if reading is None or education is None:
            for cand_path in (
                HOME / "workspace/codex-rep2012-complete/data/candidateProfiles2012.json",
                HOME / "workspace/codex-rep2017-complete/data/candidateProfiles2017.json",
            ):
                if not cand_path.exists():
                    continue
                by_cand = {v["name"]: v
                           for v in json.loads(cand_path.read_text()).values()}
                src = by_cand.get(name)
                if src:
                    if reading is None:
                        reading = (src.get("reading") or "").replace(" ", "") or None
                    if education is None:
                        education = src.get("education")
                if reading is not None and education is not None:
                    break
        wins = 1 if status == "新" else None
        if p12 and p12["electionYear"] == 2010:
            reading = p12["reading"]
            education = p12["education"]
            birthplace = p12["birthplace"]
            if age is None:
                age = p12["ageAtElection"] - 6
            if career is None:
                career = p12["career"]
            if p12["senateWins"]:
                wins = p12["senateWins"] - 1
        const_text = (m["constituency"].replace("県選挙区", "選挙区")
                      .replace("都選挙区", "選挙区").replace("府選挙区", "選挙区")
                      if m["constituencyType"] == "district" else "比例区")
        # 当選時の党派略称（2009年時点の党籍と異なる場合）
        short = PARTY_SHORT[m["party"]]
        if name in ("亀井郁夫", "長谷川憲正", "荒井広幸"):
            short = "自民"
        elif name in ("渡辺秀央",):
            short = "民主"
        elif name in ("近藤正道", "松下新平", "鈴木陽悦", "広田一"):
            short = "無所"
        out[sid] = dict(
            senateId=sid, name=name, reading=reading, ageAtElection=age,
            electionYear=2004, partyShortAtElection=short, recommendation=None,
            constituencyText=const_text, statusAtElection=status,
            senateWins=wins, career=career, education=education,
            birthplace=birthplace, localExperience=local_experience(career),
            policy=None,
            source="朝日新聞2004参院選候補者一覧" +
                   ("＋朝日新聞2010参院選（2012年版経由）" if reading else ""),
            sourceUrl="https://www.asahi.com/2004senkyo/kouho/el_kouho_senkyoku.html"
                      if name in district04 else
                      "https://www.asahi.com/2004senkyo/kouho/search_aiueo.html",
            note=None if reading else "読み・学歴は朝日2004年詳細ページ本文が取得できず未収録")
    return out


def main():
    house = build_house()
    senate = build_senate_2010() + build_senate_2013()
    for i, m in enumerate(senate, 1):
        m2 = {"id": f"senate-{i:03d}"}
        m2.update(m)
        senate[i - 1] = m2
    profiles = build_profiles(senate)
    for m in house:
        m["female"] = m["name"] in FEMALE_HOUSE
    for m in senate:
        m["female"] = m["name"] in FEMALE_SENATE
    print("女性議員 衆院", sum(m["female"] for m in house),
          "参院", sum(m["female"] for m in senate))

    print("衆院", len(house), collections.Counter(m["caucus"] for m in house))
    print("衆院 ranIn2009", collections.Counter(m["ranIn2009"] for m in house),
          "candidateId未照合", [m["name"] for m in house
                                if m["ranIn2009"] and not m["candidateId2009"]])
    print("参院", len(senate))
    for year in (2010, 2013):
        sub = [m for m in senate if m["termEndYear"] == year]
        print(year, len(sub), collections.Counter(m["group"] for m in sub),
              collections.Counter(m["constituencyType"] for m in sub))
    print("参院会派計", collections.Counter(m["group"] for m in senate))
    for field in ("career", "education", "senateWins", "reading", "ageAtElection"):
        miss = [p["name"] for p in profiles.values() if not p.get(field)]
        print(f"プロフィール {field}: {len(profiles) - len(miss)}/{len(profiles)} 欠落{len(miss)}",
              " ".join(miss))

    DATA09.mkdir(parents=True, exist_ok=True)
    (DATA09 / "houseMembersPreDissolution2009.json").write_text(
        json.dumps(house, ensure_ascii=False, indent=1) + "\n")
    (DATA09 / "senateMembers2009.json").write_text(
        json.dumps(senate, ensure_ascii=False, indent=1) + "\n")
    (DATA09 / "senateProfiles2009.json").write_text(
        json.dumps(profiles, ensure_ascii=False, indent=1) + "\n")


if __name__ == "__main__":
    main()
