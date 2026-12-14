import copy

import pytest

from backend.response_policy import (
    MAX_OUTPUT_TOKENS, OutputRecovery, output_token_budget,
    partition_incomplete_output, response_diagnostics,
)


@pytest.mark.parametrize("phase", ["write_explanation", "map_teach", "write", "publication"])
@pytest.mark.parametrize("depth", ["quick", "standard", "auto", "deep"])
def test_ten_section_authoring_has_headroom_even_for_quick(depth, phase):
    assert 25_000 <= output_token_budget(depth, phase, 10) <= MAX_OUTPUT_TOKENS


def test_research_keeps_existing_depth_budget_and_large_tours_remain_bounded():
    assert output_token_budget("quick", "research") == 6_000
    assert output_token_budget("deep", None) == 22_000
    assert output_token_budget("quick", "write", 60) == 32_000
    assert output_token_budget("quick", "publication", 6000) == 32_000
    assert output_token_budget("quick", "plan_lesson", 60) > output_token_budget("quick", "plan_lesson", 10)
    assert output_token_budget("quick", "plan_tour") >= 12_000
    assert output_token_budget("quick", "canvas_commands") >= 16_000


def test_retry_is_bounded_independently_for_each_stage():
    recovery = OutputRecovery()
    assert recovery.retry_budget("plan", 10_000) == 25_000
    assert recovery.retry_budget("plan", 25_000) is None
    assert recovery.retry_budget("write", 25_000) == 32_000
    assert recovery.retry_budget("write", 32_000) is None
    assert recovery.retry_budget("publication", 32_000) == 32_000
    assert recovery.retry_budget("publication", 32_000) is None


def test_recovery_can_be_disabled_and_cannot_be_configured_unbounded():
    assert OutputRecovery(0).retry_budget("write", 25_000) is None
    for invalid in (-1, 4, True, "1"):
        with pytest.raises(ValueError):
            OutputRecovery(invalid)


def complete_call(arguments='{"commands": []}'):
    return {"type": "function_call", "status": "completed", "name": "canvas_commands",
            "call_id": "accepted-call", "arguments": arguments}


def test_incomplete_partition_keeps_only_explicitly_complete_calls_and_research():
    accepted = complete_call()
    research = {"type": "web_search_call", "status": "completed", "action": {"sources": [{"url": "https://example.org"}]}}
    items = [accepted, research, {**complete_call(), "status": "in_progress"},
             {"type": "message", "status": "completed", "content": [{"text": "unfinished narration"}]},
             {"type": "reasoning", "status": "completed", "encrypted_content": "private"},
             {"type": "web_search_call", "status": "incomplete"}]
    original = copy.deepcopy(items)
    retained, discarded = partition_incomplete_output(items)
    assert retained == [accepted, research] and discarded == 4
    retained[0]["arguments"] = "changed"
    assert items == original


@pytest.mark.parametrize("arguments", ['{"commands": [', "[]", "null", '"text"', "42", "true", {}, None])
def test_partial_or_non_object_arguments_are_never_retained(arguments):
    assert partition_incomplete_output([complete_call(arguments)]) == ([], 1)


@pytest.mark.parametrize("missing", ["status", "name", "call_id", "arguments"])
def test_missing_required_call_metadata_cannot_appear_complete(missing):
    call = complete_call()
    call.pop(missing)
    assert partition_incomplete_output([call]) == ([], 1)


def complete_reasoning(identity="rs_complete"):
    return {"type": "reasoning", "id": identity, "status": "completed",
            "summary": [], "encrypted_content": "opaque-encrypted-state"}


def test_completed_encrypted_reasoning_stays_with_its_call_in_original_order():
    first = complete_reasoning()
    call = complete_call()
    trailing = complete_reasoning("rs_partial_call")
    partial_call = {**complete_call('{"commands": ['), "status": "incomplete"}
    items = [first, call, trailing, partial_call]
    original = copy.deepcopy(items)
    retained, discarded = partition_incomplete_output(items)
    assert retained == [first, call] and discarded == 2
    assert items == original
    diagnostics = response_diagnostics({"status": "incomplete", "output": items})
    assert diagnostics["completedCalls"] == 1 and diagnostics["discardedItems"] == 2
    assert "opaque-encrypted-state" not in str(diagnostics)


@pytest.mark.parametrize("change", [
    {"status": "in_progress"}, {"status": "incomplete"}, {"status": None},
    {"encrypted_content": ""}, {"encrypted_content": None}, {"id": ""}, {"summary": None},
])
def test_partial_or_plaintext_reasoning_is_not_replayed(change):
    reasoning = {**complete_reasoning(), **change}
    call = complete_call()
    assert partition_incomplete_output([reasoning, call]) == ([call], 1)


def test_orphan_reasoning_is_not_retained_without_a_completed_call():
    reasoning = complete_reasoning()
    message = {"type": "message", "status": "completed", "content": [{"text": "draft"}]}
    assert partition_incomplete_output([reasoning]) == ([], 1)
    assert partition_incomplete_output([reasoning, message]) == ([], 2)
    assert partition_incomplete_output([reasoning, complete_call('{"commands": [')]) == ([], 2)


def test_diagnostics_preserve_non_token_limit_reason_without_exposing_content():
    response = {"status": "incomplete", "incomplete_details": {"reason": "content_filter"},
                "usage": {"output_tokens": 1234, "output_tokens_details": {"reasoning_tokens": 200}},
                "output": [complete_call(), {"type": "message", "content": [{"text": "SECRET"}]}]}
    assert response_diagnostics(response) == {
        "status": "incomplete", "incompleteReason": "content_filter", "outputTokens": 1234,
        "reasoningTokens": 200, "completedCalls": 1, "discardedItems": 1,
    }
    assert "SECRET" not in str(response_diagnostics(response))


def test_diagnostics_tolerate_missing_or_untrusted_metadata():
    assert response_diagnostics(None) == {
        "status": "unknown", "incompleteReason": None, "outputTokens": None,
        "reasoningTokens": None, "completedCalls": 0, "discardedItems": 0,
    }
    result = response_diagnostics({"status": "error\nSECRET", "incomplete_details": {"reason": "SECRET full prose"},
                                   "usage": {"output_tokens": True, "output_tokens_details": {"reasoning_tokens": -1}}})
    assert result["status"] == result["incompleteReason"] == "unknown"
    assert result["outputTokens"] is result["reasoningTokens"] is None
