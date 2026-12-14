import asyncio
import copy
import json
from urllib.parse import parse_qs

import httpx
import pytest

from backend.infrastructure import local_infrastructure, hydrate_infrastructure, validate_request
from backend.teacher import attach_shapes, apply_command, TOOLS
from backend.test_teacher import EMPTY, mock_openai, run_teach, authoring_rounds, lesson_step, lesson_steps, WATER

BOUNDS = [27.15, -25.8, 27.4, -25.5]


def inventory(request):
    assert request.url.host == 'dpmegis.dpme.gov.za'
    assert request.url.params['outSR'] == '4326'
    layer = int(request.url.path.split('/')[-2])
    geometry = {'type': 'LineString', 'coordinates': [[27.23,-25.65],[27.24,-25.66],[27.25,-25.65]]} if layer == 7 else {'type': 'Point', 'coordinates': [27.24,-25.66]}
    return httpx.Response(200, json={'type':'FeatureCollection','features':[{'type':'Feature','properties':{'OBJECTID':layer+100,'SchName':'Test scheme','OMOcc':'Regular','Observation':'Operational','material':'steel' if layer == 7 else None,'diameter':400 if layer == 7 else None},'geometry':geometry}]})


def fetch(provider='za-dws-2011', handler=inventory, limit=120, offset=0):
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            store = {}
            result = await local_infrastructure(BOUNDS, 'water', provider, offset, limit, client, store)
            return result, store
    return asyncio.run(run())


def test_import_retains_exact_geometry_and_dated_asset_attributes_without_inventing_maintenance():
    result, store = fetch()
    assert result['returned'] == 5
    assert len(result['layers']) == 2
    doc = copy.deepcopy(EMPTY)
    for template in result['layers']:
        assert not template[template['kind']]
        command = attach_shapes({'type':'set_layer','layer':template}, store, [])
        doc = apply_command(doc, command, {s['url'] for s in result['sources']})
    assert len(doc['layers'][0]['places']) == 4
    pipe = doc['layers'][1]['shapes'][0]
    assert pipe['geometry']['coordinates'] == [[27.23,-25.65],[27.24,-25.66],[27.25,-25.65]]
    assert pipe['asset']['source']['date'] == '2011'
    assert {'label':'Material','value':'steel'} in pipe['asset']['fields']
    assert 'Last maintenance date not recorded' in pipe['asset']['missing']
    assert not any(f['label'] == 'Last maintenance' for f in pipe['asset']['fields'])
    assert 'not last maintenance' in next(f['label'] for f in pipe['asset']['fields'] if f['value']=='Regular')


def test_pagination_unknown_references_and_unavailable_providers_are_explicit():
    first, _ = fetch(limit=2)
    second, _ = fetch(limit=2, offset=2)
    assert first['nextOffset'] == 2 and second['nextOffset'] == 4
    assert {x['id'] for x in first['features']}.isdisjoint(x['id'] for x in second['features'])
    failed, _ = fetch(handler=lambda request: httpx.Response(503))
    assert failed['returned'] == 0 and len(failed['warnings']) == 5 and failed['layers'] == []
    with pytest.raises(ValueError, match='Unknown infrastructure'):
        hydrate_infrastructure(first['layers'][0], {})
    for bounds in [[0,0,4,4], [27,-25,float('nan'),-24], [27,-25,26,-24]]:
        with pytest.raises(ValueError):
            validate_request(bounds, 'water', 'openstreetmap', 0, 120)


def test_osm_retains_unnamed_water_pipes_and_edit_dates_are_not_maintenance_dates():
    def data(request):
        assert request.method == 'POST'
        query = parse_qs(request.content.decode())['data'][0]
        assert 'pipeline' in query and 'reservoir' in query and '-25.8,27.15,-25.5,27.4' in query
        return httpx.Response(200,json={'elements':[{'type':'way','id':88,'timestamp':'2026-01-02T00:00:00Z','tags':{'man_made':'pipeline','substance':'water','material':'PVC','diameter':'160','check_date':'2026-01-01'},'geometry':[{'lon':27.2,'lat':-25.6},{'lon':27.21,'lat':-25.61}]}]})
    result, store = fetch('openstreetmap', data)
    pipe = store[result['layers'][0]['dataRef']]['shapes'][0]
    assert pipe['asset']['source']['date'] == '2026-01-02T00:00:00Z'
    assert pipe['asset']['missing'] == ['Last maintenance date not recorded']
    assert pipe['geometry']['type'] == 'LineString'
    assert any(f['label'] == 'Mapping check date (not maintenance)' for f in pipe['asset']['fields'])


