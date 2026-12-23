"""
Convert bank.txt (the commentary phrase bank in a compact text form) into phrasebank.json, and
validate every line against the rules the arena's commentary tests enforce
(src/games/arena/__tests__/commentary.test.ts, commentary-walkout.test.ts) plus house style.

bank.txt format:
  == <game>                 a game key: molandak-race | chog-fight | chog-walkout | moncock-fight
  == _new/<game>            NEW pools for <game>
  == _shots/<game>          blow vocabulary for <game>
  -- <pool>                 a pool (in _new: "-- pool | needs: a,b,x | fires: ...")
  <tier> <text>             a line (tier 0..3)
  (in _shots) "-- jab" then one phrase per line; "-- kind" then "jab=jab" lines;
             "-- move:<kind>" a v3 takedown / throw / flying move ({move}, MOVES in fightLines.ts);
             "-- top:<kind>" a v6 move off the top rope (TOP_MOVES: {move} in the flying.top pools)
  # comment                 ignored
"""
import json
import re
import sys
from collections import defaultdict

SRC = sys.argv[1]
OUT = sys.argv[2]

# ---------------------------------------------------------------- parse
games = {}  # key -> {pool: [ {text,tier} ]}
newpools = defaultdict(dict)  # game -> pool -> {needs, fires, lines}
shots = defaultdict(lambda: {"SHOTS": {}, "KIND_WORD": {}})
section = None
pool = None
with open(SRC, encoding="utf-8") as f:
    for raw in f:
        line = raw.rstrip("\n").rstrip("\r")
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if line.startswith("== "):
            section = line[3:].strip()
            pool = None
            if not section.startswith("_"):
                games.setdefault(section, {})
            continue
        if line.startswith("-- "):
            head = line[3:].strip()
            if section.startswith("_new/"):
                parts = [p.strip() for p in head.split("|")]
                name = parts[0]
                meta = {"needs": [], "fires": ""}
                for p in parts[1:]:
                    if p.startswith("needs:"):
                        meta["needs"] = [x.strip() for x in p[6:].split(",") if x.strip()]
                    elif p.startswith("fires:"):
                        meta["fires"] = p[6:].strip()
                meta["lines"] = []
                newpools[section[5:]][name] = meta
                pool = name
            else:
                pool = head
                if not section.startswith("_shots/"):
                    if pool in games[section]:
                        print(f"DUP POOL {section}/{pool}")
                    games[section][pool] = []
            continue
        if section.startswith("_shots/"):
            g = section[7:]
            if pool == "kind":
                k, v = line.split("=", 1)
                shots[g]["KIND_WORD"][k.strip()] = v.strip()
            elif pool.startswith("move:"):
                shots[g].setdefault("MOVES", {}).setdefault(pool[5:], []).append(line.strip())
            elif pool.startswith("top:"):
                shots[g].setdefault("TOP", {}).setdefault(pool[4:], []).append(line.strip())
            else:
                shots[g]["SHOTS"].setdefault(pool, []).append(line.strip())
            continue
        m = re.match(r"^([0-3]) (.+)$", line)
        if not m:
            print(f"BAD LINE in {section}/{pool}: {line!r}")
            continue
        entry = {"text": m.group(2).strip(), "tier": int(m.group(1))}
        if section.startswith("_new/"):
            newpools[section[5:]][pool]["lines"].append(entry)
        else:
            games[section][pool].append(entry)

