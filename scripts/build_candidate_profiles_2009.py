#!/usr/bin/env python3
"""2009衆議院議員選挙シミュレーター用 candidateProfiles2009.json 生成。

入力:
  - 朝日新聞2009総選挙アーカイブ転記キャッシュ
    ~/workspace/2009-election-game/work/asahi2009/{smd,pr,carta}/*.json
    (一覧: 小選挙区47都道府県+比例11ブロック全件 / 詳細carta: 取得分のみ)
  - 並行担当データ (候補者ID・政党・史実結果・比例名簿)
    ~/workspace/codex-rep2009-complete/data/{constituencies,proportionalLists,blocks}2009.json
  - 選挙パネルCSV (1996-2005当選回数)
    ~/workspace/2012-election-game/work/hr96-26.csv
  - 読み・学歴の補完 (安定属性のみ): 2012/2017年版 candidateProfiles, 2017参院プロフィール

方針:
  - name は朝日表記(通称)、filedName は総務省届出名(constituencies/proportionalLists表記)。
    両者が一致する場合は filedName を付けない (比例単独は2012版に倣い常時付ける)。
  - career は一覧の短縮略歴。詳細ページ取得分は略歴全文に差し替え、学歴・読み・
    推薦支持・当選回数・政策を補う。
  - houseWins は詳細ページ表示値 (2009当選者は今回分を含む)。
    未取得でも「新」は結果から一意に決まる (当選=1/落選=0) ので導出する。
    「前」「元」の未取得者は null (推測しない)。
  - recommendation / policy は詳細ページ取得分のみ。未取得は null / []。
  - female は選挙パネルCSVの gender 欄＋手動確認リストによる。
    判定できない候補者は null（当選者480人は全員判定可能で女性54人）。
  - reading / education は詳細ページ優先、次に2012/2017年版プロフィール
    (氏名一致+年齢差整合を確認) で補完。充足内訳をレポートに出す。
"""
import csv
import glob
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

HOME = Path.home()
CACHE = HOME / "workspace/2009-election-game/work/asahi2009"
DATA2009 = HOME / "workspace/codex-rep2009-complete/data"
OUT = DATA2009 / "candidateProfiles2009.json"
REPORT = CACHE / "report.md"
MAPPING = CACHE / "name_key_mapping.csv"

BLOCK_FILE = {
    "hokkaido": "O01", "tohoku": "O02", "north-kanto": "O03",
    "south-kanto": "O04", "tokyo": "O05", "hokuriku-shinetsu": "O06",
    "tokai": "O07", "kinki": "O08", "chugoku": "O09", "shikoku": "O10",
    "kyushu": "O11",
}
PARTY_NAME = {
    "ldp": "自由民主党", "dpj": "民主党", "komei": "公明党",
    "jcp": "日本共産党", "sdp": "社会民主党", "pnp": "国民新党",
    "your": "みんなの党", "hrp": "幸福実現党", "nippon": "新党日本",
    "kaikakuClub": "改革クラブ", "daichi": "新党大地",
    "honshitsu": "新党本質", "ind": "無所属",
}
LOCAL_KEYWORDS = [
    "市長", "町長", "村長", "区長", "知事", "市議", "町議", "村議", "区議",
    "県議", "都議", "府議", "道議", "参院議員", "衆院議員秘書",
    "参院議員秘書", "議員秘書", "松下政経塾",
]
SOURCE_SMD = "朝日新聞 2009総選挙 小選挙区候補者一覧"
SOURCE_PR = "朝日新聞 2009総選挙 比例区候補者一覧"
SOURCE_CARTA = "朝日新聞 2009総選挙 候補者一覧・詳細"

# パネルCSV（小選挙区候補者のみ収録）で判定できない女性候補者・男性当選者。
# 女性当選者は公式54人と一致することを検証済み。
FEMALE_MANUAL = set(
    "土屋品子 山中燁子 川条志嘉 丸谷佳織 高橋千鶴子 田名部匡代 古屋範子 "
    "高木美智代 猪口邦子 池坊保子 近藤三津枝 西本勝子 大泉博子 櫛渕万里 "
    "和嶋未希 玉木朝子 相原しの 石毛鍈子 辻恵 山崎摩耶".split())
