#!/usr/bin/env python3
"""Analyze COP opcode usage patterns in extracted actor/asm files."""

import re
import json
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXTRACTED = ROOT / "extracted"

COP_RE = re.compile(r"COP\s*\[\s*([0-9A-Fa-f]{2})\s*\]", re.I)
BRA_RE = re.compile(r"\bBRA\b", re.I)

# System file patterns
SYSTEM_FILES = {
    "chunk_038000": EXTRACTED / "system" / "chunk_038000.asm",
    "chunk_048000": EXTRACTED / "system" / "chunk_048000.asm",
    "chunk_008000": EXTRACTED / "system" / "chunk_008000.asm",
}
ACTOR_04B_RE = re.compile(r"actor_04B", re.I)


def iter_asm_files():
    for p in EXTRACTED.rglob("*.asm"):
        yield p


def classify_file(path: Path) -> str:
    rel = path.relative_to(EXTRACTED).as_posix()
    if "system/chunk_038000" in rel:
        return "chunk_038000"
    if "system/chunk_048000" in rel:
        return "chunk_048000"
    if ACTOR_04B_RE.search(path.name):
        return "actor_04B"
    if path.name.startswith("actor_"):
        return "actor"
    if "system/" in rel:
        return "system_other"
    return "other"


def extract_opcodes(text: str) -> list[str]:
    return [m.group(1).upper() for m in COP_RE.finditer(text)]


def find_adjacent_pairs(opcodes: list[str], a: str, b: str, max_gap: int = 0) -> int:
    """Count a followed by b within max_gap intervening COPs (0 = immediate)."""
    count = 0
    for i, op in enumerate(opcodes):
        if op != a:
            continue
        for j in range(i + 1, min(i + 2 + max_gap, len(opcodes))):
            if opcodes[j] == b:
                count += 1
                break
    return count


def scan_file_pairs(path: Path, pairs: list[tuple[str, str, int]]) -> dict:
    text = path.read_text(encoding="utf-8", errors="replace")
    ops = extract_opcodes(text)
    result = {}
    for a, b, gap in pairs:
        key = f"{a}+{b}" if gap == 0 else f"{a}..{b}(gap<={gap})"
        result[key] = find_adjacent_pairs(ops, a, b, gap)
    return result, ops


def scan_idle_loop(text: str) -> bool:
    """COP [CB] followed by BRA within ~5 lines before next label."""
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if not COP_RE.search(line) or "[CB]" not in line.upper().replace(" ", ""):
            # also match COP [CB] without parens
            m = re.search(r"COP\s*\[\s*CB\s*\]", line, re.I)
            if not m:
                continue
        # look ahead for BRA within 3 lines
        for j in range(i + 1, min(i + 4, len(lines))):
            if BRA_RE.search(lines[j]):
                return True
    return False