# ---------------------------------------------------------------- facts per pool
RACE_TOP = {"a", "b", "gap"}
LAPV = RACE_TOP | {"lap", "laps", "done", "togo"}
ORD4 = {"a", "b", "c", "z", "gap", "gapz"}
VARS = {
    "molandak-race": {
        "off": {"n", "trip"}, "off2": {"a", "b", "trip"},
        "early": RACE_TOP, "early.level": RACE_TOP,
        "order": ORD4, "order.wide": ORD4, "order.level": ORD4,
        "order3": ORD4, "order3.wide": ORD4, "order3.level": ORD4,
        "order2": RACE_TOP, "order2.wide": RACE_TOP, "order2.level": RACE_TOP,
        "lead": RACE_TOP, "lead.late": RACE_TOP, "duel": {"a", "b"},
        "pass": {"a", "b", "place"}, "move": {"a", "place"}, "move.last": {"a", "place"},
        "gap": RACE_TOP, "closing": RACE_TOP, "bunch": {"a", "gap"}, "bunch3": {"a", "gap"},
        "lap": LAPV, "lap.level": LAPV, "bell": LAPV, "bell.level": LAPV,
        "turn": RACE_TOP, "turn.wide": RACE_TOP, "turn.level": RACE_TOP,
        "straight": RACE_TOP, "straight.wide": RACE_TOP, "straight.level": RACE_TOP,
        "surge": {"a"}, "fade": {"a", "b"},
        "nearLine": RACE_TOP, "nearLine.closing": RACE_TOP, "nearLine.level": RACE_TOP,
        "photo": RACE_TOP, "result": RACE_TOP, "photoQuick": RACE_TOP, "line": RACE_TOP, "line.wide": RACE_TOP,
        "placings": {"b", "c"}, "placings.two": {"b"},
        "pick.lead": {"p"}, "pick.near": {"p", "pp", "gap"}, "pick.mid": {"p", "pp", "gap"}, "pick.back": {"p", "pp", "gap"},
        "pick.won": {"p", "pp"}, "pick.placed": {"p", "pp"}, "pick.lost": {"p", "pp"},
    },
}
AB = {"a", "b"}
FIGHT = {
    "intro": {"red", "blue"}, "intro.fav": {"fav", "dog"},
    # (the play-by-play's opening bell may turn to the analyst by name: {col})
    "round.first": {"round", "col"}, "round.mid": {"round"}, "round.last": {"round"},
    "feel": AB, "big": AB | {"shot"}, "combo": AB | {"n"}, "land": AB | {"shot", "kind"},
    "slip": AB | {"kind"}, "whiff": AB | {"kind"}, "block": AB | {"kind"},
    "clinch": AB, "clinch.long": set(), "taunt": AB, "control": AB, "hurt": AB,
    "stats": AB | {"la", "lb"}, "tenSecs": {"round"},
    "down": AB | {"shot"}, "up": AB | {"count"},
    "roundEnd.kd": AB | {"round", "la", "lb"}, "roundEnd.big": AB | {"round", "la", "lb"},
    "roundEnd.edge": AB | {"round", "la", "lb"}, "roundEnd.even": AB | {"round", "la", "lb"},
    "ko": AB | {"shot"}, "winner": AB | {"round"}, "replay": AB | {"shot"},
    "verdict.comeback": AB | {"la", "lb"}, "verdict.dominant": AB | {"la", "lb"},
    "verdict.war": AB | {"la", "lb"}, "verdict": AB | {"la", "lb"},
    "pick.ahead": {"p", "b", "pl", "ol"}, "pick.behind": {"p", "b", "pl", "ol"}, "pick.level": {"p", "b", "pl", "ol"},
    "pick.won": {"p"}, "pick.lost": {"p"},
}
VARS["chog-fight"] = FIGHT
VARS["moncock-fight"] = FIGHT
WV = {"a", "b", "red", "blue", "fav", "dog"}
VARS["chog-walkout"] = {k: WV for k in ["open", "red", "blue", "fav", "dog", "even", "tape", "tapeEven", "pick"]}
# (the play-by-play opens the night with the analyst by name: {col})
VARS["chog-walkout"]["open"] = WV | {"col"}

