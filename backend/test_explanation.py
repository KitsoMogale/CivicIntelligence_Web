import asyncio
import copy
import json
from pathlib import Path

import httpx
import pytest
from jsonschema import Draft202012Validator, ValidationError

from backend.explanation import Explanation, ParagraphOrderError, PLAN_TOUR, PLAN_LESSON, WRITE_EXPLANATION, storyboard_tool
from backend.lesson_policy import MIN_TOUR_SECTIONS, tour_section_bounds
from backend.teacher import teach, url_key, apply_command, review
from backend.test_teacher import EMPTY, OSM, payload, places, lesson_step, lesson_steps, authoring_material, mock_openai, authoring_rounds, run_teach


EXAMPLE = json.loads((Path(__file__).parents[1] / 'data/kenya-economy-explanation.json').read_text(encoding='utf-8'))
SOURCES = {s['url']: s for s in EXAMPLE['sources']}


def authored_lesson(count=10):
    """Small sourced fixture with a different teaching idea in every section."""
    paragraphs = [{'id': f'p-{i}',
                   'text': f'The researched example helps explain teaching idea {i + 1} and how it relates to the place.',
                   'detail': 'An optional detail that should stay folded away.', 'sourceUrls': [OSM['url']]}
                  for i in range(count)]
    sections = [{'id': f'idea-{i}', 'title': f'Teaching idea {i + 1}',
                 'goal': f'Understand researched relationship {i + 1}.', 'paragraphs': [paragraph['id']],
                 'visualPurpose': f'Point to the evidence for relationship {i + 1}.', 'visualKind': 'map',
                 'points': ['First takeaway', 'Second takeaway', 'Third takeaway'] if i == count - 1 else [],
                 'recap': i == count - 1} for i, paragraph in enumerate(paragraphs)]
    joint = {'objective': 'Understand the researched place and its relationships.', 'sections': [
        {key: value for key, value in section.items() if key not in ('paragraphs', 'points', 'recap')} |
        {'dataNeeds': ['Verified city coordinates'], 'interaction': 'Inspect the city'} for section in sections]}
    return joint, {'title': 'A researched explanation', 'paragraphs': paragraphs}, {'sections': sections}


@pytest.mark.parametrize('depth', ['quick', 'standard', 'auto', 'deep'])
def test_new_tours_accept_ten_meaningful_sections_at_every_depth(depth):
    joint, script, storyboard = authored_lesson()
    explanation = Explanation()
    explanation.plan_lesson(joint, True, depth)
    explanation.write(script, {OSM['url']: OSM}, url_key, True)
    explanation.plan(storyboard, depth)
    assert len(explanation.sections) == MIN_TOUR_SECTIONS == 10
    assert explanation.sections[-1]['recap']


@pytest.mark.parametrize('depth', ['quick', 'standard', 'auto', 'deep'])
def test_nine_sections_are_rejected_at_every_authoring_stage_and_depth(depth):
    joint, script, storyboard = authored_lesson(9)
    valid_joint, valid_script, _ = authored_lesson()
    explanation = Explanation()
    with pytest.raises(ValidationError):
        explanation.plan_lesson(joint, True, depth)
    assert explanation.visual_plan is None
    explanation.plan_lesson(valid_joint, True, depth)
    with pytest.raises(ValidationError):
        explanation.write(script, {OSM['url']: OSM}, url_key, True)
    assert explanation.script is None
    explanation.write(valid_script, {OSM['url']: OSM}, url_key, True)
    with pytest.raises(ValidationError):
        explanation.plan(storyboard, depth)
    assert explanation.sections is None


def test_tool_schemas_advertise_ten_sections_and_never_offer_a_short_storyboard():
    for tool, key in [(PLAN_LESSON, 'sections'), (WRITE_EXPLANATION, 'paragraphs'), (PLAN_TOUR, 'sections')]:
        assert tool['parameters']['properties'][key]['minItems'] == 10
    _, script, _ = authored_lesson()
    schema = storyboard_tool(script)['parameters']['properties']['sections']
    assert schema['minItems'] == schema['maxItems'] == 10
    with pytest.raises(ValueError, match='at least ten'):
        storyboard_tool(authored_lesson(9)[1])