def main():
    # --- 1. Opcode usage by file category ---
    opcode_files: dict[str, set[str]] = defaultdict(set)
    opcode_counts: Counter[str] = Counter()
    file_ops: dict[str, list[str]] = {}
    category_ops: dict[str, Counter[str]] = defaultdict(Counter)

    idle_loop_files = 0
    pair_totals: Counter[str] = Counter()

    pairs_to_check = [
        ("51", "52", 0),
        ("44", "22", 0),
        ("80", "97", 0),
        ("DB", "DC", 0),
        ("EB", "EC", 0),
        ("ED", "EF", 0),
        ("EE", "F0", 0),
        ("51", "52", 5),  # within bracket
        ("80", "97", 3),
        ("44", "22", 3),
    ]

    cb_bra_files = 0
    cb_then_bra = 0

    for path in iter_asm_files():
        cat = classify_file(path)
        text = path.read_text(encoding="utf-8", errors="replace")
        ops = extract_opcodes(text)
        rel = path.relative_to(EXTRACTED).as_posix()
        file_ops[rel] = ops

        for op in ops:
            opcode_counts[op] += 1
            opcode_files[op].add(rel)
            category_ops[cat][op] += 1

        if scan_idle_loop(text):
            cb_bra_files += 1
            if cat == "actor":
                cb_then_bra += 1

        pf, _ = scan_file_pairs(path, pairs_to_check)
        for k, v in pf.items():
            pair_totals[k] += v

    # --- 2. System-only vs general ---
    all_actor_files = {r for r, ops in file_ops.items() if "actor_" in r and "actor_04B" not in r}
    system_only = []
    general_use = []
    system_heavy = []

    for op in sorted(opcode_files.keys(), key=lambda x: int(x, 16)):
        files = opcode_files[op]
        actor_bank_count = len({f.split("/")[0] for f in files if f.startswith(tuple(
            p.name for p in EXTRACTED.iterdir() if p.is_dir() and p.name != "system"
        )) and "actor_" in f})
        in_038 = any("chunk_038000" in f for f in files)
        in_048 = any("chunk_048000" in f for f in files)
        in_04b = any("actor_04B" in f for f in files)
        actor_only = all(f.startswith(("system/",)) or "actor_04B" in f for f in files if "actor_" in f or "system/" in f)
        non_system = [f for f in files if not f.startswith("system/") and "actor_04B" not in f]

        info = {
            "op": op,
            "total": opcode_counts[op],
            "files": len(files),
            "banks": len({f.split("/")[0] for f in non_system}),
            "in_038": in_038,
            "in_048": in_048,
            "in_04b": in_04b,
            "non_system_files": len(non_system),
        }

        # system-only: appears ONLY in system chunks or actor_04B*
        sys_files = {f for f in files if f.startswith("system/") or "actor_04B" in f}
        if files == sys_files or (non_system == [] and len(files) > 0):
            system_only.append(info)
        elif info["banks"] >= 3:
            general_use.append(info)
        elif in_038 or in_048 or in_04b:
            system_heavy.append(info)

    # --- 3. Bigrams / trigrams in actor files ---
    bigram = Counter()
    trigram = Counter()
    for rel, ops in file_ops.items():
        if "actor_" not in rel:
            continue
        for i in range(len(ops) - 1):
            bigram[(ops[i], ops[i + 1])] += 1
        for i in range(len(ops) - 2):
            trigram[(ops[i], ops[i + 1], ops[i + 2])] += 1

    # --- 4. Handler epilogues in chunk_008000 ---
    chunk8 = SYSTEM_FILES["chunk_008000"].read_text(encoding="utf-8", errors="replace")

    # Find handler blocks between labels after jump table
    handler_epilogue = {"RTI": 0, "PLA_PLA_RTL": 0, "RTL_direct": 0, "JMP_skip": 0, "other": 0}
    handler_blocks = re.split(r"(?=^code_[0-9A-Fa-f]+)", chunk8, flags=re.M)
    handler_end_patterns = []

    for block in handler_blocks:
        if not block.strip().startswith("code_"):
            continue
        label = block.split()[0].rstrip("{").rstrip(":")
        # last 15 lines of handler
        tail = "\n".join(block.strip().splitlines()[-20:])
        if re.search(r"\bRTI\b", tail) and not re.search(r"PLA\s*\n\s*PLA\s*\n\s*RTL", tail, re.I):
            handler_epilogue["RTI"] += 1
            handler_end_patterns.append((label, "RTI"))
        elif re.search(r"PLA\s*\n\s*PLA\s*\n\s*RTL", tail, re.I | re.M):
            handler_epilogue["PLA_PLA_RTL"] += 1
            handler_end_patterns.append((label, "PLA_PLA_RTL"))
        elif re.search(r"\bRTL\b", tail):
            handler_epilogue["RTL_direct"] += 1
            handler_end_patterns.append((label, "RTL_direct"))
        elif "code_009F00" in tail or "code_009F07" in tail:
            handler_epilogue["JMP_skip"] += 1
            handler_end_patterns.append((label, "JMP_skip"))

    # Map handlers to opcodes via jump table
    jt_match = re.search(r"code_list_009F10\s*\{([^}]+)\}", chunk8, re.S)
    op_to_handler = {}
    if jt_match:
        entries = re.findall(r"(\w+|#\$[0-9A-Fa-f]+)", jt_match.group(1))
        for i, ent in enumerate(entries):
            if ent.startswith("#$FFFF"):
                continue
            op_to_handler[f"{i:02X}"] = ent

    # Classify RTI vs yield by opcode from copdef
    copdef = json.loads((ROOT / "us" / "copdef.json").read_text())
    halt_ops = {k.upper() for k, v in copdef.items() if v.get("halt")}

    # Parse handler endings more precisely
    rti_handlers = []
    yield_handlers = []
    for block in handler_blocks:
        if not block.strip().startswith("code_"):
            continue
        label = block.split()[0].rstrip("{").rstrip(":")
        tail_lines = block.strip().splitlines()[-8:]
        tail = "\n".join(tail_lines)
        if re.search(r"PLA\s*\n\s*PLA\s*\n\s*RTL", tail, re.I | re.M):
            yield_handlers.append(label)
        elif re.search(r"\bRTI\b", tail):
            rti_handlers.append(label)

    rti_ops = [op for op, h in op_to_handler.items() if h in rti_handlers]
    yield_ops = [op for op, h in op_to_handler.items() if h in yield_handlers]

    # --- 5. Operand reading patterns ---
    lda_2c = len(re.findall(r"LDA\s*\[\s*\$2C\s*\]", chunk8, re.I))
    inc_2c = len(re.findall(r"INC\s+\$2C", chunk8, re.I))
    inc_2c_2 = len(re.findall(r"INC\s+\$2C\s*\n\s*INC\s+\$2C", chunk8, re.I | re.M))
    jmp_9f00 = len(re.findall(r"JMP\s+\$&code_009F00|JML\s+\$&code_009F00", chunk8, re.I))
    jmp_9f07 = len(re.findall(r"JMP\s+\$&code_009F07|JML\s+\$&code_009F07", chunk8, re.I))

    # handlers using LDA [$2C]
    handlers_with_lda2c = []
    for block in handler_blocks:
        if not block.strip().startswith("code_"):
            continue
        label = block.split()[0].rstrip("{").rstrip(":")
        if re.search(r"LDA\s*\[\s*\$2C\s*\]", block, re.I):
            handlers_with_lda2c.append(label)

    # --- Output ---
    print("=" * 70)
    print("COP PATTERN ANALYSIS")
    print("=" * 70)

    print("\n## 1. Requested opcode pair patterns (all extracted .asm)")
    for key in sorted(pair_totals.keys()):
        print(f"  {key}: {pair_totals[key]}")

    print(f"\n  COP [CB] + BRA idle-loop files: {cb_bra_files} total ({cb_then_bra} in regular actors)")

    # 51 without 52?
    s51 = opcode_counts["51"]
    s52 = opcode_counts["52"]
    paired = pair_totals.get("51+52", 0)
    print(f"\n  step_begin [51]: {s51}, step_end [52]: {s52}, immediate pairs: {paired}")
    print(f"  [51] without nearby [52] (approx): {s51 - pair_totals.get('51..52(gap<=5)', 0)}")

    print("\n## 2. Top 30 opcode bigrams (actor files only)")
    for (a, b), c in bigram.most_common(30):
        print(f"  [{a}]+[{b}]: {c}")

    print("\n## 3. Top 20 opcode trigrams (actor files only)")
    for t, c in trigram.most_common(20):
        print(f"  [{t[0]}]+[{t[1]}]+[{t[2]}]: {c}")

    print(f"\n## 4. System-only opcodes ({len(system_only)} ops — all sites in system/ or actor_04B*)")
    for info in sorted(system_only, key=lambda x: int(x["op"], 16)):
        print(f"  [{info['op']}] uses={info['total']} files={info['files']}")

    print(f"\n## 5. General-use opcodes (3+ content banks, {len(general_use)} ops)")
    for info in sorted(general_use, key=lambda x: -x["total"])[:40]:
        print(f"  [{info['op']}] uses={info['total']} banks={info['banks']} files={info['files']}")

    print(f"\n## 6. System-heavy opcodes (mixed but tied to 038/048/04B)")
    for info in sorted(system_heavy, key=lambda x: -x["total"])[:25]:
        flags = []
        if info["in_038"]: flags.append("038")
        if info["in_048"]: flags.append("048")
        if info["in_04b"]: flags.append("04B")
        print(f"  [{info['op']}] uses={info['total']} non_sys={info['non_system_files']} flags={','.join(flags)}")

    print("\n## 7. Handler epilogue summary (chunk_008000.asm)")
    for k, v in handler_epilogue.items():
        print(f"  {k}: {v}")
    print(f"  RTI handlers mapped to ops: {len(rti_ops)}")
    print(f"  Yield (PLA PLA RTL) handlers mapped to ops: {len(yield_ops)}")

    print("\n  Yield ops (first 40):")
    print("  ", " ".join(f"[{o}]" for o in sorted(yield_ops, key=lambda x: int(x, 16))[:40]))

    print("\n## 8. Operand consumption patterns (chunk_008000.asm)")
    print(f"  LDA [$2C]: {lda_2c}")
    print(f"  INC $2C: {inc_2c}")
    print(f"  INC $2C x2 (word skip): {inc_2c_2}")
    print(f"  JMP code_009F00 (skip 2 bytes): {jmp_9f00}")
    print(f"  JMP code_009F07 (skip 4 bytes): {jmp_9f07}")
    print(f"  Handlers with LDA [$2C]: {len(handlers_with_lda2c)}")

    # Combinatorial families
    print("\n## 9. Combinatorial opcode variant usage")
    families = {
        "anim_setup 80-87": ["80", "81", "82", "83", "84", "85", "86", "87"],
        "actor_spawn A2-A8": ["A2", "A3", "A4", "A5", "A6", "A7", "A8"],
        "actor_spawn_render A9-B1": ["A9", "AA", "AB", "AC", "AD", "AE", "AF", "B0", "B1"],
        "script_yield CB-D0": ["CB", "CC", "CD", "CE", "CF", "D0"],
        "party_swap ED-F0": ["ED", "EE", "EF", "F0"],
        "party_step EA-EC": ["EA", "EB", "EC"],
        "smooth_move DA-DC": ["DA", "DB", "DC"],
        "facing DD-E2": ["DD", "DE", "DF", "E0", "E1", "E2"],
        "party_ai E3-E9": ["E3", "E4", "E5", "E6", "E7", "E8", "E9"],
    }
    for name, ops in families.items():
        counts = [opcode_counts.get(o, 0) for o in ops]
        print(f"  {name}: " + ", ".join(f"[{o}]={c}" for o, c in zip(ops, counts)))


if __name__ == "__main__":
    main()