# the tier each pool is written for (lo, hi): lines outside are flagged
TIERS = {
    "molandak-race": {
        "off": (1, 2), "off2": (1, 2), "early": (0, 1), "early.level": (0, 1),
        "order": (0, 1), "order.wide": (0, 1), "order.level": (0, 1), "order3": (0, 1), "order3.wide": (0, 1),
        "order3.level": (0, 1), "order2": (0, 1), "order2.wide": (0, 1), "order2.level": (0, 1),
        "lead": (1, 2), "lead.late": (2, 3), "duel": (2, 3), "pass": (1, 2), "move": (1, 2), "move.last": (2, 2),
        "gap": (0, 2), "closing": (0, 2), "bunch": (0, 1), "bunch3": (0, 1), "lap": (0, 1), "lap.level": (1, 1),
        "bell": (2, 3), "bell.level": (2, 3), "turn": (1, 2), "turn.wide": (1, 2), "turn.level": (2, 3),
        "straight": (2, 3), "straight.wide": (1, 2), "straight.level": (2, 3), "surge": (2, 3), "fade": (1, 1),
        "nearLine": (2, 3), "nearLine.closing": (3, 3), "nearLine.level": (3, 3), "photo": (3, 3), "result": (2, 3),
        "photoQuick": (3, 3), "line": (3, 3), "line.wide": (2, 3), "placings": (0, 1), "placings.two": (0, 1),
        "pick.lead": (1, 1), "pick.near": (0, 1), "pick.mid": (0, 1), "pick.back": (0, 1), "pick.won": (1, 2),
        "pick.placed": (0, 1), "pick.lost": (0, 1),
    },
}
CT = {
    "intro": (1, 2), "intro.fav": (0, 1), "round.first": (1, 2), "round.mid": (0, 1), "round.last": (1, 2),
    "feel": (0, 0), "big": (1, 2), "combo": (1, 2), "land": (0, 0), "slip": (0, 1), "whiff": (0, 1), "block": (0, 0),
    "clinch": (0, 0), "clinch.long": (0, 1), "taunt": (1, 1), "control": (1, 2), "hurt": (2, 2), "stats": (0, 0),
    "tenSecs": (0, 1), "down": (3, 3), "up": (2, 2), "roundEnd.kd": (0, 2), "roundEnd.big": (0, 1),
    "roundEnd.edge": (0, 1), "roundEnd.even": (0, 1), "ko": (3, 3), "winner": (3, 3), "replay": (0, 1),
    "verdict.comeback": (1, 2), "verdict.dominant": (1, 2), "verdict.war": (1, 2), "verdict": (1, 2),
    "pick.ahead": (1, 1), "pick.behind": (1, 1), "pick.level": (0, 1), "pick.won": (1, 2), "pick.lost": (0, 1),
}
TIERS["chog-fight"] = CT
TIERS["moncock-fight"] = CT
TIERS["chog-walkout"] = {"open": (1, 2), "red": (2, 2), "blue": (2, 2), "fav": (1, 1), "dog": (1, 1), "even": (0, 1),
                         "tape": (1, 2), "tapeEven": (1, 2), "pick": (1, 1)}

# ---------------------------------------------------------------- worst-case fills
NAMES = {
    "molandak-race": "Saffron",
    "chog-fight": "Sugar Rush",
    "chog-walkout": "Sugar Rush",
    "moncock-fight": "Crimson Crest",
}
LONG = {
    "gap": "a length and three-quarters", "gapz": "two and three-quarter lengths", "place": "second",
    "n": "seven", "trip": "three laps", "lap": "three", "laps": "three", "done": "two", "togo": "two",
    "pp": "seventh", "kind": "hammer fist", "count": "nine", "round": "three", "la": "twenty-seven", "lb": "twenty-seven",
    "pl": "99", "ol": "99", "score": "two rounds to none", "downs": "second", "nj": "seven", "pa": "sixty percent",
    "cards": "on all three cards", "when": "back in round two", "from": "seventh", "streak": "four straight wins", "price": "twenty to one",
    # the two-person booth: the longest of the booth's short names (COMMENTARY.booth.crew), a long specialty
    "pbp": "Graham", "col": "Fiona", "spec": "counter-puncher",
}
NAME_KEYS = {"a", "b", "c", "z", "p", "red", "blue", "fav", "dog", "x", "y"}


def fill(t, game, shot, pool=""):
    def rep(m):
        k = m.group(1)
        key = k[0].lower() + k[1:]
        if key in NAME_KEYS:
            v = NAMES[game]
        elif key == "shot":
            v = shot
        elif key == "kind" and game == "moncock-fight":
            v = "overhand"
        elif key == "gap" and pool in ("result", "photoQuick", "photo"):
            v = "a short head"
        else:
            v = LONG.get(key, "x" * 12)
        if k[0].isupper():
            v = v[0].upper() + v[1:]
        return v
    return re.sub(r"\{([A-Za-z]+)\}", rep, t)


def needs(t):
    return [m[0].lower() + m[1:] for m in re.findall(r"\{([A-Za-z]+)\}", t)]


