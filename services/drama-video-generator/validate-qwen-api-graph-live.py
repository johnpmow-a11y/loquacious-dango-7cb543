#!/usr/bin/env python3
"""Read-only validation of Qwen API graphs against a running local ComfyUI."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from build_qwen_multiref_workflow import build_qwen_multiref_api_workflow
from validate_qwen_api_graph import validate_api_graph_against_object_info


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--comfyui-url", default="http://127.0.0.1:8188")
    args = parser.parse_args()
    base = args.comfyui_url.rstrip("/")
    response = requests.get(base + "/object_info", timeout=20)
    response.raise_for_status()
    object_info = response.json()

    for count in (1, 2, 3):
        references = []
        for index in range(count):
            name = f"Character{index + 1}"
            references.append({
                "character_name": name,
                "storage_path": f"admin/drama-character-references/22222222-2222-4222-8222-222222222222/{name.lower()}.png",
                "mime_type": "image/png",
                "character_bible": {"name": name, "identity_anchor": f"reference identity {index + 1}"},
            })
        graph = build_qwen_multiref_api_workflow(
            references=references,
            scene_prompt="Three characters meet in one coherent cinematic scene.",
        )
        errors = validate_api_graph_against_object_info(graph, object_info)
        if errors:
            print(f"FAIL: {count}-reference API graph")
            for error in errors:
                print(" - " + error)
            return 1
        print(f"PASS: {count}-reference API graph matches live /object_info.")

    print("Schema validation only. No /prompt submission, model loading, image generation, or GPU work was performed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
