"""Tests of the scripted lesson pipeline run with it selected; the storyboard pipeline's own tests opt in."""
import pytest

STORYBOARD_TESTS = ("test_storyboard_pipeline",)


@pytest.fixture(autouse=True)
def lesson_pipeline(request, monkeypatch):
    if not request.module.__name__.endswith(STORYBOARD_TESTS):
        monkeypatch.setenv("LESSON_PIPELINE", "legacy")