def test_repeated_wording_cannot_pad_learning_goals_or_script_to_ten():
    joint, script, storyboard = authored_lesson()
    explanation = Explanation()
    invalid = copy.deepcopy(joint)
    invalid['sections'][-1]['goal'] = '  ' + invalid['sections'][0]['goal'].upper() + '  '
    with pytest.raises(ValueError, match='distinct learning goals'):
        explanation.plan_lesson(invalid, True)
    explanation.plan_lesson(joint, True)
    repeated = copy.deepcopy(script)
    repeated['paragraphs'][-1]['text'] = '  ' + repeated['paragraphs'][0]['text'].upper() + '  '
    with pytest.raises(ValueError, match='distinct script paragraphs'):
        explanation.write(repeated, {OSM['url']: OSM}, url_key, True)
    explanation.write(script, {OSM['url']: OSM}, url_key, True)
    storyboard['sections'][-1]['goal'] = storyboard['sections'][0]['goal']
    with pytest.raises(ValueError, match='distinct learning goals'):
        explanation.plan(storyboard, 'deep')


def test_script_must_supply_a_paragraph_for_every_planned_idea():
    joint, _, _ = authored_lesson(11)
    _, short_script, _ = authored_lesson(10)
    explanation = Explanation()
    explanation.plan_lesson(joint, True)
    with pytest.raises(ValueError, match='each planned section'):
        explanation.write(short_script, {OSM['url']: OSM}, url_key, True)


@pytest.mark.parametrize('depth,count', [('quick', 11), ('standard', 13)])
def test_depth_upper_limits_are_enforced_while_retaining_the_minimum(depth, count):
    joint, script, storyboard = authored_lesson(count)
    explanation = Explanation()
    low, high = tour_section_bounds(depth)
    assert low == 10
    with pytest.raises(ValueError, match=f'10-{high}'):
        explanation.plan_lesson(joint, True, depth)
    explanation.write(script, {OSM['url']: OSM}, url_key, True)
    with pytest.raises(ValueError, match=f'10-{high}'):
        explanation.plan(storyboard, depth)


def prepared():
    explanation = Explanation()
    explanation.write(EXAMPLE['script'], SOURCES, url_key, True)
    explanation.plan(EXAMPLE['storyboard'], 'deep')
    return explanation


def test_example_uses_the_same_research_script_storyboard_contract_as_live_lessons():
    plan = prepared()
    assert len(plan.sections) == 15
    assert plan.sections[0]['text'] == EXAMPLE['script']['paragraphs'][0]['text']
    assert '598 million kilograms' in plan.sections[2]['text']
    assert '21.6 million' in plan.sections[9]['text']
    assert 'small-scale agriculture' in plan.sections[9]['text']
    assert '27.4%' in plan.sections[12]['detail'] and '27.4%' not in plan.sections[12]['text']
    assert 'skills' in plan.sections[11]['text']
    assert plan.sections[-1]['recap'] and len(plan.sections[-1]['points']) == 3


def test_no_unresearched_script_no_missing_reordered_or_repeated_paragraphs():
    explanation = Explanation()
    with pytest.raises(ValueError, match='Research'):
        explanation.write(EXAMPLE['script'], SOURCES, url_key, False)
    with pytest.raises(ValueError, match='researched'):
        explanation.write(EXAMPLE['script'], {}, url_key, True)
    with pytest.raises(ValueError, match='complete explanation'):
        explanation.plan(EXAMPLE['storyboard'], 'standard')
    explanation.write(EXAMPLE['script'], SOURCES, url_key, True)
    for paragraphs in [['connections'], ['production','production'], []]:
        bad = copy.deepcopy(EXAMPLE['storyboard'])
        bad['sections'][0]['paragraphs'] = paragraphs
        with pytest.raises(Exception):
            explanation.plan(bad, 'standard')
    assert explanation.sections is None