def speak_ms(text):
    words = len(text.split())
    stops = len(re.findall(r"[.!?](?=\s|$)", text))
    commas = len(re.findall(r"[,;:—]", text))
    dots = text.count("…")
    return round(440 + words * 245 + max(0, stops - 1) * 310 + commas * 240 + dots * 250)


# ---------------------------------------------------------------- roster words (all games, as the test)
ROSTER = ["Blush", "Iron Paw", "Velvet", "Spike", "Midnight", "Sugar Rush", "Brick", "Zen",
          "Crimson Crest", "Dawn Caller", "Thunder Spur", "Plume", "Saber", "Ember", "Gale", "The Baron",
          "Bolt", "Moss", "Comet", "Pudding", "Rocket", "Drift", "Quill", "Tumble", "Nova",
          "Sable", "Juniper", "Thistle", "Cinder", "Marlow", "Talon", "Wren", "Dusk", "Saffron", "Brindle"]
WORDS = set()
for n in ROSTER:
    for w in n.split():
        WORDS.add(w.lower())
WORDS.discard("the")

CHARSET = re.compile(r"^[A-Za-z0-9 ,.!?'’:…\-]+$")
NO_WIN = re.compile(r"\b(wins|won|winning|winner|victor|victory)\b(?! (that|the|this) round)", re.I)
PRONOUN = re.compile(r"\b(he|his|him|she|her|hers|himself|herself)\b", re.I)
BANNED = re.compile(r"\b(bot|bots|ai|cpu|computer|robot|robotic|algorithm)\b", re.I)
WALK_WINS = re.compile(r"\b(wins|won|winner|victory|knock(s|ed)? out|ko)\b", re.I)
TM = re.compile(r"ready to rumble|it's time!|it’s time!|let's get it on|showtime|bah gawd|business is about to pick up|boom goes|down the stretch they come|tremendous machine|oh my god|stop the damn", re.I)
MATCH_BAD = re.compile(r"\bthird\b|first four|\bthe rear\b|back marker|through the field|all three", re.I)
MATCH_SOFT = re.compile(r"\bthe field\b|\bthe pack\b|\bthe rest\b|\bthem all\b|\bthey all\b|\beveryone\b|\bthe others\b|\bchasing pack\b", re.I)
LENGTHY = re.compile(r"length|nose|\bhead\b|neck|long way", re.I)
# one general call for everyone (commentary-general.test): nobody talks to the viewer outside the pick pools
VIEWER = re.compile(r"\b(you|your|you're|yours)\b|great call|\bbets?\b|\bcash it\b", re.I)
# the Derby analyst's lull fires at any margin and on any lap: nothing about how close it is, or how far to go
ANY_MARGIN = {"colour.lull"}
CLOSENESS = re.compile(r"\b(close|tight|level|together|neck|anyone'?s|open|still to play|turning into|plenty|early|start|yet|last lap|final lap)\b", re.I)
# a top-rope move (Chog v6): said only in the pools for a move off the top (flying.climb, flying.top*, colour.top)
TOPROPE = re.compile(r"top rope|up top|off the top|climbs? the corner", re.I)
TOP_POOLS = {"flying.climb", "flying.top", "flying.top.cover", "flying.top.miss", "colour.top"}

RACE_MATCH_POOLS = {"off2", "early", "early.level", "order2", "order2.wide", "order2.level", "lead", "lead.late", "duel",
                    "gap", "closing", "lap", "lap.level", "bell", "bell.level", "turn", "turn.wide", "turn.level",
                    "straight", "straight.wide", "straight.level", "surge", "fade", "nearLine", "nearLine.closing",
                    "nearLine.level", "photo", "result", "photoQuick", "line", "line.wide", "placings.two",
                    "pick.lead", "pick.near", "pick.mid", "pick.back", "pick.won", "pick.placed", "pick.lost",
                    # the two-person booth (every one may be woven into a match race but colour.move)
                    "throw", "colour.read", "colour.read.level", "colour.lull", "colour.early", "colour.lead",
                    "colour.lead.fav", "colour.lead.outsider", "colour.gap", "colour.surge", "colour.fade"}
