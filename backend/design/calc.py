"""BOM arithmetic: sizes in, weight / area / whole pipes and sheets out. No database access here.

All sizes are in millimetres. "Net" is what ends up in the product; "with wastage" is what is needed.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass

COUNT = "count"
SQUARE_PIPE = "square_pipe"
RECT_PIPE = "rect_pipe"
ROUND_PIPE = "round_pipe"
ROUND_BAR = "round_bar"
SQUARE_BAR = "square_bar"
FLAT = "flat"
ANGLE = "angle"
SHEET = "sheet"
MESH = "mesh"
POWDER = "powder"

LENGTH_FORMS = {SQUARE_PIPE, RECT_PIPE, ROUND_PIPE, ROUND_BAR, SQUARE_BAR, FLAT, ANGLE}
SHEET_FORMS = {SHEET, MESH}
SHAPED_FORMS = LENGTH_FORMS | SHEET_FORMS

KERF_MM = 3  # metal lost to the blade on each cut


@dataclass
class Shape:
    form: str = COUNT
    a: float = 0  # outside size, width or diameter
    b: float = 0  # second side of a rectangular pipe, flat or angle
    t: float = 0  # wall or sheet thickness
    density: float = 7850  # kg per m3
    unit_weight: float = 0  # kg per metre (or per m2) from the supplier's chart; 0 = calculate
    stock_length: float = 0
    stock_width: float = 0
    microns: float = 0  # powder only


def section_mm2(s: Shape) -> float:
    if s.form == SQUARE_PIPE:
        return s.a**2 - (s.a - 2 * s.t) ** 2
    if s.form == RECT_PIPE:
        return s.a * s.b - (s.a - 2 * s.t) * (s.b - 2 * s.t)
    if s.form == ROUND_PIPE:
        return math.pi / 4 * (s.a**2 - (s.a - 2 * s.t) ** 2)
    if s.form == ROUND_BAR:
        return math.pi / 4 * s.a**2
    if s.form == SQUARE_BAR:
        return s.a**2
    if s.form == FLAT:
        return s.a * s.t
    if s.form == ANGLE:
        return (s.a + s.b - s.t) * s.t
    return 0


def outside_mm(s: Shape) -> float:
    """Painted length around the section."""
    return {
        SQUARE_PIPE: 4 * s.a,
        RECT_PIPE: 2 * (s.a + s.b),
        ROUND_PIPE: math.pi * s.a,
        ROUND_BAR: math.pi * s.a,
        SQUARE_BAR: 4 * s.a,
        FLAT: 2 * (s.a + s.t),
        ANGLE: 2 * (s.a + s.b),
    }.get(s.form, 0)


def unit_weight(s: Shape) -> float:
    """kg per metre for pipes and bars, kg per m2 for sheet and mesh."""
    if s.unit_weight:
        return s.unit_weight
    if s.form in LENGTH_FORMS:
        return section_mm2(s) * s.density / 1e6
    if s.form == SHEET:
        return s.t * s.density / 1000
    return 0


def shape_problem(s: Shape) -> str:
    """Why this material's size can't be used, or ''."""
    if s.form in (SQUARE_PIPE, RECT_PIPE, ROUND_PIPE):
        smallest = min(s.a, s.b) if s.form == RECT_PIPE else s.a
        if smallest <= 0 or s.t <= 0:
            return "Enter the outside size and wall thickness."
        if 2 * s.t >= smallest:
            return "The wall is too thick for this pipe size."
    elif s.form in (ROUND_BAR, SQUARE_BAR) and s.a <= 0:
        return "Enter the size."
    elif s.form == FLAT and (s.a <= 0 or s.t <= 0):
        return "Enter the width and thickness."
    elif s.form == ANGLE and (s.a <= 0 or s.b <= 0 or s.t <= 0 or s.t >= min(s.a, s.b)):
        return "Enter both sides and a thickness smaller than them."
    elif s.form == SHEET and s.t <= 0:
        return "Enter the thickness."
    elif s.form == MESH and s.unit_weight <= 0:
        return "Enter the mesh weight in kg per square metre, from the supplier."
    elif s.form == POWDER and (s.microns <= 0 or s.density <= 0):
        return "Enter the coating thickness and powder density."
    if s.form in SHAPED_FORMS and s.density <= 0:
        return "Enter the material's density."
    return ""


@dataclass
class Piece:
    length: float
    width: float = 0
    count: int = 1


def net_weight(s: Shape, pieces: list[Piece]) -> float:
    if s.form in LENGTH_FORMS:
        return sum(p.length * p.count for p in pieces) / 1000 * unit_weight(s)
    if s.form in SHEET_FORMS:
        return sum(p.length * p.width * p.count for p in pieces) / 1e6 * unit_weight(s)
    return 0


def painted_area(s: Shape, pieces: list[Piece]) -> float:
    """m2 to be coated: the outside of pipes and bars, both faces of sheet. Mesh is left out."""
    if s.form in LENGTH_FORMS:
        return sum(p.length * p.count for p in pieces) * outside_mm(s) / 1e6
    if s.form == SHEET:
        return 2 * sum(p.length * p.width * p.count for p in pieces) / 1e6
    return 0


def powder_kg(s: Shape, area_m2: float, loss_percent: float) -> float:
    """Powder to buy for an area. Loss is the share of sprayed powder that misses the part."""
    return area_m2 * s.microns * s.density / 1e6 / (1 - min(loss_percent, 95) / 100)


def stock_weight(s: Shape) -> float:
    """kg in one full pipe, bar or sheet."""
    if s.form in LENGTH_FORMS:
        return s.stock_length / 1000 * unit_weight(s)
    if s.form in SHEET_FORMS:
        return s.stock_length * s.stock_width / 1e6 * unit_weight(s)
    return 0


# ---------------------------------------------------------------- whole pipes


@dataclass
class Plan:
    count: int = 0
    problem: str = ""


def _best_fit(cuts: list[float], stock: float) -> int:
    """Each cut goes in the fullest pipe that still has room."""
    left: list[float] = []
    for cut in cuts:
        best = -1
        for i, room in enumerate(left):
            if room >= cut and (best < 0 or room < left[best]):
                best = i
        if best < 0:
            left.append(stock)
            best = len(left) - 1
        left[best] -= cut + KERF_MM
    return len(left)


def bars_needed(pieces: list[Piece], sets: int, stock: float) -> Plan:
    """Full pipes to cut `sets` products. Tries several cutting orders and keeps the best."""
    if stock <= 0 or not pieces:
        return Plan()
    longest = max(p.length for p in pieces)
    if longest > stock:
        return Plan(problem=f"A {longest:g} mm piece is longer than the {stock:g} mm pipe or bar.")
    one = sorted((p.length for p in pieces for _ in range(p.count)), reverse=True)
    total = sum(length + KERF_MM for length in one) * sets
    least = math.ceil(round(total / (stock + KERF_MM), 6))
    n = len(one) * sets
    if n > 3000:
        # Repeat the plan of a smaller batch instead of laying out thousands of cuts.
        batch = max(1, 1500 // len(one))
        if batch >= sets:
            return Plan(count=least)
        full = bars_needed(pieces, batch, stock).count
        rest = sets % batch
        return Plan(count=full * (sets // batch) + (bars_needed(pieces, rest, stock).count if rest else 0))
    best = _best_fit(sorted(one * sets, reverse=True), stock)
    # Cutting product by product is often the tidiest plan for a repeat order.
    for group in range(1, min(sets, 6) + 1):
        whole, rest = divmod(sets, group)
        count = whole * _best_fit(sorted(one * group, reverse=True), stock)
        if rest:
            count += _best_fit(sorted(one * rest, reverse=True), stock)
        best = min(best, count)
    rng = random.Random(7)  # same input, same answer
    cuts = sorted(one * sets, reverse=True)
    for _ in range(min(60, 1_500_000 // max(1, n * best))):
        if best <= least:
            break
        shuffled = sorted(cuts, key=lambda c: c * rng.uniform(0.6, 1.4), reverse=True)
        best = min(best, _best_fit(shuffled, stock))
    return Plan(count=best)


# ---------------------------------------------------------------- whole sheets


def _pack(rects: list[tuple[float, float]], sheet_l: float, sheet_w: float, long_split: bool) -> int:
    """Guillotine cutting with rotation: every cut runs edge to edge, as on a shearing machine."""
    sheets: list[list[tuple[float, float]]] = []
    for length, width in rects:
        choice = None
        for si, free in enumerate(sheets):
            for fi, (fl, fw) in enumerate(free):
                for pl, pw in {(length, width), (width, length)}:
                    if pl <= fl and pw <= fw:
                        score = (min(fl - pl, fw - pw), fl * fw - pl * pw)
                        if choice is None or score < choice[0]:
                            choice = (score, si, fi, pl, pw)
        if choice is None:
            sheets.append([(sheet_l, sheet_w)])
            fits = [(pl, pw) for pl, pw in ((length, width), (width, length)) if pl <= sheet_l and pw <= sheet_w]
            pl, pw = min(fits, key=lambda f: min(sheet_l - f[0], sheet_w - f[1]))
            choice = ((0, 0), len(sheets) - 1, 0, pl, pw)
        _, si, fi, pl, pw = choice
        fl, fw = sheets[si].pop(fi)
        rest_l, rest_w = fl - pl - KERF_MM, fw - pw - KERF_MM
        if long_split:
            parts = [(rest_l, fw), (pl, rest_w)]
        else:
            parts = [(rest_l, pw), (fl, rest_w)]
        sheets[si].extend(p for p in parts if p[0] > 0 and p[1] > 0)
    return len(sheets)


def _per_sheet(length: float, width: float, sheet_l: float, sheet_w: float) -> int:
    def grid(pl, pw):
        return math.floor((sheet_l + KERF_MM) / (pl + KERF_MM)) * math.floor((sheet_w + KERF_MM) / (pw + KERF_MM))

    return max(grid(length, width), grid(width, length))


def sheets_needed(pieces: list[Piece], sets: int, stock_l: float, stock_w: float) -> Plan:
    if stock_l <= 0 or stock_w <= 0 or not pieces:
        return Plan()
    for p in pieces:
        if not ((p.length <= stock_l and p.width <= stock_w) or (p.width <= stock_l and p.length <= stock_w)):
            return Plan(problem=f"A {p.length:g} × {p.width:g} mm piece does not fit on a {stock_l:g} × {stock_w:g} mm sheet.")
    # Same-size pieces on their own sheets: always possible, so never worse than this.
    best = sum(math.ceil(p.count * sets / _per_sheet(p.length, p.width, stock_l, stock_w)) for p in pieces)
    area = sum(p.length * p.width * p.count for p in pieces) * sets
    least = math.ceil(round(area / (stock_l * stock_w), 6))
    n = sum(p.count for p in pieces) * sets
    if best <= least or n > 400:
        return Plan(count=best)
    rects = [(p.length, p.width) for p in pieces for _ in range(p.count * sets)]
    for order in (lambda r: -r[0] * r[1], lambda r: -max(r), lambda r: -min(r)):
        ordered = sorted(rects, key=order)
        for long_split in (True, False):
            best = min(best, _pack(ordered, stock_l, stock_w, long_split))
    return Plan(count=best)
