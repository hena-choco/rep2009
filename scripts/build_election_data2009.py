#!/usr/bin/env python3
"""2009年衆院選（第45回）データ生成スクリプト。

出典（総務省公式「平成21年8月30日執行 衆議院議員総選挙・最高裁判所裁判官国民審査結果調」）:
  - 候補者別得票数（小選挙区）PDF: https://www.soumu.go.jp/main_content/000037488.pdf
  - 党派別当選人数（比例代表）PDF（名簿・得票数・当選人数・惜敗率）:
        https://www.soumu.go.jp/main_content/000037486.pdf
  - 索引: https://www.soumu.go.jp/senkyo/senkyo_s/data/shugiin45/index.html
原料PDFは ~/workspace/2009-election-game/work/ にキャッシュし、無ければ取得する。
PDFは pdftotext -layout の列切り取り（小選挙区=左右2段、比例=4列）で解析する。

出力（2012年版 ~/workspace/codex-rep2012-complete/data/ と同スキーマ）:
  data/constituencies2009.json / proportionalLists2009.json /
  data/blocks2009.json / partySupport2009.json

政党コード（2012年版体系を踏襲）:
  dpj=民主党 ldp=自由民主党 komei=公明党 jcp=日本共産党 sdp=社会民主党
  your=みんなの党 pnp=国民新党 nippon=新党日本 daichi=新党大地 hrp=幸福実現党
  kaikakuClub=改革クラブ（2012年版 kaikaku=新党改革とは別政党のため新規コード）
  honshitsu=新党本質 other=諸派（その他） ind=無所属
  ※幸福実現党の小選挙区候補288人は本人届出（団体所属証明書）で、総務省集計では
    届出政党別に数えられないが、2012年版と同様に所属政党 hrp として符号化する。
    世界経済共同体党・スマイル党・森海党・新党フリーウェイクラブ（各小選挙区1人）は
    other とし partyName に実名を入れる。

氏名: 小選挙区は戸籍名（括弧内）があればそれ、無ければ届出名。比例重複は小選挙区側の
  氏名、比例単独は名簿の届出名。私用領域文字（異体字）は既知分を標準字体へ置換し、
  不明分は届出名を用いる。福→福、隆→隆、﨑→崎 に正規化。

previousSmdWins（推計を含む）: 新=0。 前・元で2012年版データに同名候補がいる場合は
  2012年版 previousSmdWins から2009年小選挙区当選分（1）を引いた値、それ以外（134人）は
  1 とする仮置き推計。朝日候補者プロフィール（別担当）で当選回数が揃えば差し替えること。
比例単独候補の status（新前元）は総務省比例名簿に無いため null（内訳は新167・前53・元15、
  公式候補者数表から逆算）。プロフィール担当で補完すること。
得票数: 按分票で小数の候補者24人は四捨五入して整数化（baseSupportは按分前の実数で計算）。
"""
import collections
import json
import pathlib
import re
import subprocess
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
WORK = pathlib.Path.home() / "workspace/2009-election-game/work"
DATA2012 = pathlib.Path.home() / "workspace/codex-rep2012-complete/data"

SMD_PDF = "soumu_candidates_smd.pdf"
PR_PDF = "soumu_pr_winners.pdf"
URLS = {
    SMD_PDF: "https://www.soumu.go.jp/main_content/000037488.pdf",
    PR_PDF: "https://www.soumu.go.jp/main_content/000037486.pdf",
}
SOURCE_SMD = URLS[SMD_PDF]