RACE_AFTER = {"line", "line.wide", "result", "photoQuick", "placings", "placings.two", "pick.won", "pick.placed", "pick.lost"}
FIGHT_AFTER = {"winner", "replay", "verdict.comeback", "verdict.dominant", "verdict.war", "verdict", "pick.won", "pick.lost",
               # Chog Fight v3: the pin's three and its winner, the decision's hand raise, the closing pick lines
               "pin", "winner.pin", "raise", "raise.split"}
# who may be named as leading, per race pool
LEADER = {"early": {"a"}, "order": {"a"}, "order.wide": {"a"}, "order3": {"a"}, "order3.wide": {"a"}, "order2": {"a"},
          "order2.wide": {"a"}, "lead": {"a"}, "lead.late": {"a"}, "gap": {"a"}, "closing": {"b"}, "bunch": {"a"},
          "bunch3": {"a"}, "lap": {"a"}, "bell": {"a"}, "turn": {"a"}, "turn.wide": {"a"}, "straight": {"a"},
          "straight.wide": {"a"}, "nearLine": {"a"}, "nearLine.closing": {"a"}, "fade": {"b"}, "pick.lead": {"p"}}
LEADER_RE = re.compile(r"\{([A-Za-z]+)\} (leads|in front|is in front|still leads)\b")

BUDGET = {("chog-walkout", "fav"): 2800, ("chog-walkout", "dog"): 2800, ("chog-walkout", "even"): 2800,
          ("chog-walkout", "open"): 2700}
# the walk-out's analyst lines take the billing slot (BILLING_MAX_MS in walkout.ts)
for p in ("colour.walk", "colour.spec", "colour.spec.striker", "colour.spec.wrestler", "colour.spec.flyer", "colour.spec.brawler", "colour.spec.technician"):
    BUDGET[("chog-walkout", p)] = 2800
for g in ("chog-fight", "moncock-fight"):
    for p in ("roundEnd.kd", "roundEnd.big", "roundEnd.edge", "roundEnd.even"):
        BUDGET[(g, p)] = 3200
    for p in ("verdict.comeback", "verdict.dominant", "verdict.war", "verdict"):
        BUDGET[(g, p)] = 3400

REQUIRED = {
    ("molandak-race", "line"): ["a", "gap"], ("molandak-race", "line.wide"): ["a", "gap"],
    ("molandak-race", "result"): ["a", "gap"], ("molandak-race", "photoQuick"): ["a", "gap"],
    ("molandak-race", "placings"): ["b"], ("molandak-race", "placings.two"): ["b"],
    ("chog-walkout", "red"): ["red"], ("chog-walkout", "blue"): ["blue"], ("chog-walkout", "pick"): ["a"],
}
for g in ("chog-fight", "moncock-fight"):
    REQUIRED[(g, "up")] = ["count"]
    REQUIRED[(g, "winner")] = ["a"]
for p in ("pick.lead", "pick.near", "pick.mid", "pick.back", "pick.won", "pick.placed", "pick.lost"):
    REQUIRED[("molandak-race", p)] = ["p"]

SOFT_WORDS = {0: 14, 1: 12, 2: 10, 3: 9}
BASE = {"surge.home": "surge", "surge.field": "surge", "lead.fav": "lead", "lead.outsider": "lead", "line.wire": "line",
        "line.fromBack": "line", "line.fav": "line", "line.outsider": "line", "photo.named": "photo", "straight.three": "straight",
        "decision": "winner", "down.again": "down", "control.still": "control", "card": "stats", "card.level": "stats",
        "jab": "land", "body": "land", "rail": "control", "accuracy": "stats", "count": "up", "form": "fav", "feel.early": "feel", "feel.late": "feel"}

errors = []
warns = []


def err(where, msg):
    errors.append(f"ERROR {where}: {msg}")


def warn(where, msg):
    warns.append(f"warn  {where}: {msg}")


def shot_for(game):
    if game == "moncock-fight":
        return max((s for v in shots["moncock-fight"]["SHOTS"].values() for s in v), key=len, default="a leaping overhand")
    return "a double-fisted hammer"