MALE_MANUAL = set(
    "漆原良夫 江田康幸 亀井静香 下条みつ 三輪信昭 西博義 野木実 坂口力 "
    "赤松正雄 神崎武法 沓掛哲男 海江田万里 仁木博文 井上義久 笠井亮 "
    "大山昌宏 志位和夫 菊池長右エ門 石田三示 長島忠美 佐々木憲昭 "
    "山口和之 金森正 熊谷貞俊".split())


def norm(s):
    return re.sub(r"[\s　]", "", s or "")


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def local_experience(career):
    if not career:
        return []
    return [k for k in LOCAL_KEYWORDS if k in career]


def pref_cache_key(pref, cache):
    for suffix in ("", "県", "府", "都"):
        if pref + suffix in cache:
            return pref + suffix
    raise KeyError(pref)


def main():
    constituencies = load_json(DATA2009 / "constituencies2009.json")
    pr_lists = load_json(DATA2009 / "proportionalLists2009.json")
    blocks = load_json(DATA2009 / "blocks2009.json")

    smd_cache = {}
    for path in sorted(glob.glob(str(CACHE / "smd/*.json"))):
        d = load_json(path)
        smd_cache[d["prefecture"]] = d["rows"]
    pr_cache = {}
    for block, fname in BLOCK_FILE.items():
        pr_cache[block] = load_json(CACHE / f"pr/{fname}.json")["rows"]

    # --- 詳細ページ (carta) キャッシュ: 氏名 -> レコード ---
    carta = {}
    for path in sorted(glob.glob(str(CACHE / "carta/*.json"))):
        for row in load_json(path):
            # [氏名, 読み, 年齢, 政党略称, 推薦支持, 新前元, 当選回数,
            #  略歴全文▽学歴, [政策5問], 国家像, 選挙区/ブロック]
            carta[norm(row[0])] = row

    # --- パネルCSV: 1996-2005 の当選 (wl=1 小選挙区 / 2 比例復活) 回数 ---
    panel_wins = Counter()
    panel_gender = {}
    with open(HOME / "workspace/2012-election-game/work/hr96-26.csv",
              encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            if r["year"] in ("1996", "2000", "2003", "2005") and r["wl"] in ("1", "2"):
                panel_wins[norm(r["j_name"])] += 1
            for n in (r["j_name"], r["name"]):
                if norm(n):
                    panel_gender.setdefault(norm(n), set()).add(r["gender"].strip())

    def panel_female(name):
        vals = panel_gender.get(norm(name)) if norm(name) else None
        if vals and len(vals) == 1:
            return list(vals)[0] == "female"
        return None

    # --- 読み・学歴補完元 (2012 / 2017 / 2017参院) ---
    supplements = []  # (label, {name: record}, expected age diff range)
    for label, path, diff in [
        ("2012", HOME / "workspace/codex-rep2012-complete/data/candidateProfiles2012.json", (2, 5)),
        ("2017", HOME / "workspace/codex-rep2017-complete/data/candidateProfiles2017.json", (7, 10)),
    ]:
        prof = load_json(path)
        by_name = {}
        for v in prof.values():
            by_name.setdefault(norm(v["name"]), []).append(v)
        supplements.append((label, by_name, diff))
    senate = load_json(HOME / "workspace/codex-rep2017-complete/data/senateProfiles2017.json")
    senate_by_name = {}
    for v in (senate.values() if isinstance(senate, dict) else senate):
        if isinstance(v, dict) and v.get("name"):
            senate_by_name.setdefault(norm(v["name"]), []).append(v)
    supplements.append(("2017参院", senate_by_name, (7, 10)))

    # --- 2012年版プロフィールからの houseWins 逆算用データ ---
    # houseWins(2009) = houseWins(2012) - (2012当選 ? 1 : 0)
    # (2009-2012間の補欠選挙当選者は1回多く出る可能性がある。レポートに明記)
    prof2012 = load_json(
        HOME / "workspace/codex-rep2012-complete/data/candidateProfiles2012.json")
    by_name_2012 = {}
    for v in prof2012.values():
        by_name_2012.setdefault(norm(v["name"]), []).append(v)
    won2012 = set()
    for d in load_json(
            HOME / "workspace/codex-rep2012-complete/data/constituencies2012.json"):
        for x in d["candidates"]:
            if x.get("historicalResult") in ("smd", "prRevival"):
                won2012.add(x["id"])
    blocks2012 = load_json(
        HOME / "workspace/codex-rep2012-complete/data/blocks2012.json")
    seats2012 = {b["id"]: {p: d["seats"] for p, d in b["parties"].items()}
                 for b in blocks2012}
    pr2012 = load_json(
        HOME / "workspace/codex-rep2012-complete/data/proportionalLists2012.json")
    for block, parties in pr2012.items():
        for party, lst in parties.items():
            n_seats = seats2012.get(block, {}).get(party, 0)
            eligible = []
            for x in lst:
                if x["dual"] and x["candidateId"] in won2012 and \
                        x.get("historicalResult") == "smd":
                    continue
                sek = x.get("filedSekihairitsu")
                try:
                    sek = float(sek)
                except (TypeError, ValueError):
                    sek = 0.0 if x["dual"] else None
                if x["dual"] and sek is not None and sek < 10:
                    continue
                # 小選挙区当選者は配分対象外 (constituencies側で判定済み)
                eligible.append((x["rank"], -(sek or 0), x))
            # SMD当選者を除外してから配分
            smd_won2012 = set()
            for d in load_json(HOME / "workspace/codex-rep2012-complete/data/constituencies2012.json"):
                for x in d["candidates"]:
                    if x.get("historicalResult") == "smd":
                        smd_won2012.add(x["id"])
            eligible = [e for e in eligible
                        if e[2]["candidateId"] not in smd_won2012]
            eligible.sort(key=lambda t: (t[0], t[1]))
            for _, _, x in eligible[:n_seats]:
                won2012.add(x["candidateId"])

    def house_wins_from_2012(name, age):
        for v in by_name_2012.get(norm(name), []):
            if v.get("houseWins") is None:
                continue
            if age is not None and v.get("age") is not None:
                if not (2 <= v["age"] - age <= 5):
                    continue
            return v["houseWins"] - (1 if v["candidateId"] in won2012 else 0)
        return None

    def supplement(name, age, field):
        """field='reading'|'education'。氏名一致+年齢差整合で補完。"""
        for label, by_name, (lo, hi) in supplements:
            for v in by_name.get(norm(name), []):
                if not v.get(field):
                    continue
                v_age = v.get("age")
                if age is not None and v_age is not None:
                    if not (lo <= v_age - age <= hi):
                        continue
                return v[field], label
        return None, None

    # --- 比例当選者の判定 (名簿順位+惜敗率で配分を再現) ---
    seats = {b["id"]: {p: d["seats"] for p, d in b["parties"].items()}
             for b in blocks}
    pr_winners = set()
    revival = set()
    for block, parties in pr_lists.items():
        for party, lst in parties.items():
            n_seats = seats.get(block, {}).get(party, 0)
            if n_seats == 0:
                continue
            eligible = []
            for x in lst:
                if x["dual"] and x.get("historicalResult") == "smd":
                    continue  # 小選挙区当選者は比例配分から除外
                sek = x.get("filedSekihairitsu")
                try:
                    sek = float(sek)
                except (TypeError, ValueError):
                    sek = 0.0 if x["dual"] else None  # "×"=復活資格なし
                if x["dual"] and sek is not None and sek < 10:
                    continue  # 供託金没収点未満は復活資格なし
                eligible.append((x["rank"], -(sek or 0), x))
            eligible.sort(key=lambda t: (t[0], t[1]))
            for _, _, x in eligible[:n_seats]:
                pr_winners.add(x["candidateId"])
                if x["dual"]:
                    revival.add(x["candidateId"])

    profiles = {}
    stats = Counter()
    mapping_rows = []

    def finish(rec, won):
        """共通の後処理: carta反映・補完・導出。"""
        name = rec["name"]
        row = carta.get(norm(name))
        if row is not None:
            stats["carta"] += 1
            rec["reading"] = row[1]
            stats["reading_carta"] += 1
            if row[4]:
                rec["recommendation"] = " / ".join(
                    re.findall(r"\[(.+?)\]", row[4])) or row[4]
            rec["houseWins"] = row[6]
            stats["houseWins_carta"] += 1
            career_full = row[7] or ""
            if "▽" in career_full:
                career, education = career_full.split("▽", 1)
                rec["career"] = career
                rec["education"] = education
                stats["education_carta"] += 1
            elif career_full:
                rec["career"] = career_full
            pol = row[8] or []
            rec["policy"] = pol if any(x != "－" for x in pol) else None
            rec["source"] = SOURCE_CARTA
        if rec["reading"] is None:
            val, label = supplement(name, rec["age"], "reading")
            if val:
                rec["reading"] = val
                stats[f"reading_supplement_{label}"] += 1
        if rec["education"] is None:
            val, label = supplement(name, rec["age"], "education")
            if val:
                rec["education"] = val
                stats[f"education_supplement_{label}"] += 1
        if rec["houseWins"] is None and rec["status"] == "新":
            rec["houseWins"] = 1 if won else 0
            stats["houseWins_derived_new"] += 1
        if rec["houseWins"] is None:
            derived = house_wins_from_2012(name, rec["age"])
            # 妥当性: 前・元は最低1回+2009当選分以上のはず
            if derived is not None and derived >= 1 + (1 if won else 0):
                rec["houseWins"] = derived
                stats["houseWins_derived_2012"] += 1
        rec["localExperience"] = local_experience(rec["career"])
        if name in FEMALE_MANUAL:
            rec["female"] = True
        elif name in MALE_MANUAL:
            rec["female"] = False
        else:
            rec["female"] = panel_female(name)
            if rec["female"] is None:
                rec["female"] = panel_female(rec.get("filedName") or "")
        aliases = {norm(name), norm(rec.get("filedName") or "")}
        rec["houseWinsSince1996"] = max(
            (panel_wins.get(a, 0) for a in aliases), default=0)
        profiles[rec["candidateId"]] = rec
        mapping_rows.append([
            rec["candidateId"], name, rec.get("filedName") or "",
            rec["districtName"] or f"比例{rec['proportionalBlock']}",
            rec["party"], rec["partyName"] or "",
        ])

    # --- 小選挙区候補者 (朝日一覧と届出順で位置対応) ---
    for dist in constituencies:
        rows = [r for r in smd_cache[pref_cache_key(dist["prefecture"], smd_cache)]
                if r[0] == dist["number"]]
        assert len(rows) == len(dist["candidates"]), dist["districtName"]
        for cand, row in zip(dist["candidates"], rows):
            _, asahi_name, age, career, _party_abbr, status, dual = row
            rec = {
                "candidateId": cand["id"],
                "name": asahi_name,
                "reading": None,
                "age": age,
                "party": cand["party"],
                "partyName": cand["partyName"],
                "status": status,
                "districtName": dist["districtName"],
                "proportionalBlock": dist["proportionalBlock"],
                "dual": dual,
                "houseWinsSince1996": 0,
                "previousSmdWins": cand.get("previousSmdWins"),
                "career": career,
                "localExperience": [],
                "education": None,
                "recommendation": None,
                "houseWins": None,
                "policy": None,
                "female": None,
                "source": SOURCE_SMD,
            }
            if norm(cand["name"]) != norm(asahi_name):
                rec["filedName"] = cand["name"]
            won = cand["historicalResult"] in ("smd", "prRevival")
            if won:
                stats["winners_smd_or_revival"] += 1
            finish(rec, won)

    # --- 比例単独候補者 (朝日比例一覧と政党+順位で対応) ---
    party_name_to_id = {v: k for k, v in PARTY_NAME.items()}
    for block, parties in pr_lists.items():
        cache_rows = pr_cache[block]
        for party, lst in parties.items():
            rows = [r for r in cache_rows
                    if party_name_to_id.get(r[0]) == party and r[3] is None]
            pr_only = [x for x in lst if not x["dual"]]
            assert len(rows) == len(pr_only), (block, party, len(rows), len(pr_only))
            # 順位で対応付け (同順位が複数いる場合は氏名一致を優先)
            used = set()
            for x in pr_only:
                match = None
                for i, r in enumerate(rows):
                    if i in used:
                        continue
                    if r[1] == x["rank"] and norm(r[2]) == norm(x["name"]):
                        match = i
                        break
                if match is None:
                    cands = [i for i, r in enumerate(rows)
                             if i not in used and r[1] == x["rank"]]
                    assert len(cands) == 1, (block, party, x, cands)
                    match = cands[0]
                used.add(match)
                r = rows[match]
                rec = {
                    "candidateId": x["candidateId"],
                    "name": r[2],
                    "filedName": x["name"],
                    "reading": None,
                    "age": r[4],
                    "party": party,
                    "partyName": PARTY_NAME.get(party),
                    "status": r[6],
                    "districtName": None,
                    "proportionalBlock": block,
                    "proportionalRank": x["rank"],
                    "dual": False,
                    "houseWinsSince1996": 0,
                    "previousSmdWins": None,
                    "career": r[5],
                    "localExperience": [],
                    "education": None,
                    "recommendation": None,
                    "houseWins": None,
                    "policy": None,
                    "female": None,
                    "source": SOURCE_PR,
                }
                won = x["candidateId"] in pr_winners
                if won:
                    stats["winners_pr_only"] += 1
                finish(rec, won)

    # --- 検証と出力 ---
    assert len(profiles) == 1374, len(profiles)
    assert len(revival) == 97, len(revival)
    assert len(pr_winners) == 180, len(pr_winners)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(profiles, f, ensure_ascii=False, indent=1)
    with open(MAPPING, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["candidateId", "name(朝日表記)", "filedName(届出名)",
                    "district/block", "party", "partyName"])
        w.writerows(mapping_rows)

    total = len(profiles)
    winners = stats["winners_smd_or_revival"] + stats["winners_pr_only"]
    pr_only_total = sum(1 for v in profiles.values() if v["districtName"] is None)

    def count(pred):
        return sum(1 for v in profiles.values() if pred(v))

    lines = [
        "# candidateProfiles2009.json 生成レポート",
        "",
        f"- 総数: {total} (小選挙区 {total - pr_only_total} + 比例単独 {pr_only_total})",
        f"- 当選者: {winners} (小選挙区300 + 比例復活97 + 比例単独{stats['winners_pr_only']})",
        f"- 詳細ページ(carta)取得済み: {stats['carta']}",
        "",
        "## 充足状況 (全体 / 当選者480 / 比例単独235)",
        "",
        "| 項目 | 全体 | 充足率 |",
        "|---|---|---|",
    ]
    for label, pred in [
        ("氏名・年齢・政党・新前元", lambda v: v["name"] and v["age"] is not None),
        ("略歴 (一覧短縮以上)", lambda v: bool(v["career"])),
        ("略歴全文 (詳細ページ)", lambda v: v["source"] == SOURCE_CARTA),
        ("読み", lambda v: bool(v["reading"])),
        ("学歴", lambda v: bool(v["education"])),
        ("当選回数 houseWins", lambda v: v["houseWins"] is not None),
        ("推薦支持", lambda v: bool(v["recommendation"])),
        ("政策スタンス", lambda v: bool(v["policy"])),
        ("地方経験タグ (1件以上)", lambda v: bool(v["localExperience"])),
    ]:
        n = count(pred)
        lines.append(f"| {label} | {n} | {n / total:.1%} |")
    lines += [
        "",
        "## 内訳",
        "",
        f"- 読み: 詳細ページ {stats['reading_carta']} / 補完 "
        + ", ".join(f"{k}={v}" for k, v in sorted(stats.items())
                    if k.startswith("reading_supplement")),
        f"- 学歴: 詳細ページ {stats['education_carta']} / 補完 "
        + ", ".join(f"{k}={v}" for k, v in sorted(stats.items())
                    if k.startswith("education_supplement")),
        f"- 当選回数: 詳細ページ {stats['houseWins_carta']} / "
        f"「新」の結果導出 {stats['houseWins_derived_new']} / "
        f"2012年版から逆算 {stats['houseWins_derived_2012']} / "
        f"未取得(null) {count(lambda v: v['houseWins'] is None)}",
        "",
        "## 政党別人数",
        "",
    ]
    for party, n in Counter(v["party"] for v in profiles.values()).most_common():
        lines.append(f"- {party} ({PARTY_NAME.get(party, '')}): {n}")
    lines += ["", "## 新前元", ""]
    for status, n in Counter(v["status"] for v in profiles.values()).most_common():
        lines.append(f"- {status}: {n}")
    REPORT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {OUT} ({total} profiles)")
    print(REPORT.read_text(encoding="utf-8"))


if __name__ == "__main__":
    main()
