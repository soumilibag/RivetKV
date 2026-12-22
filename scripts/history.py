"""Exact bounded linearizability check for one initially absent byte register."""
from dataclasses import dataclass
from functools import lru_cache


@dataclass(frozen=True)
class Operation:
    start: int
    end: int
    method: str
    # GET result (None for missing), PUT input, or None for DELETE.
    value: bytes | None


def linearizable(ops):
    """Search sequential orders respecting all completed-before-invoked edges.

    Each op must be a completed logical request. A retry has one interval
    starting at its first invocation and ending at the definitive response.
    Restrict batches so an adversarial history cannot cause unbounded search.
    """
    if len(ops) > 16:
        raise ValueError("split histories by independent key, at most 16 operations")
    for op in ops:
        if (op.start > op.end or op.method not in ("PUT", "GET", "DELETE")
                or (op.method == "PUT" and op.value is None)
                or (op.method == "DELETE" and op.value is not None)):
            raise ValueError(op)
    before = [sum(1 << j for j, earlier in enumerate(ops) if earlier.end < op.start)
              for op in ops]

    @lru_cache(None)
    def search(remaining, value):
        if not remaining:
            return True
        for i, op in enumerate(ops):
            bit = 1 << i
            if not (remaining & bit) or before[i] & remaining:
                continue
            if op.method == "GET" and op.value != value:
                continue
            if search(remaining ^ bit, op.value):
                return True
        return False

    return search((1 << len(ops)) - 1, None)