def check_line(game, pool, entry, allowed, is_new=False):
    t = entry["text"]
    where = f"{game}/{pool}: {t!r}"
    tier = entry["tier"]
    shot = shot_for(game)
    filled = fill(t, game, shot, pool)
    # a specialty line says whose it is (the ticker shows it on its own)
    if pool.startswith("colour.spec") and "{a}" not in t:
        err(where, "a specialty line names {a}")
    # placeholders the pool gets
    for k in needs(t):
        if k not in allowed:
            err(where, f"placeholder {{{k}}} not given to this pool")
    if re.search(r"\ban? \{[sS]hot\}", t):
        err(where, "article before {shot}")
    if not CHARSET.match(filled):
        bad = sorted(set(ch for ch in filled if not re.match(r"[A-Za-z0-9 ,.!?'’:…\-]", ch)))
        err(where, f"odd characters {bad}")
    if not re.match(r"^[A-Z]", filled):
        err(where, "starts lower-case")
    if not re.search(r"[.!?…]$", filled):
        err(where, "unpunctuated end")
    if len(filled) > 100:
        err(where, f"{len(filled)} chars filled")
    # sentence starts after a stop
    for m in re.finditer(r"[.!?] (\{[A-Za-z]+\}|[a-z]\w*)", t):
        tok = m.group(1)
        if tok.startswith("{"):
            k = tok[1:-1]
            if k[0].islower() and k not in NAME_KEYS:
                warn(where, f"lower-case placeholder {tok} starts a sentence")
        else:
            warn(where, f"lower-case word '{tok}' starts a sentence")
    plain = re.sub(r"\{[A-Za-z]+\}", " ", t).lower()
    for w in WORDS:
        rx = rf"\b{re.escape(w)}\b" if len(w) <= 3 else rf"\b{re.escape(w)}"
        if re.search(rx, plain):
            err(where, f"uses roster word '{w}'")
    if PRONOUN.search(plain):
        err(where, "gendered pronoun")
    if BANNED.search(plain):
        err(where, "banned word (bot/AI/CPU/computer)")
    if TM.search(t):
        err(where, "catchphrase / trademark")
    if not pool.startswith("pick") and VIEWER.search(t):
        err(where, "talks to the viewer (you / your / bet)")
    if game == "molandak-race" and pool in ANY_MARGIN and CLOSENESS.search(t):
        err(where, "a line said at any margin and lap that claims how close it is or how far to go")
    if game == "chog-fight":
        if pool in TOP_POOLS and not TOPROPE.search(t):
            err(where, "a top-rope pool line that doesn't say the top rope")
        if pool not in TOP_POOLS and TOPROPE.search(t):
            err(where, "top-rope words outside the top-rope pools")
    if re.search(r"\bblood|\bkill|\bmurder|\bdie\b|\bdead\b|\bdeath", plain) and "dead level" not in plain and "dead even" not in plain and "dead last" not in plain:
        warn(where, "family-friendly?")
    words = len(filled.split())
    if words > SOFT_WORDS[tier] + (2 if pool in ("order", "order.wide", "order.level") else 0):
        warn(where, f"{words} words at tier {tier}")
    lo, hi = TIERS.get(game, {}).get(pool, (0, 3))
    if not is_new and not (lo <= tier <= hi):
        warn(where, f"tier {tier} outside {lo}-{hi}")
    req = REQUIRED.get((game, pool), [])
    got = needs(t)
    for r in req:
        if r not in got:
            err(where, f"needs {{{r}}}")
    # case-sensitive margin in the photo result lines, count in up
    if game == "molandak-race" and pool in ("result", "photoQuick") and "{Gap}" in t:
        err(where, "{Gap} must be lower-case here")
    if pool == "up" and "{Count}" in t:
        err(where, "{Count} must be lower-case")
    b = BUDGET.get((game, pool))
    if b is not None and speak_ms(filled) > b:
        err(where, f"{speak_ms(filled)} ms > {b}")
    base = BASE.get(pool, pool)
    if game == "molandak-race":
        before = base not in RACE_AFTER
        if (before or pool == "photo") and NO_WIN.search(filled):
            err(where, "result word before the line")
        has_photo = re.search(r"photo", t, re.I)
        if pool == "photo" and not has_photo:
            err(where, "photo line without 'photo'")
        if base not in ("photo", "result", "photoQuick") and has_photo:
            err(where, "'photo' outside photo pools")
        if pool == "photo" and re.search(r"\{[ab]\}", t, re.I) and not is_new:
            err(where, "photo line names a runner ({a} is always the winner)")
        if pool == "photo" and "{gap}" in t.lower():
            err(where, "photo line states the margin")
        for m in LEADER_RE.finditer(t):
            k = m.group(1)
            k = k[0].lower() + k[1:]
            if k in NAME_KEYS and k not in LEADER.get(base, set()):
                err(where, f"{{{k}}} named as leading in {pool}")
        if base in ("gap", "closing"):
            if LENGTHY.search(plain):
                err(where, "length/neck/head/nose outside {gap}")
        if base in RACE_MATCH_POOLS and pool != "surge.field":
            if MATCH_BAD.search(plain):
                err(where, "match-race word")
            if MATCH_SOFT.search(plain):
                warn(where, "field word in a pool that fires in match races")
        if pool.startswith("order3") and "{c}" in t and "{z}" in t:
            err(where, "order3: {c} and {z} are the same runner")
    if game in ("chog-fight", "moncock-fight"):
        before = base not in FIGHT_AFTER
        if before and NO_WIN.search(filled):
            err(where, "result word before the KO")
        if pool == "pick.won" and re.search(r"luck|stopped|not your|beaten", t, re.I):
            err(where, "pick.won reads as a loss")
        if game == "moncock-fight" and re.search(r"\bcanvas\b", plain):
            warn(where, "Moncock fights on sand, not canvas")
        if game == "moncock-fight" and re.search(r"\bring\b", plain) and "ring generalship" not in plain:
            warn(where, "Moncock is a pit, not a ring")
    if game == "chog-walkout":
        if WALK_WINS.search(plain):
            err(where, "walk-out result word")
        if pool in ("even", "tapeEven") and re.search(r"favourite|favoured|underdog|outsider|money", plain):
            err(where, "billing word in an even line")
        if re.search(r"favourite|money is on|money's on|favoured", t, re.I):
            if pool not in ("fav", "tape") and "{fav}" not in t.lower():
                err(where, "favourite billing without the favourite's name")
        if re.search(r"underdog|outsider", t, re.I) and not re.search(r"favourite|favoured|money", t, re.I):
            if pool not in ("dog",) and "{dog}" not in t.lower():
                err(where, "underdog billing without the underdog's name")
        if pool == "fav" and re.search(r"underdog|outsider", t, re.I):
            err(where, "fav line bills the underdog")
        if pool == "dog" and re.search(r"favourite|favoured|money", t, re.I):
            err(where, "dog line bills the favourite")