PARTY_CODE = {
    "民主党": "dpj", "自由民主党": "ldp", "公明党": "komei", "日本共産党": "jcp",
    "社会民主党": "sdp", "みんなの党": "your", "国民新党": "pnp", "新党日本": "nippon",
    "新党大地": "daichi", "幸福実現党": "hrp", "改革クラブ": "kaikakuClub",
    "新党本質": "honshitsu", "無所属": "ind",
    "世界経済共同体党": "other", "スマイル党": "other", "森海党": "other",
    "新党フリーウェイクラブ": "other",
}
PARTY_NAMES = {
    "dpj": "民主党", "ldp": "自由民主党", "komei": "公明党", "jcp": "日本共産党",
    "sdp": "社会民主党", "your": "みんなの党", "pnp": "国民新党", "nippon": "新党日本",
    "daichi": "新党大地", "hrp": "幸福実現党", "kaikakuClub": "改革クラブ",
    "honshitsu": "新党本質", "other": "諸派（その他）", "ind": "無所属",
}
DISPLAY_GROUPS = {
    "dpj": "民主党", "ldp": "自民党", "komei": "公明党", "jcp": "共産党",
    "sdp": "社民党", "your": "みんなの党", "pnp": "国民新党", "nippon": "新党日本",
    "daichi": "新党大地", "hrp": "諸派", "kaikakuClub": "諸派", "honshitsu": "諸派",
    "other": "諸派", "ind": "無所属",
}
BLOCKS = [  # (id, 総務省表記, 定数)
    ("hokkaido", "北海道", 8), ("tohoku", "東北", 14), ("north-kanto", "北関東", 20),
    ("south-kanto", "南関東", 22), ("tokyo", "東京都", 17),
    ("hokuriku-shinetsu", "北陸信越", 11), ("tokai", "東海", 21), ("kinki", "近畿", 29),
    ("chugoku", "中国", 11), ("shikoku", "四国", 6), ("kyushu", "九州", 21),
]
BLOCK_ID = {jp: bid for bid, jp, _ in BLOCKS}
# 私用領域文字（異体字）→標準字体。特定できたもののみ。
PUA_MAP = {
    "\ue002": "隆", "\ue006": "吉", "\ue02e": "崎", "\ue02f": "高", "\ue031": "邦",
    "\ue033": "裕", "\ue036": "福", "\ue03b": "浄", "\ue03d": "禎", "\ue041": "櫛",
}


def norm_name(s):
    if not s:
        return s
    s = s.replace("福", "福").replace("隆", "隆").replace("﨑", "崎")
    for k, v in PUA_MAP.items():
        s = s.replace(k, v)
    return s


def has_pua(s):
    return bool(s) and any(0xE000 <= ord(c) <= 0xF8FF for c in s)


def ensure_pdfs():
    WORK.mkdir(parents=True, exist_ok=True)
    for name, url in URLS.items():
        p = WORK / name
        if not p.exists():
            print(f"download {url}")
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            p.write_bytes(urllib.request.urlopen(req).read())


def pdftotext(pdf, page, x, w, y=0, h=595):
    out = subprocess.run(
        ["pdftotext", "-layout", "-f", str(page), "-l", str(page),
         "-x", str(x), "-y", str(y), "-W", str(w), "-H", str(h),
         str(WORK / pdf), "-"], capture_output=True, text=True, check=True)
    return out.stdout


def parse_smd():
    parties = sorted(PARTY_CODE, key=len, reverse=True)
    cand_re = re.compile(
        r"^([当落])\s+(.*?)\s+([男女])\s+(\d{2})\s+（?(" + "|".join(parties) +
        r")）?\s*([新前元])\s+(.*?)\s+([\d,]+(?:\.\d+)?)(?:\s+(重)\s+([\d.]+|×))?\s*$")
    districts, cur = [], None
    for page in range(1, 46):
        for x, w in [(0, 421), (421, 421)]:
            lines = pdftotext(SMD_PDF, page, x, w).splitlines()
            for i, line in enumerate(lines):
                m = re.match(r"^\s*(\S+?[都道府県])\s+第(\d+)区\s+供託物没収点", line)
                if m:
                    cur = {"pref": m.group(1), "number": int(m.group(2)), "cands": []}
                    districts.append(cur)
                    continue
                if re.match(r"^[当落]\s", line):
                    m = cand_re.match(line.strip())
                    if not m:
                        raise ValueError(f"SMD parse failed p{page}: {line!r}")
                    win, name, sex, age, party, status, _occ, votes, dual, seki = m.groups()
                    legal = None
                    if i + 1 < len(lines):
                        lm = re.match(r"^\s*\((.*?)\)", lines[i + 1])
                        if lm:
                            legal = re.sub(r"\s+", "", lm.group(1))
                    cur["cands"].append(dict(
                        win=win == "当", ballot=re.sub(r"\s+", "", name), legal=legal,
                        age=int(age), party=party, status=status,
                        votes=float(votes.replace(",", "")), dual=bool(dual), seki=seki))
    return districts


