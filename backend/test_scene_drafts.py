"""Scene batching stays private until a complete, ordered tour is assembled."""
from copy import deepcopy

import pytest

from backend.scene_drafts import SceneDrafts


def descriptors(count=10):
    return [{"id": f"section-{index}", "visualKind": ("map", "diagram", "chart", "panel")[index % 4]}
            for index in range(count)]


def batch(accepted, start, end, title="First title"):
    return {"id": "lesson", "title": title, "chapters": [{"id": "chapter", "title": "Original chapter"}],
            "sections": [{"id": section["id"], "scene": {"primary": section["visualKind"], "annotations": []}}
                         for section in accepted[start:end]]}


def test_ten_sections_are_assembled_in_four_four_two_without_partial_publication():
    accepted = descriptors()
    drafts = SceneDrafts(accepted)
    assert drafts.pending_ids == [section["id"] for section in accepted[:4]]
    assert drafts.append(batch(accepted, 0, 4)) is None
    assert not drafts.complete
    assert drafts.pending_ids == [section["id"] for section in accepted[4:8]]
    assert drafts.append(batch(accepted, 4, 8, title="Ignored later title")) is None
    assert drafts.pending_ids == [section["id"] for section in accepted[8:]]
    tour = drafts.append(batch(accepted, 8, 10, title="Also ignored"))
    assert [section["id"] for section in tour["sections"]] == [section["id"] for section in accepted]
    assert tour["title"] == "First title"
    assert tour["chapters"] == [{"id": "chapter", "title": "Original chapter"}]
    assert drafts.complete
    assert drafts.pending_ids == []
    with pytest.raises(ValueError, match="complete"):
        drafts.append(batch(accepted, 8, 10))


@pytest.mark.parametrize("mistake", ["missing", "extra", "duplicate", "reordered", "unknown"])
def test_invalid_batch_ids_leave_accepted_progress_unchanged(mistake):
    accepted = descriptors()
    drafts = SceneDrafts(accepted)
    drafts.append(batch(accepted, 0, 4))
    invalid = batch(accepted, 4, 8)
    sections = invalid["sections"]
    if mistake == "missing":
        sections.pop()
    elif mistake == "extra":
        sections.append(batch(accepted, 8, 9)["sections"][0])
    elif mistake == "duplicate":
        sections[-1] = deepcopy(sections[0])
    elif mistake == "reordered":
        sections.reverse()
    else:
        sections[-1]["id"] = "unknown"
    with pytest.raises(ValueError, match="pending IDs and order"):
        drafts.append(invalid)
    assert drafts.pending_ids == [section["id"] for section in accepted[4:8]]
    assert drafts.append(batch(accepted, 4, 8)) is None
    tour = drafts.append(batch(accepted, 8, 10))
    assert len(tour["sections"]) == 10


def test_wrong_primary_leaves_pending_batch_unchanged():
    accepted = descriptors()
    drafts = SceneDrafts(accepted)
    drafts.append(batch(accepted, 0, 4))
    invalid = batch(accepted, 4, 8)
    invalid["sections"][2]["scene"]["primary"] = "map"
    with pytest.raises(ValueError, match="section-6.*primary.*chart"):
        drafts.append(invalid)
    assert drafts.pending_ids == [section["id"] for section in accepted[4:8]]
    assert drafts.append(batch(accepted, 4, 8)) is None
    assert len(drafts.append(batch(accepted, 8, 10))["sections"]) == 10


@pytest.mark.parametrize("value", [None, {}, {"sections": None}, {"sections": "invalid"}, {"sections": [None] * 4}])
def test_malformed_batches_fail_without_advancing(value):
    drafts = SceneDrafts(descriptors())
    before = drafts.pending_ids
    with pytest.raises(ValueError):
        drafts.append(value)
    assert drafts.pending_ids == before


def test_no_shared_mutations_from_descriptors_batches_or_assembled_results():
    accepted = descriptors()
    original = deepcopy(accepted)
    drafts = SceneDrafts(accepted)
    accepted[0]["id"] = "changed"
    accepted[0]["visualKind"] = "panel"
    pending = drafts.pending_ids
    pending.clear()
    first = batch(original, 0, 4)
    drafts.append(first)
    first["title"] = "Changed"
    first["chapters"][0]["title"] = "Changed"
    first["sections"][0]["scene"]["annotations"].append("Changed")
    drafts.append(batch(original, 4, 8))
    last = batch(original, 8, 10)
    tour = drafts.append(last)
    last["sections"][0]["id"] = "Changed"
    assert tour["sections"][0]["id"] == "section-0"
    assert tour["sections"][8]["id"] == "section-8"
    assert tour["sections"][0]["scene"]["annotations"] == []
    assert tour["title"] == "First title"
    assert tour["chapters"][0]["title"] == "Original chapter"
    tour["sections"].clear()
    assert drafts.complete


@pytest.mark.parametrize("reset_name", ["reset", "reject_publication"])
@pytest.mark.parametrize("complete", [False, True])
def test_rejected_publication_discards_all_chunks_and_metadata(reset_name, complete):
    accepted = descriptors()
    drafts = SceneDrafts(accepted)
    drafts.append(batch(accepted, 0, 4))
    if complete:
        drafts.append(batch(accepted, 4, 8))
        drafts.append(batch(accepted, 8, 10))
    getattr(drafts, reset_name)()
    assert not drafts.complete
    assert drafts.pending_ids == [section["id"] for section in accepted[:4]]
    drafts.append(batch(accepted, 0, 4, title="Replacement title"))
    drafts.append(batch(accepted, 4, 8))
    assert drafts.append(batch(accepted, 8, 10))["title"] == "Replacement title"


def test_sixty_section_limit_and_custom_bounded_batch_size():
    accepted = descriptors(60)
    drafts = SceneDrafts(accepted, batch_size=7)
    output = None
    for start in range(0, 60, 7):
        output = drafts.append(batch(accepted, start, min(start + 7, 60)))
        assert output is None or start == 56
    assert len(output["sections"]) == 60


@pytest.mark.parametrize("count", [0, 9, 61])
def test_cannot_assemble_a_tour_outside_accepted_section_bounds(count):
    with pytest.raises(ValueError, match="10-60"):
        SceneDrafts(descriptors(count))


@pytest.mark.parametrize("size", [0, -1, 61, True, 1.5, "4"])
def test_batch_size_is_bounded_positive_integer(size):
    with pytest.raises(ValueError, match="batch size"):
        SceneDrafts(descriptors(), batch_size=size)


@pytest.mark.parametrize("mistake", ["duplicate", "blank", "unknown_kind", "non_object"])
def test_storyboard_descriptors_must_be_unambiguous(mistake):
    accepted = descriptors()
    if mistake == "duplicate":
        accepted[1]["id"] = accepted[0]["id"]
    elif mistake == "blank":
        accepted[0]["id"] = ""
    elif mistake == "unknown_kind":
        accepted[0]["visualKind"] = "3d"
    else:
        accepted[0] = None
    with pytest.raises(ValueError):
        SceneDrafts(accepted)