for game, pools in games.items():
    allowed_all = VARS[game]
    seen = {}
    for pool, lines in pools.items():
        if pool not in allowed_all:
            err(f"{game}/{pool}", "unknown pool key")
            continue
        for e in lines:
            check_line(game, pool, e, allowed_all[pool])
            if e["text"] in seen:
                warn(f"{game}/{pool}", f"duplicate of {seen[e['text']]}: {e['text']!r}")
            seen[e["text"]] = pool
        texts = [e["text"] for e in lines]
        if len(set(texts)) != len(texts):
            err(f"{game}/{pool}", "duplicate line in pool")
    missing = set(allowed_all) - set(pools)
    if missing:
        err(game, f"missing pools {sorted(missing)}")

for game, pools in newpools.items():
    base = game if game in VARS else "chog-fight"
    for pool, meta in pools.items():
        allowed = set(meta["needs"])
        root = pool.split(".")[0]
        for e in meta["lines"]:
            check_line(game, pool if pool in VARS[base] else pool, e, allowed | ({"a", "b"} if not allowed else set()), is_new=True)

# shots
for g, s in shots.items():
    for kind, lst in [*s["SHOTS"].items(), *(("move:" + k, v) for k, v in s.get("MOVES", {}).items()), *(("top:" + k, v) for k, v in s.get("TOP", {}).items())]:
        for ph in lst:
            plain = ph.lower()
            for w in WORDS:
                rx = rf"\b{re.escape(w)}\b" if len(w) <= 3 else rf"\b{re.escape(w)}"
                if re.search(rx, plain):
                    err(f"_shots/{g}/{kind}", f"'{ph}' uses roster word '{w}'")
            if not re.match(r"^(a|an|the) ", ph):
                err(f"_shots/{g}/{kind}", f"'{ph}' needs its article")
            if ph.startswith("a ") and re.match(r"a [aeiou]", ph):
                err(f"_shots/{g}/{kind}", f"'{ph}' article")
            # (a plain move never says the top rope; a top move's {shot} adds "off the top" in fight.ts)
            if TOPROPE.search(ph):
                err(f"_shots/{g}/{kind}", f"'{ph}' says the top rope")