def parse_pr():
    block_names = [jp for _, jp, _ in BLOCKS]
    entry_re = re.compile(
        r"^\s*(\d+)\s+(.+?)(?:\s+(\d+))?(?:\s+([当落]))?(?:\s+([\d.]+|×))?\s*$")
    lists = {}
    for page in range(1, 29):
        first = pdftotext(PR_PDF, page, 35, 196, y=50, h=500)
        bm = re.search(r"(" + "|".join(block_names) + r")選挙区", first)
        block = bm.group(1)
        for x, w in [(35, 196), (231, 188), (419, 189), (608, 234)]:
            party = votes = seats = None
            entries = []
            for line in pdftotext(PR_PDF, page, x, w, y=50, h=500).splitlines():
                m = re.search(r"政\s*党\s*等\s*名\s*(\S+)", line)
                if m:
                    party = m.group(1)
                    continue
                m = re.search(r"得\s*票\s*数\s*([\d,]+)\s*票", line)
                if m:
                    votes = int(m.group(1).replace(",", ""))
                    continue
                m = re.search(r"当\s*選\s*人\s*数\s*(\d+)\s*人", line)
                if m:
                    seats = int(m.group(1))
                    continue
                if party and re.match(r"^\s*\d+\s+\S", line):
                    m = entry_re.match(line)
                    if not m:
                        raise ValueError(f"PR parse failed p{page}: {line!r}")
                    rank, name, order, winlose, seki = m.groups()
                    entries.append(dict(
                        rank=int(rank), name=re.sub(r"\s+", "", name),
                        order=int(order) if order else None,
                        winlose=winlose, seki=seki))
            if party:
                key = (block, party)
                if key in lists:  # 近畿の長い名簿は次ページへ継続
                    lists[key]["entries"] += entries
                else:
                    lists[key] = dict(block=block, party=party, votes=votes,
                                      seats=seats, entries=entries)
    return lists


def display_name(c):
    legal = norm_name(c["legal"]) if c["legal"] else None
    if legal and not has_pua(legal):
        return legal
    ballot = norm_name(c["ballot"])
    return ballot


