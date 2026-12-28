"""Test environment, set before any server module is imported."""
import os
import sys
import tempfile
from pathlib import Path

os.environ["BYTESTEIN_DATA_DIR"] = tempfile.mkdtemp(prefix="bytestein-test-")
os.environ["BYTESTEIN_ACCESS_KEY"] = "test-pairing-key"
os.environ["ANTHROPIC_API_KEY"] = "sk-test"
os.environ["BYTESTEIN_BRAIN"] = "claude"  # test_groq.py builds its own Groq brain
os.environ["GROQ_API_KEY"] = "gsk-test"
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