# ---------------------------------------------------------------- report
def count(game):
    return sum(len(v) for v in games[game].values())


for e in errors:
    print(e)
print(f"\n{len(errors)} errors, {len(warns)} warnings")
if "-w" in sys.argv:
    for w in warns:
        print(w)

for game, pools in games.items():
    small = [f"{p}={len(v)}" for p, v in pools.items() if len(v) < 6]
    tiers = defaultdict(int)
    for v in pools.values():
        for e in v:
            tiers[e["tier"]] += 1
    print(f"{game}: {len(pools)} pools, {count(game)} lines, tiers {dict(sorted(tiers.items()))}" + (f"  UNDER 6: {small}" if small else ""))
nn = sum(len(m["lines"]) for ps in newpools.values() for m in ps.values())
print(f"_newPools: {sum(len(p) for p in newpools.values())} pools, {nn} lines")

# short lines where the schedule needs them (ms, worst-case fill)
def shorts(game, pool, limit):
    return sum(1 for e in games[game].get(pool, []) if speak_ms(fill(e["text"], game, shot_for(game), pool)) <= limit)

for g in ("chog-fight", "moncock-fight"):
    print(f"{g}: ko lines <=1500ms: {shorts(g, 'ko', 1500)}; up <=1500ms: {shorts(g, 'up', 1500)}")
print(f"race: photo <=1200ms: {shorts('molandak-race', 'photo', 1200)}; result <=2000ms: {shorts('molandak-race', 'result', 2000)}; photoQuick <=2600: {shorts('molandak-race', 'photoQuick', 2600)}; nearLine <=1800: {shorts('molandak-race', 'nearLine', 1800)}")
for g in ("chog-fight", "moncock-fight"):
    print(f"{g}: intro lines <=2900ms (two 2-word names): {shorts(g, 'intro', 2900)}/{len(games[g]['intro'])}")
print(f"walkout: open <=2700: {shorts('chog-walkout', 'open', 2700)}/{len(games['chog-walkout']['open'])}")

ABOUT = {
    "what": "Commentary lines for the simp arena live games, by game and pool. Each line: text with {placeholders} and the tier (heat) it is written for.",
    "tiers": {"0": "steady: informative, normal run of play", "1": "lifted: something is building", "2": "surge: a takeover, a big move or shot", "3": "peak: finish, photo, knockdown, KO, result"},
    "pools": "The keys of molandak-race / chog-fight / chog-walkout / moncock-fight are EXACTLY the engine's pool keys (raceLines.ts, fightLines.ts, walkout.ts; Moncock mirrors fightLines.ts) with the engine's placeholders, so each list can replace the pool's templates as-is (map to .text).",
    "newPools": "_newPools holds NEW pools (and their lines) the engine does not request yet: each lists the facts it needs and when it should fire. Never dealt until wired.",
    "shots": "_shots: blow vocabulary (SHOTS / KIND_WORD, as in fightLines.ts) for Moncock's boxing booth, plus optional extra Chog phrases, Chog Fight v3's MOVES ({move}: takedowns, throws and flying moves by kind) and Chog v6's TOP ({move} for a move off the top rope).",
    "booth": "The two-person booth (v0.6): every call is said by the play-by-play ('pbp') or the analyst ('colour'), COMMENTARY.booth in commentary/config.ts. The colour.* pools and throw are woven into the silences by commentary/booth.ts. {pbp} / {col} are the booth's own names, {spec} a fighter's specialty.",
    "docs": ".claude/skills/live-commentary/SKILL.md and references/intensity-map.md",
}
out = {"_about": ABOUT}
for g in ("molandak-race", "chog-fight", "chog-walkout", "moncock-fight"):
    out[g] = games[g]
out["_newPools"] = {g: p for g, p in newpools.items()}
out["_shots"] = {g: s for g, s in shots.items()}
with open(OUT, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=1)
    f.write("\n")
print("wrote", OUT)