def main():
    ensure_pdfs()
    smd = parse_smd()
    pr = parse_pr()

    # 選挙区ID・ブロックは2012年版（区割り同一）から引き継ぐ
    c2012 = json.loads((DATA2012 / "constituencies2012.json").read_text())
    dist2012 = {(d["prefecture"], d["number"]): d for d in c2012}
    prev2012 = {}
    for d in c2012:
        for c in d["candidates"]:
            prev2012.setdefault(norm_name(c["name"]), c["previousSmdWins"])

    def short_pref(p):
        return p[:-1] if p[-1] in "都府県" else p

    # 比例当選（重複）集合: (ブロック表記, 政党, 届出名) — 異体字ゆれは正規化して照合
    def match_key(s):
        return norm_name(s).replace("斉", "斎").replace("阪", "坂")

    pr_winners_dual = set()
    for (block, party), v in pr.items():
        for e in v["entries"]:
            if e["order"] and e["winlose"] == "落":
                pr_winners_dual.add((block, party, match_key(e["name"])))

    constituencies = []
    smd_index = {}  # (ブロック表記, 政党, 届出名) -> (district, candidate dict)
    for d in smd:
        meta = dist2012[(short_pref(d["pref"]), d["number"])]
        block_id = meta["proportionalBlock"]
        block_jp = [jp for bid, jp, _ in BLOCKS if bid == block_id][0]
        total = sum(c["votes"] for c in d["cands"])
        cands = []
        for i, c in enumerate(d["cands"]):
            code = PARTY_CODE[c["party"]]
            name = display_name(c)
            if c["win"]:
                hist = "smd"
            elif c["dual"] and (block_jp, c["party"], match_key(c["ballot"])) in pr_winners_dual:
                hist = "prRevival"
            else:
                hist = "lost"
            if c["status"] == "新":
                prev_wins = 0
            elif name in prev2012 or norm_name(c["ballot"]) in prev2012:
                base = prev2012.get(name, prev2012.get(norm_name(c["ballot"])))
                prev_wins = max(0, base - (1 if c["win"] else 0))
            else:
                prev_wins = 1  # 仮置き推計（docstring参照）
            cand = {
                "id": f"{meta['districtId']}-{i + 1}",
                "name": name,
                "party": code,
                "partyName": c["party"],
                "status": c["status"],
                "baseSupport": round(c["votes"] / total * 100, 2),
                "dual": c["dual"],
                "votes": int(round(c["votes"])),
                "proportionalBlock": block_id,
                "historicalResult": hist,
                "previousSmdWins": prev_wins,
                "age": c["age"],
            }
            cands.append(cand)
            if c["dual"]:
                smd_index[(block_jp, c["party"], match_key(c["ballot"]))] = (
                    meta, cand)
        constituencies.append({
            "districtId": meta["districtId"],
            "districtName": meta["districtName"],
            "prefecture": meta["prefecture"],
            "number": meta["number"],
            "proportionalBlock": block_id,
            "source": SOURCE_SMD,
            "candidates": cands,
        })

    # 比例名簿
    proportional = {bid: {} for bid, _, _ in BLOCKS}
    for (block_jp, party), v in pr.items():
        bid = BLOCK_ID[block_jp]
        code = PARTY_CODE[party]
        entries = []
        for e in v["entries"]:
            if e["winlose"]:  # 重複
                meta, cand = smd_index[(block_jp, party, match_key(e["name"]))]
                entries.append({
                    "name": cand["name"], "rank": e["rank"],
                    "candidateId": cand["id"], "dual": True,
                    "status": cand["status"], "filedSekihairitsu": e["seki"],
                    "districtName": meta["districtName"],
                    "historicalResult": cand["historicalResult"],
                })
            else:  # 比例単独
                entries.append({
                    "name": norm_name(e["name"]), "rank": e["rank"],
                    "candidateId": f"pr-{bid}-{code}-{e['rank']}", "dual": False,
                    "status": None, "filedSekihairitsu": None,
                })
        proportional[bid][code] = entries

    # ブロック別得票・議席
    blocks = []
    for bid, block_jp, seats in BLOCKS:
        parties = {}
        for (b, party), v in pr.items():
            if b != block_jp:
                continue
            parties[PARTY_CODE[party]] = {
                "partyName": party, "votes": v["votes"], "seats": v["seats"]}
        total = sum(p["votes"] for p in parties.values())
        for p in parties.values():
            p["share"] = round(p["votes"] / total * 100, 3)
        parties = dict(sorted(parties.items(), key=lambda kv: -kv[1]["votes"]))
        # 2012年版のキー順: partyName, votes, share, seats
        parties = {k: {"partyName": p["partyName"], "votes": p["votes"],
                       "share": p["share"], "seats": p["seats"]}
                   for k, p in parties.items()}
        blocks.append({
            "id": bid, "name": block_jp.replace("東京都", "東京"), "seats": seats,
            "totalVotes": total, "parties": parties,
            "baseShares": {k: p["share"] for k, p in parties.items()},
        })

    support = build_support(blocks, constituencies, proportional)

    DATA.mkdir(parents=True, exist_ok=True)
    for name, obj in [("constituencies2009.json", constituencies),
                      ("proportionalLists2009.json", proportional),
                      ("blocks2009.json", blocks),
                      ("partySupport2009.json", support)]:
        (DATA / name).write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n")
        print("wrote", DATA / name)

    validate(constituencies, proportional, blocks, pr)


def eligible(entries):
    out = [e for e in entries
           if e.get("historicalResult") != "smd"
           and e["filedSekihairitsu"] != "×"]
    return sorted(out, key=lambda e: (
        e["rank"],
        -float(e["filedSekihairitsu"]) if e["filedSekihairitsu"] else 0))


