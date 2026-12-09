"""Validate a ComfyUI API prompt graph against live /object_info metadata."""
from __future__ import annotations

from typing import Any


def validate_api_graph_against_object_info(
    graph: dict[str, dict[str, Any]],
    object_info: dict[str, dict[str, Any]],
) -> list[str]:
    errors: list[str] = []
    if not isinstance(graph, dict) or not graph:
        return ["API graph is empty or invalid."]
    if not isinstance(object_info, dict) or not object_info:
        return ["ComfyUI /object_info response is empty or invalid."]

    for node_id, node in graph.items():
        if not isinstance(node, dict):
            errors.append(f"Node {node_id} is not an object.")
            continue
        class_type = node.get("class_type")
        schema = object_info.get(class_type)
        if not isinstance(schema, dict):
            errors.append(f"Node {node_id} uses unavailable ComfyUI node {class_type!r}.")
            continue
        inputs = node.get("inputs")
        if not isinstance(inputs, dict):
            errors.append(f"Node {node_id} has no inputs object.")
            continue
        input_schema = schema.get("input") or {}
        required = input_schema.get("required") or {}
        optional = input_schema.get("optional") or {}
        known = set(required) | set(optional)
        for input_name in inputs:
            if input_name not in known:
                errors.append(f"Node {node_id} ({class_type}) has unknown input {input_name!r}.")
        for input_name in required:
            if input_name not in inputs:
                errors.append(f"Node {node_id} ({class_type}) is missing required input {input_name!r}.")

    # Verify every graph link points to an existing node and an existing input.
    for node_id, node in graph.items():
        if not isinstance(node, dict) or not isinstance(node.get("inputs"), dict):
            continue
        for input_name, value in node["inputs"].items():
            if not (isinstance(value, list) and len(value) == 2 and isinstance(value[0], str)):
                continue
            source_id, output_index = value
            if source_id not in graph:
                errors.append(f"Node {node_id}.{input_name} links to missing node {source_id}.")
                continue
            source_type = graph[source_id].get("class_type")
            source_schema = object_info.get(source_type, {})
            outputs = source_schema.get("output") or []
            if not isinstance(output_index, int) or output_index < 0 or output_index >= len(outputs):
                errors.append(f"Node {node_id}.{input_name} links to invalid output {source_id}[{output_index}].")
    return errors
