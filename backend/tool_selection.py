"""Keep forced Responses calls focused on the one tool they can invoke."""
import copy


def _omit_saved_section_fields(schema, branch):
    """Remove authored prose only from the copied publication-section schema."""
    def resolve(node):
        seen = set()
        while isinstance(node, dict) and "$ref" in node:
            ref = node["$ref"]
            if not isinstance(ref, str) or not ref.startswith("#/") or ref in seen:
                return {}
            seen.add(ref)
            node = schema
            for key in ref[2:].split("/"):
                if not isinstance(node, dict):
                    return {}
                node = node.get(key.replace("~1", "/").replace("~0", "~"), {})
        return node if isinstance(node, dict) else {}

    node = resolve(branch)
    for name in ("args", "tour", "sections"):
        node = resolve(node.get("properties", {}).get(name, {}))
    section = resolve(node.get("items", {}))
    saved = {"title", "objective", "explanation", "detail", "sourceRefs", "points", "recap"}
    for name in saved:
        section.get("properties", {}).pop(name, None)
    if isinstance(section.get("required"), list):
        section["required"] = [name for name in section["required"] if name not in saved]
    return node, section


def select_tools_for_choice(available, tool_choice=None, required_operation=None, section_ids=None):
    """Omit unreachable schemas without changing the caller's tool policy.

    A named forced function can only call that function; a forced web search can
    only search. Free-choice rounds retain the complete toolkit. Unknown choices
    keep the original list so configuration errors are not silently disguised.
    An optional operation narrows a forced function's request union while keeping
    its local $defs. The supplied tools and schemas are never mutated.
    """
    if not isinstance(tool_choice, dict):
        return available
    kind = tool_choice.get("type")
    if kind == "function" and isinstance(tool_choice.get("name"), str):
        matches = [tool for tool in available
                   if tool.get("type") == "function"
                   and tool.get("name") == tool_choice["name"]]
    elif kind == "web_search":
        matches = [tool for tool in available if tool.get("type") == "web_search"]
    else:
        return available
    if len(matches) != 1:
        return available
    if isinstance(required_operation, str) and kind == "function":
        tool = matches[0]
        schema = tool.get("parameters", {})
        request = schema.get("properties", {}).get("request", {})
        for union in ("anyOf", "oneOf"):
            branches = request.get(union)
            if not isinstance(branches, list):
                continue
            operations = [branch for branch in branches
                          if branch.get("properties", {}).get("operation", {}).get("const") == required_operation]
            if len(operations) == 1:
                # Keep the schema's shared definitions and all remaining validation
                # intact; only omit operations the current authoring stage cannot use.
                focused = copy.deepcopy(tool)
                focused["parameters"]["properties"]["request"][union] = copy.deepcopy(operations)
                if required_operation == "map.teach.presentSteps":
                    sections, section = _omit_saved_section_fields(focused["parameters"], focused["parameters"]["properties"]["request"][union][0])
                    accepted_ids = (isinstance(section_ids, list) and section_ids
                            and all(isinstance(identity, str) and identity for identity in section_ids)
                            and len(set(section_ids)) == len(section_ids))
                    if accepted_ids:
                        sections["minItems"] = sections["maxItems"] = len(section_ids)
                        if "id" in section.get("properties", {}):
                            section["properties"]["id"]["enum"] = list(section_ids)
                    focused["description"] += " The accepted script and storyboard already supply section titles, objectives, narration, detail, sources and recap points. Do not repeat those fields; supply section IDs, scenes, teaching actions, interactions and chapters."
                    if accepted_ids:
                        focused["description"] += " Use these accepted section IDs exactly once in this order: " + ", ".join(section_ids) + "."
                return [focused]
    return matches