def dhondt(votes, seats, caps):
    alloc = {p: 0 for p in votes}
    for _ in range(seats):
        cand = [p for p in votes if alloc[p] < caps.get(p, 10 ** 9)]
        if not cand:
            break
        win = max(cand, key=lambda p: votes[p] / (alloc[p] + 1))
        alloc[win] += 1
    return {p: n for p, n in alloc.items() if n}


def validate(constituencies, proportional, blocks, pr_raw):
    cands = [c for d in constituencies for c in d["candidates"]]
    print("districts", len(constituencies), "SMD candidates", len(cands),
          "dual", sum(c["dual"] for c in cands))
    print("SMD seats", dict(collections.Counter(
        c["party"] for c in cands if c["historicalResult"] == "smd")))
    print("prRevival", sum(c["historicalResult"] == "prRevival" for c in cands))
    entries = [e for b in proportional.values() for l in b.values() for e in l]
    print("PR entries", len(entries), "dual", sum(e["dual"] for e in entries),
          "PR-only", sum(not e["dual"] for e in entries))
    # ドント方式＋惜敗率繰り上げで比例180人を再現
    total = collections.Counter()
    for b in blocks:
        votes = {p: v["votes"] for p, v in b["parties"].items()}
        caps = {p: len(eligible(proportional[b["id"]][p])) for p in votes}
        alloc = dhondt(votes, b["seats"], caps)
        for p, n in alloc.items():
            assert n == b["parties"][p]["seats"], (b["id"], p, n)
            total[p] += n
        # 当選者名が総務省名簿の当選順位（order）と一致するか
        for p in votes:
            sim = [e["name"] for e in eligible(proportional[b["id"]][p])[:alloc.get(p, 0)]]
            raw = pr_raw[([jp for bid, jp, _ in BLOCKS if bid == b["id"]][0],
                          PARTY_NAMES[p])]
            hist_names = []
            for e in sorted([e for e in raw["entries"] if e["order"]],
                            key=lambda e: e["order"]):
                if e["winlose"]:
                    hist_names.append(next(
                        x["name"] for x in proportional[b["id"]][p]
                        if x["dual"] and x["filedSekihairitsu"] == e["seki"]
                        and x["rank"] == e["rank"]))
                else:
                    hist_names.append(norm_name(e["name"]))
            assert sim == hist_names, (b["id"], p, sim, hist_names)
    print("PR seats (simulated)", dict(total), "sum", sum(total.values()))
    # 総議席: 小選挙区当選 + 比例当選（重複復活 + 単独当選）
    pr_only_winners = collections.Counter()
    for b in blocks:
        votes = {p: v["votes"] for p, v in b["parties"].items()}
        caps = {p: len(eligible(proportional[b["id"]][p])) for p in votes}
        alloc = dhondt(votes, b["seats"], caps)
        for p, n in alloc.items():
            for e in eligible(proportional[b["id"]][p])[:n]:
                if not e["dual"]:
                    pr_only_winners[p] += 1
    grand = collections.Counter(
        c["party"] for c in cands if c["historicalResult"] in ("smd", "prRevival"))
    grand.update(pr_only_winners)
    print("PR-only winners", dict(pr_only_winners))
    print("TOTAL seats", dict(grand), "sum", sum(grand.values()))
    assert len(constituencies) == 300 and len(cands) == 1139
    assert sum(c["dual"] for c in cands) == 653 and len(entries) == 888
    assert sum(grand.values()) == 480
    print("validation OK")