def test_real_teacher_tool_protocol_imports_all_features_without_ai_coordinates(monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY','test-key')
    seen=[]
    def first(body):
        tool = next(t for t in body['tools'] if t.get('name') == 'get_local_infrastructure')
        assert tool['strict']
        schema = json.dumps(next(t for t in body['tools'] if t.get('name') == 'canvas_commands'))
        assert '"dataRef"' in schema and '"asset":' not in schema and '"geometry"' not in schema
        return [{'type':'function_call','name':'get_local_infrastructure','call_id':'network','arguments':json.dumps({'bounds':BOUNDS,'network':'water','provider':'za-dws-2011','offset':0,'limit':120})}], ''
    def second(body):
        assert body['tool_choice'] == {'type':'web_search'}
        result=next(json.loads(item['output']) for item in body['input'] if item.get('call_id')=='network' and item.get('type')=='function_call_output')
        assert result['returned'] == 5 and 'geometry' not in json.dumps(result['features'])
        return [{'type':'web_search_call','action':{'sources':[WATER]}}], ''
    def draw(body):
        result=next(json.loads(item['output']) for item in body['input'] if item.get('call_id')=='network' and item.get('type')=='function_call_output')
        commands=[{'type':'set_layer','layer':l} for l in result['layers']]
        commands.append({'type':'set_tour','steps':lesson_steps({**lesson_step(),'layers':[l['id'] for l in result['layers']]})})
        return [{'type':'function_call','name':'canvas_commands','call_id':'draw','arguments':json.dumps({'commands':commands})}], ''
    events=run_teach(mock_openai([first,second,*authoring_rounds(urls=[WATER['url']]),draw,lambda body:([], 'The historical inventory is on the map.')],seen),inventory)
    done=events[-1]
    assert done['type']=='done',done
    layers=[c['layer'] for c in done['commands'] if c['type']=='set_layer']
    assert sum(len(l[l['kind']]) for l in layers)==5
    assert any(e['type']=='lesson' for e in events)


def test_researched_asset_facts_keep_their_scope_and_require_a_researched_source():
    result, store = fetch()
    template = next(l for l in result['layers'] if l['kind'] == 'shapes')
    doc = apply_command(EMPTY, attach_shapes({'type':'set_layer','layer':template},store,[]))
    pipe = doc['layers'][0]['shapes'][0]
    source = {'title':'Test official scheme report','url':'https://example.org/scheme-report','date':'2026-01-09'}
    command = {'type':'set_asset_evidence','layer':template['id'],'element':pipe['id'],'facts':[{'label':'Replacement programme','value':'Scheme-wide statement, not this pipe material','scope':'scheme','source':source}]}
    with pytest.raises(ValueError, match='not researched'):
        apply_command(doc, command, set())
    changed = apply_command(doc, command, {source['url']})
    enriched = changed['layers'][0]['shapes'][0]
    assert enriched['geometry'] == pipe['geometry'] and enriched['asset'] == pipe['asset']
    assert enriched['evidence'][0]['scope'] == 'scheme'
    assert enriched['asset']['missing'] == ['Last maintenance date not recorded']
    assert changed['tour'] == doc['tour']


def test_local_inventory_forces_document_research_then_builds_map_after_web_only_output(monkeypatch):
    monkeypatch.setenv('OPENAI_API_KEY','test-key')
    seen=[]
    source={'title':'Official report test fixture','url':'https://example.org/official-report','date':'2026-01-09'}
    def first(body):
        return [{'type':'function_call','name':'get_local_infrastructure','call_id':'network','arguments':json.dumps({'bounds':BOUNDS,'network':'water','provider':'za-dws-2011','offset':0,'limit':120})}], ''
    def research(body):
        assert body['tool_choice']=={'type':'web_search'}
        return [{'type':'web_search_call','action':{'sources':[source]}}], 'Research notes from a clearly synthetic test source.'
    def build(body):
        assert any(tool.get('name') == 'map_teach' for tool in body['tools'])
        result=next(json.loads(item['output']) for item in body['input'] if item.get('call_id')=='network' and item.get('type')=='function_call_output')
        pipe=next(feature for feature in result['features'] if feature['kind']=='Bulk water pipeline')
        commands=[{'type':'set_layer','layer':layer} for layer in result['layers']]
        commands.append({'type':'set_tour','steps':lesson_steps({**lesson_step(),'layers':[l['id'] for l in result['layers']]})})
        commands.append({'type':'set_asset_evidence','layer':next(layer['id'] for layer in result['layers'] if layer['kind']=='shapes'),'element':pipe['id'],'facts':[{'label':'Test programme','value':'Synthetic scheme-wide test fact','scope':'scheme','source':source}]})
        return [{'type':'function_call','name':'canvas_commands','call_id':'build','arguments':json.dumps({'commands':commands})}], 'The test inventory and separate scheme evidence are shown.'
    events=run_teach(mock_openai([first,research,*authoring_rounds(urls=[source['url']]),build],seen),inventory)
    assert events[-1]['type']=='done',events[-1]
    assert len(seen)==6
    assert not any('Research notes' in event.get('text','') for event in events)
    assert any(command['type']=='set_asset_evidence' for command in events[-1]['commands'])


def test_unnamed_osm_assets_are_labelled_by_what_they_are(monkeypatch):
    from backend import infrastructure

    async def overpass(client, query):
        return [{"type": "node", "id": 7, "lat": -25.6, "lon": 27.2, "tags": {"man_made": "water_tower"}},
                {"type": "node", "id": 8, "lat": -25.61, "lon": 27.21, "tags": {"man_made": "reservoir_covered", "name": "Berea Reservoir"}}]
    monkeypatch.setattr(infrastructure, "_overpass", overpass)
    rows, _, _ = asyncio.run(infrastructure._osm(BOUNDS, "water", None))
    assert [r["label"] for r in rows] == ["Water tower", "Berea Reservoir"]
