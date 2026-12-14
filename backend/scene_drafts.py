"""Private, bounded scene batches for recovering a truncated AI publication.

Only the assembled tour may be bound, validated and published. This module does
not mutate a document or stream a partial tour to the learner.
"""
from collections.abc import Mapping
from copy import deepcopy

from backend.lesson_policy import MAX_TOUR_SECTIONS, MIN_TOUR_SECTIONS


class SceneDrafts:
    """Collect the next ordered scene batch against an accepted storyboard."""

    def __init__(self, section_descriptors, batch_size=4):
        if isinstance(batch_size, bool) or not isinstance(batch_size, int) or not 1 <= batch_size <= MAX_TOUR_SECTIONS:
            raise ValueError(f"Scene batch size must be an integer from 1 to {MAX_TOUR_SECTIONS}")
        descriptors = list(section_descriptors)
        if not MIN_TOUR_SECTIONS <= len(descriptors) <= MAX_TOUR_SECTIONS:
            raise ValueError(f"An accepted storyboard needs {MIN_TOUR_SECTIONS}-{MAX_TOUR_SECTIONS} sections")
        accepted = []
        for descriptor in descriptors:
            if not isinstance(descriptor, Mapping):
                raise ValueError("Each accepted section must have an ID and visualKind")
            identity, kind = descriptor.get("id"), descriptor.get("visualKind")
            if not isinstance(identity, str) or not identity:
                raise ValueError("Accepted section IDs must be nonempty strings")
            if kind not in ("map", "diagram", "chart", "panel"):
                raise ValueError(f"Section {identity}: unsupported storyboard visualKind")
            accepted.append((identity, kind))
        if len({identity for identity, _ in accepted}) != len(accepted):
            raise ValueError("Accepted section IDs must be unique")
        self._accepted = tuple(accepted)
        self._batch_size = batch_size
        self.reset()

    @property
    def pending_ids(self):
        """Return a fresh list of the exact IDs required in the next batch."""
        start = len(self._sections)
        return [identity for identity, _ in self._accepted[start:start + self._batch_size]]

    @property
    def complete(self):
        return len(self._sections) == len(self._accepted)

    def append(self, tour):
        """Accept one complete batch atomically; return a tour only when complete.

        Invalid batches leave earlier accepted drafts intact, allowing a bounded
        retry. A rejected assembled publication must instead call reset() before
        drafting its replacement.
        """
        if self.complete:
            raise ValueError("All scene drafts are complete; reset before replacing the publication")
        if not isinstance(tour, Mapping) or not isinstance(tour.get("sections"), list):
            raise ValueError("A scene draft tour must contain a sections list")
        sections = tour["sections"]
        expected_ids = self.pending_ids
        received_ids = [section.get("id") if isinstance(section, Mapping) else None for section in sections]
        if received_ids != expected_ids:
            raise ValueError(f"Scene draft sections must match the pending IDs and order: {expected_ids}")
        start = len(self._sections)
        for section, (_, kind) in zip(sections, self._accepted[start:start + len(sections)]):
            scene = section.get("scene")
            if not isinstance(scene, Mapping) or scene.get("primary") != kind:
                raise ValueError(f"Section {section['id']}: scene.primary must match storyboard visualKind '{kind}'")
        # Copy before changing collector state so the caller cannot mutate either
        # an accepted batch or the final assembled publication through aliases.
        copied_sections = deepcopy(sections)
        metadata = deepcopy({key: value for key, value in tour.items() if key != "sections"}) if self._metadata is None else self._metadata
        self._sections.extend(copied_sections)
        self._metadata = metadata
        if not self.complete:
            return None
        return {**deepcopy(self._metadata), "sections": deepcopy(self._sections)}

    def reset(self):
        """Discard all private drafts after a rejected or replaced publication."""
        self._sections = []
        self._metadata = None

    def reject_publication(self):
        self.reset()