def build_support(blocks, constituencies, proportional):
    total_votes = sum(b["totalVotes"] for b in blocks)
    party_votes = collections.Counter()
    for b in blocks:
        for p, v in b["parties"].items():
            party_votes[p] += v["votes"]
    actual = {p: round(party_votes.get(p, 0) / total_votes * 100, 3)
              for p in PARTY_NAMES}

    polls = [
        {"id": "nhk-2009-08-mid-support", "org": "NHK", "kind": "support",
         "dates": None, "reported": "2009-08-18頃（実施日は確認できず）",
         "values": {"ldp": 25.7, "dpj": 28.2, "komei": 3.6, "jcp": 3.6,
                    "sdp": 0.9, "pnp": 0.2, "your": 0.2},
         "noParty": 29.4, "undecided": None,
         "note": "新党日本・新党大地・幸福実現党・改革クラブ・新党本質は未公表。"
                 "残り約8.2%はその他・未定等とみられるが内訳未確認。",
         "source": "http://yomi.mobi/read.cgi/newsplus/tsushima_newsplus_1250552085/641-741",
         "sourceNote": "NHK報道（2009-08-18）の転載。NHK公式ページは確認できず。"},
        {"id": "asahi-2009-08-01-02-support", "org": "朝日新聞", "kind": "support",
         "dates": "2009-08-01/02", "reported": "2009-08-02",
         "values": {"ldp": 24, "dpj": 26, "komei": 4, "jcp": 2, "sdp": 1,
                    "pnp": 0, "kaikakuClub": 0, "nippon": 0, "other": 0},
         "noParty": 30, "undecided": 13,
         "note": "整数%表示。みんなの党は結党（8/8）前で選択肢なし。"
                 "幸福実現党・新党大地・新党本質は「その他の政党」に含まれるか未確認。"
                 "undecidedは「答えない・分からない」。",
         "source": "https://www.asahi.com/senkyo2009/news/TKY200908020173.html",
         "sourceNote": "朝日新聞「世論調査―質問と回答〈8月1、2日実施〉」。"},
        {"id": "asahi-2009-08-01-02-pr", "org": "朝日新聞", "kind": "pr_intention",
         "dates": "2009-08-01/02", "reported": "2009-08-02",
         "values": {"ldp": 22, "dpj": 39, "komei": 5, "jcp": 3, "sdp": 1,
                    "pnp": 0, "kaikakuClub": 0, "nippon": 0, "other": 1},
         "noParty": None, "undecided": None,
         "note": "整数%表示。残り約29%は未定・答えない等（内訳は公表文で確認できず）。",
         "source": "https://www.asahi.com/senkyo2009/news/TKY200908020173.html",
         "sourceNote": "朝日新聞「世論調査―質問と回答〈8月1、2日実施〉」。"},
        {"id": "asahi-2009-07-18-19-support", "org": "朝日新聞", "kind": "support",
         "dates": "2009-07-18/19", "reported": "2009-07-19",
         "values": {"ldp": 20, "dpj": 31, "komei": 3, "jcp": 2, "sdp": 1,
                    "pnp": 0, "kaikakuClub": 0, "nippon": 0, "other": 0},
         "noParty": 35, "undecided": 8,
         "note": "整数%表示。8/1-2調査の前回値として公表。解散（7/21）直前の調査。",
         "source": "https://www.asahi.com/senkyo2009/news/TKY200908020173.html",
         "sourceNote": "朝日新聞「世論調査―質問と回答〈8月1、2日実施〉」の前回値。"},
        {"id": "asahi-2009-07-18-19-pr", "org": "朝日新聞", "kind": "pr_intention",
         "dates": "2009-07-18/19", "reported": "2009-07-19",
         "values": {"ldp": 19, "dpj": 42, "komei": 4, "jcp": 4, "sdp": 1,
                    "pnp": 1, "kaikakuClub": 0, "nippon": 0, "other": 1},
         "noParty": None, "undecided": None,
         "note": "整数%表示。8/1-2調査の前回値として公表。",
         "source": "https://www.asahi.com/senkyo2009/news/TKY200908020173.html",
         "sourceNote": "朝日新聞「世論調査―質問と回答〈8月1、2日実施〉」の前回値。"},
        {"id": "kyodo-2009-08-08-09-pr", "org": "共同通信", "kind": "pr_intention",
         "dates": "2009-08-08/09", "reported": "2009-08-10",
         "values": {"dpj": 34.1, "ldp": 13.3, "komei": 3.8, "jcp": 3.6,
                    "sdp": 1.4, "pnp": 0.7},
         "noParty": None, "undecided": 38.0,
         "note": "みんなの党（8/8結党）・新党日本等は未公表。",
         "source": "https://www.thefreelibrary.com/LEAD%3a+DPJ+widens+lead+over+LDP+in+latest+Kyodo+survey+on+general...-a0205636891",
         "sourceNote": "共同通信英文配信の転載。"},
        {"id": "kyodo-2009-08-15-16-pr", "org": "共同通信", "kind": "pr_intention",
         "dates": "2009-08-15/16", "reported": "2009-08-17頃",
         "values": {"dpj": 32.6, "ldp": 16.5, "komei": 4.9, "jcp": 3.8,
                    "sdp": 1.1, "pnp": 0.9, "your": 0.7, "nippon": 0.2,
                    "kaikakuClub": 0},
         "noParty": None, "undecided": 35.1,
         "note": "幸福実現党・新党大地・新党本質は未公表。",
         "source": "https://wikileaks.jcvignoli.com/cable_09TOKYO1897/?hl=Iraq",
         "sourceNote": "東京新聞2009-08-18付の共同通信調査記事要約（米大使館公電経由）。"},
        {"id": "kyodo-2009-08-26-27-pr", "org": "共同通信", "kind": "pr_intention",
         "dates": "2009-08-26/27", "reported": "2009-08-28",
         "values": {"dpj": 35.9, "ldp": 17.9, "komei": 5.2, "jcp": 3.9,
                    "sdp": 2.2, "pnp": 0.3, "your": 1.0, "kaikakuClub": 0.1,
                    "nippon": 0.1},
         "noParty": None, "undecided": 30.9,
         "note": "投開票直前の最終調査。幸福実現党・新党大地・新党本質は未公表。",
         "source": "https://www.thefreelibrary.com/DPJ+enjoys+twice+as+much+support+as+LDP%3a+Kyodo+poll.-a0207538144",
         "sourceNote": "共同通信英文配信の転載。"},
        {"id": "sankei-fnn-2009-08-08-09-support", "org": "産経新聞・FNN",
         "kind": "support", "dates": "2009-08-08/09", "reported": "2009-08-11",
         "values": {"dpj": 31.1, "ldp": 22.0},
         "noParty": None, "undecided": None,
         "note": "確認できたのは民主・自民のみ。",
         "source": "https://wikileaks.jcvignoli.com/cable_09TOKYO1825",
         "sourceNote": "産経新聞2009-08-11付記事要約（米大使館公電経由）。"},
        {"id": "sankei-fnn-2009-08-08-09-pr", "org": "産経新聞・FNN",
         "kind": "pr_intention", "dates": "2009-08-08/09", "reported": "2009-08-11",
         "values": {"dpj": 44.6, "ldp": 25.4},
         "noParty": None, "undecided": None,
         "note": "確認できたのは民主・自民のみ。",
         "source": "https://wikileaks.jcvignoli.com/cable_09TOKYO1825",
         "sourceNote": "産経新聞2009-08-11付記事要約（米大使館公電経由）。"},
        {"id": "mainichi-2009-08-26-27-support", "org": "毎日新聞", "kind": "support",
         "dates": "2009-08-26/27", "reported": "2009-08-28",
         "values": {"dpj": 39, "ldp": 20},
         "noParty": None, "undecided": None,
         "note": "整数%表示。確認できたのは民主・自民のみ。実施日は「水・木実施」との"
                 "報道から8/26-27と推定。",
         "source": "https://wikileaks.org/plusd/cables/09TOKYO1983_a.html",
         "sourceNote": "毎日新聞2009-08-28付記事要約（米大使館公電経由）。"},
        {"id": "mainichi-2009-08-26-27-pr", "org": "毎日新聞", "kind": "pr_intention",
         "dates": "2009-08-26/27", "reported": "2009-08-28",
         "values": {"dpj": 44, "ldp": 21},
         "noParty": None, "undecided": None,
         "note": "整数%表示。確認できたのは民主・自民のみ。実施日は推定（上記参照）。",
         "source": "https://wikileaks.org/plusd/cables/09TOKYO1983_a.html",
         "sourceNote": "毎日新聞2009-08-28付記事要約（米大使館公電経由）。"},
    ]

    def poll_validation(poll):
        vals = poll["values"]
        s = sum(vals.values())
        normalized = {p: round(v / s * 100, 2) for p, v in vals.items()}
        scale = {}
        for p in PARTY_NAMES:
            if p in normalized and actual[p] > 0:
                scale[p] = round(normalized[p] / actual[p], 3)
            else:
                scale[p] = 1.0
        # b: 正規化支持率を全ブロック一律に適用した比例議席
        b_seats = collections.Counter()
        for b in blocks:
            votes = {p: normalized.get(p, 0) for p in b["parties"]}
            caps = {p: len(eligible(proportional[b["id"]][p])) for p in votes}
            b_seats.update(dhondt(votes, b["seats"], caps))
        # c: 小選挙区候補の baseSupport を政党別倍率で拡大縮小した当選政党
        c_seats = collections.Counter()
        for d in constituencies:
            win = max(d["candidates"],
                      key=lambda c: c["baseSupport"] * scale[c["party"]])
            c_seats[win["party"]] += 1
        return {"normalized": normalized, "scaleFactors": scale,
                "b_prSeatsUniform": dict(b_seats),
                "c_smdSeatsScaled": dict(c_seats)}

    validation_ids = ["nhk-2009-08-mid-support", "asahi-2009-08-01-02-support",
                      "asahi-2009-08-01-02-pr", "kyodo-2009-08-15-16-pr",
                      "kyodo-2009-08-26-27-pr"]
    nhk = polls[0]
    nhk_norm = poll_validation(nhk)["normalized"]
    calibration = {
        p: (round(actual[p] / nhk_norm[p], 3) if p in nhk_norm and nhk_norm[p] else None)
        for p in PARTY_NAMES}

    hist_pr = collections.Counter()
    hist_smd = collections.Counter()
    for b in blocks:
        for p, v in b["parties"].items():
            hist_pr[p] += v["seats"]
    for d in constituencies:
        for c in d["candidates"]:
            if c["historicalResult"] == "smd":
                hist_smd[c["party"]] += 1

    return {
        "title": "2009年衆院選 政党支持率・比例投票先とスライダー基準値",
        "note": "政党支持率（support）と比例投票先（pr_intention）は別概念として区別して記録した。",
        "displayGroups": DISPLAY_GROUPS,
        "partyNames": PARTY_NAMES,
        "polls": polls,
        "actualPrVoteShare": actual,
        "recommendedBaseline": {
            "kind": "calibrated_actual_pr_share",
            "description": "スライダーの基準点（増減ゼロ）では実際の比例得票率を使い、"
                           "史実の議席配分を再現する。支持率スライダーを動かした場合は、"
                           "基準支持率からの変化率を実際の得票率に掛ける。",
            "reason": "世論調査の支持率・比例投票先をそのまま使うと史実の議席にならない"
                      "（validation参照）。支持政党なし・未定が3割前後いて投票先が調査時点で"
                      "決まっておらず、支持率と実際の投票行動も乖離する（例: NHK支持率では"
                      "民主28.2・自民25.7と拮抗するが、実際の比例得票率は民主42.4・自民26.7）。"
                      "基準点を史実に校正し、スライダーはそこからの増減として扱うのが"
                      "シミュレーターとして一貫する（2012年版と同じ方針）。",
            "values": actual,
            "sliderReferenceSupport": {
                "pollId": nhk["id"],
                "description": "スライダーの初期表示に使う当時の政党支持率"
                               "（NHK、2009年8月中旬報道）。未公表の政党はnull。",
                "values": {p: nhk["values"].get(p) for p in PARTY_NAMES},
                "noParty": nhk["noParty"],
            },
            "calibrationFactorFromSupport": calibration,
        },
        "validation": {
            "a_actualSharePrSeats": dict(hist_pr),
            "historicalPrSeats": dict(hist_pr),
            "historicalSmdSeats": dict(hist_smd),
            "pollBased": {pid: poll_validation(
                next(p for p in polls if p["id"] == pid)) for pid in validation_ids},
        },
    }


if __name__ == "__main__":
    main()