def test_rendering_cannot_replace_the_authored_story_or_clear_a_board_without_one():
    board = apply_command(EMPTY, {'type':'set_layer','layer':places()})
    original = copy.deepcopy(board)
    with pytest.raises(ValueError, match='write_explanation'):
        Explanation().bind([{'type':'clear_board'}], board)
    assert board == original
    explanation = prepared()
    steps = [{**lesson_step(s['id']), 'text':'A technical inventory dump', 'panel':'some-panel' if s['visualKind'] != 'map' else None} for s in explanation.sections]
    bound = explanation.bind([{'type':'set_tour','steps':steps}], board)[0]['steps']
    assert bound[1]['text'] == explanation.sections[1]['text']
    assert bound[1]['goal'] and bound[1]['sources']
    explanation.write(EXAMPLE['script'], SOURCES, url_key, True)
    with pytest.raises(ValueError, match='plan_tour'):
        explanation.bind([{'type':'set_tour','steps':steps}], board)


def test_viewing_restyle_and_asset_facts_do_not_need_to_rebuild_the_story():
    board = apply_command(EMPTY, {'type':'set_layer','layer':places()})
    commands = [{'type':'set_layer','layer':{**places(),'title':'Restyled'}},
                {'type':'set_asset_evidence','layer':'cities','element':'santiago','facts':[]}]
    assert Explanation().bind(commands, board) == commands


def test_real_responses_workflow_research_then_script_then_sections_then_visuals(monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'test-key')
    monkeypatch.setenv('OPENAI_MODEL', 'gpt-6-luna')
    seen = []
    source = OSM
    joint_plan, script, storyboard = authored_lesson()
    def response(name, args):
        return [{'type':'function_call','name':name,'call_id':name,'arguments':json.dumps(args)}], ''
    def research(body):
        assert 'plan_tour' not in {t.get('name') for t in body['tools']}
        return [{'type':'web_search_call','action':{'sources':[source]}}], 'Private research notes must not appear in the explanation.'
    def joint(body):
        assert body['tool_choice']['name'] == 'plan_lesson'
        return response('plan_lesson', joint_plan)
    def write(body):
        assert body['tool_choice']['name'] == 'write_explanation'
        return response('write_explanation', script)
    def plan(body):
        assert body['tool_choice']['name'] == 'plan_tour'
        assert not any(i.get('type') == 'function_call' and i.get('name') == 'canvas_commands' for i in body['input'])
        return response('plan_tour', storyboard)
    def draw(body):
        assert any(t.get('name') == 'map_teach' for t in body['tools'])
        commands = [{'type':'set_layer','layer':places()}, {'type':'set_tour','steps':lesson_steps([{**lesson_step(section['id']), 'text':'Unwanted replacement narration'} for section in storyboard['sections']])}]
        output, _ = response('canvas_commands', {'commands':commands})
        return output, 'Start the tour when you are ready.'
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock_openai([research,joint,write,plan,draw],seen))) as client:
            return [event async for event in teach(payload(),client,client)]
    events = asyncio.run(run())
    assert events[-1]['type'] == 'done', events[-1]
    assert len(seen) == 5
    assert not any('Private research notes' in event.get('text','') for event in events)
    rendered = next(c for c in events[-1]['commands'] if c['type'] == 'set_tour')['steps'][0]
    assert rendered['text'] == script['paragraphs'][0]['text'] and rendered['sources']
    assert [event['type'] for event in events].count('lesson') == 1


def test_review_accepts_a_purposeful_panel_without_arbitrary_camera_movement():
    doc = copy.deepcopy(EMPTY)
    panel_ids = [f'idea-panel-{i}' for i in range(10)]
    doc['components'] = [{'id': name, 'kind': 'panel', 'text': f'Sourced content about idea {i + 1}.', 'series': []}
                         for i, name in enumerate(panel_ids)]
    doc['tour']['steps'] = [{**lesson_step(str(i)), 'text':'An idea about ' + name, 'panel':name, 'layers':[], 'recap':i==9,
                             'points':['One','Two','Three'] if i==9 else []} for i,name in enumerate(panel_ids)]
    assert review(doc, 'standard') == []


