"""Bounded output budgets and safe recovery of incomplete Responses output.

These helpers do not extend the request deadline or relax lesson validation.
"""
import copy
import json
import re


MAX_OUTPUT_TOKENS = 32_000
BASE_OUTPUT_TOKENS = {"quick": 6_000, "standard": 12_000, "auto": 16_000, "deep": 22_000}
STAGES = {
    "plan_lesson": "plan", "write_explanation": "write", "plan_tour": "story",
    "canvas_commands": "prep", "map_teach": "publication",
}


def output_token_budget(depth, phase=None, section_count=10):
    """Give ten-section authoring headroom independently of research verbosity."""
    base = BASE_OUTPUT_TOKENS.get(depth, BASE_OUTPUT_TOKENS["auto"])
    count = section_count if type(section_count) is int else 10
    count = max(10, min(60, count))
    stage = STAGES.get(phase, phase)
    if stage in ("write", "publication"):
        budget = max(base, 25_000, count * 900)
    elif stage == "plan":
        budget = max(base, 10_000, 6_000 + count * 250)
    elif stage == "story":
        budget = max(base, 12_000, 6_000 + count * 250)
    elif stage == "prep":
        budget = max(base, 16_000, 12_000 + count * 250)
    else:
        budget = base
    return min(MAX_OUTPUT_TOKENS, budget)


class OutputRecovery:
    """Allow one recovery per stage, rather than one for the whole lesson.

    The caller preserves its overall deadline and retries the last accepted
    state. Distinct chunk keys can have independent bounded recovery budgets.
    """
    def __init__(self, max_attempts=1):
        if type(max_attempts) is not int or not 0 <= max_attempts <= 3:
            raise ValueError("Use zero to three output recovery attempts per stage")
        self.max_attempts = max_attempts
        self.attempts = {}

    def retry_budget(self, stage, current_budget):
        key = stage if isinstance(stage, str) and stage else "research"
        used = self.attempts.get(key, 0)
        if used >= self.max_attempts:
            return None
        self.attempts[key] = used + 1
        budget = current_budget if type(current_budget) is int else 0
        return min(MAX_OUTPUT_TOKENS, max(25_000, budget * 2))


def partition_incomplete_output(output):
    """Keep complete calls and their complete encrypted reasoning, in order.

    Never reconstruct arguments, execute a partial call, or retain narration or
    partial reasoning. The ordinary tool/schema validators still check each
    retained call before it changes application state. Stateless Responses
    requests must replay the reasoning items returned with their function calls:
    https://developers.openai.com/api/docs/guides/reasoning#keeping-reasoning-items-in-context
    """
    retained = []
    pending_reasoning = []
    items = output if isinstance(output, list) else []
    for item in items:
        if not isinstance(item, dict) or item.get("status") != "completed":
            pending_reasoning.clear()
            continue
        kind = item.get("type")
        if kind == "reasoning":
            if (isinstance(item.get("id"), str) and item["id"]
                    and isinstance(item.get("encrypted_content"), str) and item["encrypted_content"].strip()
                    and isinstance(item.get("summary"), list)):
                pending_reasoning.append(item)
            else:
                pending_reasoning.clear()
            continue
        accepted = kind == "web_search_call"
        if kind == "function_call" and all(isinstance(item.get(key), str) and item[key] for key in ("name", "call_id", "arguments")):
            try:
                accepted = isinstance(json.loads(item["arguments"]), dict)
            except (ValueError, TypeError):
                accepted = False
        if accepted:
            retained.extend(copy.deepcopy(pending_reasoning))
            retained.append(copy.deepcopy(item))
        # Reasoning associated with a partial/discarded call must not become an
        # orphan in the next request. Never keep a trailing reasoning block.
        pending_reasoning.clear()
    return retained, len(items) - len(retained)


def _label(value):
    """Provider status labels, never arbitrary content or exception messages."""
    return value if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_.:-]{1,80}", value) else "unknown"


def response_diagnostics(response):
    """Return only status/count/usage metadata, including the actual reason."""
    value = response if isinstance(response, dict) else {}
    details = value.get("incomplete_details")
    details = details if isinstance(details, dict) else {}
    usage = value.get("usage")
    usage = usage if isinstance(usage, dict) else {}
    output_details = usage.get("output_tokens_details")
    output_details = output_details if isinstance(output_details, dict) else {}
    retained, discarded = partition_incomplete_output(value.get("output"))

    def count(item):
        return item if type(item) is int and item >= 0 else None

    return {
        "status": _label(value.get("status")),
        "incompleteReason": _label(details.get("reason")) if details.get("reason") is not None else None,
        "outputTokens": count(usage.get("output_tokens")),
        "reasoningTokens": count(output_details.get("reasoning_tokens")),
        "completedCalls": sum(item["type"] in ("function_call", "web_search_call") for item in retained),
        "discardedItems": discarded,
    }
