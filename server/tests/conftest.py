import shutil
import sys

import pytest

LINUX = sys.platform.startswith("linux")


def pytest_collection_modifyitems(config, items):
    for item in items:
        if "linux_only" in item.keywords and not LINUX:
            item.add_marker(pytest.mark.skip(reason="Linux-only (vina wheel / gnina / autogrid4); runs on the Hugging Face Space"))


@pytest.fixture
def store():
    from app.db import Store

    return Store(":memory:")


@pytest.fixture
def have_autogrid():
    if not shutil.which("autogrid4"):
        pytest.skip("autogrid4 not installed")