def test_an_unfinished_tour_is_reported_without_publishing_a_success_or_inventory_fallback(monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY','test-key')
    research=lambda body: ([{'type':'web_search_call','action':{'sources':[OSM]}}], '')
    invalid=lambda body: ([{'type':'function_call','name':'canvas_commands','call_id':'draw','arguments':json.dumps({'commands':[{'type':'clear_board'},{'type':'set_layer','layer':places()},{'type':'set_tour','steps':[lesson_step('wrong-id')]}]})}], 'Everything is finished.')
    seen=[]
    events=run_teach(mock_openai([research,*authoring_rounds(),invalid,*([lambda body:([], '')]*12)],seen))
    assert events[-1]['type']=='error' and 'not completed' in events[-1]['message']
    assert not any(e['type']=='lesson' for e in events)
    assert not any('Everything is finished' in e.get('text','') for e in events)


def test_rejected_script_urls_return_verified_choices_and_allow_research_recovery(monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'test-key')
    seen = []
    authoring = authoring_rounds()
    def bad_write(body):
        output, _ = authoring[1](body)
        args = json.loads(output[0]['arguments'])
        args['paragraphs'][0]['sourceUrls'] = ['https://example.org/unresearched']
        return [{'type':'function_call', 'name':'write_explanation', 'call_id':'bad-write', 'arguments':json.dumps(args)}], ''
    def repaired(body):
        feedback = json.loads(body['input'][-1]['output'])
        assert feedback['missingSourceUrls'] == ['https://example.org/unresearched']
        assert OSM in feedback['researchedSources']
        assert 'tool_choice' not in body  # research is available instead of a forced writing loop
        return authoring[1](body)
    research = lambda body: ([{'type':'web_search_call', 'action':{'sources':[OSM]}}], '')
    draw = lambda body: ([{'type':'function_call','name':'canvas_commands','call_id':'draw','arguments':json.dumps({'commands':[{'type':'set_layer','layer':places()},{'type':'set_tour','steps':lesson_steps()}]})}], 'The lesson is ready.')
    events = run_teach(mock_openai([research, authoring[0], bad_write, repaired, authoring[2], draw], seen))
    assert events[-1]['type'] == 'done'
    assert len(events[-1]['commands']) == 2
    assert len(seen) == 6


def test_an_unaccepted_script_never_reports_a_successful_empty_lesson(monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'test-key')
    research = lambda body: ([{'type':'web_search_call', 'action':{'sources':[OSM]}}], '')
    invalid = lambda body: ([{'type':'function_call', 'name':'write_explanation', 'call_id':'invalid', 'arguments':json.dumps({'title':'Test', 'paragraphs':[{'id':'p','text':'This explanation has a source that was not researched.','detail':'','sourceUrls':['https://example.org/unresearched']}]})}], '')
    events = run_teach(mock_openai([research, authoring_rounds()[0], *([invalid] * 13)], []))
    assert events[-1]['type'] == 'error' and 'not completed' in events[-1]['message']
    assert not any(e['type'] in ('lesson', 'done') for e in events)


def test_storyboard_tool_uses_only_saved_paragraph_ids_without_changing_the_base():
    original = copy.deepcopy(PLAN_TOUR)
    script = copy.deepcopy(EXAMPLE['script'])
    tool = storyboard_tool(script)
    ids = [paragraph['id'] for paragraph in script['paragraphs']]
    sections = tool['parameters']['properties']['sections']
    assert sections['maxItems'] == len(ids)
    assert sections['items']['properties']['paragraphs']['items']['enum'] == ids
    assert json.dumps(ids) in tool['description']
    assert 'final existing section' in tool['description']
    Draft202012Validator(tool['parameters']).validate(EXAMPLE['storyboard'])
    invented = copy.deepcopy(EXAMPLE['storyboard'])
    invented['sections'][-1]['paragraphs'] = ['invented-recap']
    assert not Draft202012Validator(tool['parameters']).is_valid(invented)
    assert PLAN_TOUR == original and script == EXAMPLE['script']


def test_paragraph_order_error_reports_missing_unknown_repeated_ids_and_expected_order():
    explanation = prepared()
    ids = [paragraph['id'] for paragraph in explanation.script['paragraphs']]
    invalid = copy.deepcopy(EXAMPLE['storyboard'])
    invalid['sections'][0]['paragraphs'] = [ids[1], ids[1], 'invented-recap']
    with pytest.raises(ParagraphOrderError) as caught:
        explanation.plan(invalid, 'deep')
    error = caught.value
    assert error.expected_order == ids
    assert error.missing == [ids[0]]
    assert error.extra == ['invented-recap']
    assert error.duplicates == [ids[1]]
    assert json.dumps(ids) in str(error)
    without_recap = copy.deepcopy(EXAMPLE['storyboard'])
    without_recap['sections'][-1]['points'] = []
    with pytest.raises(ValueError, match='three short takeaways'):
        explanation.plan(without_recap, 'deep')


def test_storyboard_recovery_returns_exact_ids_and_rules_in_the_actual_tool_response(monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY', 'test-key')
    seen = []
    authoring = authoring_rounds()
    accepted_ids = [paragraph['id'] for paragraph in authoring_material()[1]['paragraphs']]
    def invalid_plan(body):
        output, text = authoring[2](body)
        args = json.loads(output[0]['arguments'])
        args['sections'][0]['paragraphs'] = ['invented-recap', 'paragraph-0', 'paragraph-0']
        output[0]['arguments'] = json.dumps(args)
        output[0]['call_id'] = 'bad-plan'
        return output, text
    def repair(body):
        feedback = json.loads(body['input'][-1]['output'])
        assert feedback['acceptedParagraphOrder'] == accepted_ids
        assert feedback['extraParagraphIds'] == ['invented-recap']
        assert feedback['duplicateParagraphIds'] == ['paragraph-0']
        assert any('final existing section' in rule for rule in feedback['requiredRules'])
        assert body['tool_choice'] == {'type': 'function', 'name': 'plan_tour'}
        sections = body['tools'][0]['parameters']['properties']['sections']
        assert sections['minItems'] == sections['maxItems'] == 10
        assert sections['items']['properties']['paragraphs']['items']['enum'] == accepted_ids
        return authoring[2](body)
    research = lambda body: ([{'type': 'web_search_call', 'action': {'sources': [OSM]}}], '')
    draw = lambda body: ([{'type': 'function_call', 'name': 'canvas_commands', 'call_id': 'draw',
                          'arguments': json.dumps({'commands': [{'type': 'set_layer', 'layer': places()},
                                                                {'type': 'set_tour', 'steps': lesson_steps()}]})}], 'Ready.')
    events = run_teach(mock_openai([research, authoring[0], authoring[1], invalid_plan, repair, draw], seen))
    assert events[-1]['type'] == 'done', events[-1]
    assert len(seen) == 6


def test_ai_deadline_includes_context_preparation_without_extending_the_budget(monkeypatch):
    from types import SimpleNamespace
    from backend import teacher
    monkeypatch.setenv('OPENAI_API_KEY', 'test-key')
    clock = [1000.0]
    deadlines = []
    original_timeout = asyncio.timeout
    def prepare(country):
        clock[0] += 14.6
        return {'sources': []}
    def deadline(seconds):
        deadlines.append(seconds)
        return original_timeout(seconds)
    monkeypatch.setattr(teacher, 'time', SimpleNamespace(monotonic=lambda: clock[0]))
    monkeypatch.setattr(teacher, 'country_reference', prepare)
    monkeypatch.setattr(teacher, 'country_facts', lambda country: {'sources': []})
    monkeypatch.setattr(teacher, 'region_stats', lambda country: {'sources': []})
    monkeypatch.setattr(teacher.asyncio, 'timeout', deadline)
    events = run_teach(mock_openai([lambda body: ([], 'A concise answer.')], []))
    assert events[-1]['type'] == 'done'
    assert deadlines == pytest.approx([teacher.BUDGETS['auto'][1] - 14.6])
