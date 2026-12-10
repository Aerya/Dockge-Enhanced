import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parse } from '@vue/compiler-sfc';
import { stackIdentity } from '../../common/stack-groups';
import { topologyOwner } from '../../common/docker-topology';

const source = readFileSync(new URL('./pages/Topology.vue', import.meta.url), 'utf8');
const options = runInNewContext(parse(source).descriptor.script.content.replace(/^import .*;$/gm, '').replace('export default', 'result ='), { NetworkConnectionView: {}, TopologyInstance: {}, stackIdentity, topologyOwner, setTimeout, clearTimeout });
const container = (id, extra = {}) => ({ id, name: id, stack: 'demo', service: 'web', external: false, state: 'running', mode: 'bridge', networks: [], ports: [], ...extra });
function context() {
    const c = { ...options.data(), $t: key => key, $root: { userAccess: { role: 'admin' }, agentList: { remote: {} }, endpointDisplayFunction: ep => ep || 'local' } };
    for (const [name, method] of Object.entries(options.methods)) c[name] = method.bind(c);
    for (const [name, getter] of Object.entries(options.computed)) Object.defineProperty(c, name, { get: () => getter.call(c) });
    return c;
}
test('custom groups isolate same-name stacks by endpoint; external and stopped filters are independent', () => {
    const c = context(); c.instance = '*';
    c.snapshots = { '': { containers: [container('local')] }, remote: { containers: [container('remote'), container('stopped', { state: 'exited' }), container('external', { external: true })] } };
    c.groups = [{ id: 'group', members: [stackIdentity({ name: 'demo', endpoint: 'remote' })] }]; c.group = 'group';
    assert.equal(c.entries.length, 1); assert.equal(c.entries[0].endpoint, 'remote');
    assert.equal(c.entries[0].containers.length, 2); c.external = false; assert.equal(c.entries[0].containers.length, 1);
    c.stopped = true; assert.equal(c.entries[0].containers.length, 2);
});
test('shared owner remains explicitly contextual instead of becoming a group member', () => {
    const c = context(); c.stack = stackIdentity({ name: 'demo' });
    c.snapshots = { '': { containers: [container('child', { mode: 'container:owner' }), container('owner', { stack: 'vpn', external: true })] } };
    c.external = false;
    assert.equal(c.entries[0].containers.length, 2); assert.equal(c.entries[0].contextIds[0], 'owner');
});
test('linked instance failure stays visible without removing a successful local snapshot', async () => {
    const c = context(); c.request = async (ep, event) => event === 'stackGroups:get' ? { ok: true, config: { preferences: { groups: [] } } } : ep ? { ok: false } : { ok: true, snapshot: { containers: [container('local')], networks: [] } };
    await c.load(); assert.equal(c.busy, false); assert.ok(c.snapshots['']); assert.equal(c.failures[0], 'remote');
});
test('disconnect invalidates late remote replies and cannot repopulate cleared state', async () => {
    const c = context(); let finish; const barrier = new Promise(resolve => { finish = resolve; });
    c.request = async () => { await barrier; return { ok: true, config: { preferences: { groups: [] } }, snapshot: { containers: [container('old')], networks: [] } }; };
    const pending = c.load(); c.invalidate(); finish(); await pending;
    assert.equal(Object.keys(c.snapshots).length, 0); assert.equal(c.busy, false);
});
test('restricted account cannot start collection', async () => {
    const c = context(); c.$root.userAccess.role = 'restricted'; c.request = () => { throw Error('must not call'); }; await c.load(); assert.equal(Object.keys(c.snapshots).length, 0);
});
test('all supported locales provide every topology label', () => {
    const en = JSON.parse(readFileSync(new URL('./lang/en.json', import.meta.url), 'utf8'));
    for(const locale of ['fr','en','de','es','zh-CN']) { const entries=JSON.parse(readFileSync(new URL('./lang/'+locale+'.json',import.meta.url),'utf8')); for(const key of Object.keys(en).filter(k=>k.startsWith('topology.'))) assert.ok(entries[key]?.trim(),locale+':'+key); }
});

test('refresh preserves the displayed inventory while new replies are pending', async () => {
    const c = context();
    const old = { containers: [container('kept')], networks: [] };
    c.snapshots = { '': old };
    let release; const wait = new Promise(resolve => { release = resolve; });
    c.request = async (ep, event) => { await wait; return event === 'stackGroups:get' ? {ok:true,config:{preferences:{groups:[]}}} : {ok:false}; };
    const pending = c.load();
    assert.equal(c.snapshots[''], old);
    release(); await pending;
    assert.equal(c.snapshots[''], old);
    assert.ok(c.failures.includes(''));
});

const connectionsSource = readFileSync(new URL('./components/NetworkConnections.vue', import.meta.url), 'utf8');
const connectionsOptions = runInNewContext(parse(connectionsSource).descriptor.script.content.replace(/^import .*;$/gm, '').replace('export default', 'result ='), { NetworkConnectionView: {}, setTimeout, clearTimeout });
function connectionsContext() {
    const c = { ...connectionsOptions.data(), $emit: () => {}, endpoint: 'remote', containers: [], $t: key => key, $root: { userAccess: { role: 'admin' }, agentStatusList: { '': 'online', remote: 'online' } } };
    for (const [name, method] of Object.entries(connectionsOptions.methods)) c[name] = method.bind(c);
    for (const [name, getter] of Object.entries(connectionsOptions.computed)) Object.defineProperty(c, name, { get: () => getter.call(c) });
    return c;
}
const collectorState = (extra = {}) => ({ ok: true, enabled: true, settings: { enabled: true, includeGluetun: true }, ...extra });
test('connection controls stay locked until a configured instance has replied, and on failed reads', async () => {
    const c = connectionsContext();
    assert.equal(c.canConfigure, false);
    assert.equal(c.controlsHint, 'networkMap.checking');
    c.apply(collectorState({ enabled: false }));
    assert.equal(c.canConfigure, false);
    assert.equal(c.controlsHint, 'networkMap.disabled');
    c.apply(collectorState());
    assert.equal(c.canConfigure, true);
    c.request = async () => ({ ok: false });
    await c.load();
    assert.equal(c.canConfigure, false);
    assert.equal(c.controlsHint, 'networkMap.unavailable');
    c.request = async () => collectorState();
    await c.load();
    assert.equal(c.canConfigure, true);
});
test('offline instances cannot be queried or changed, including a lost central connection', async () => {
    const c = connectionsContext(); c.apply(collectorState());
    c.request = () => { throw Error('No request allowed'); };
    c.$root.agentStatusList.remote = 'offline';
    assert.equal(c.canConfigure, false);
    assert.equal(c.controlsHint, 'networkMap.offline');
    await c.load(); await c.saveSettings();
    assert.equal(c.stateAvailable, false);
    c.$root.agentStatusList.remote = 'online'; c.apply(collectorState());
    c.$root.agentStatusList[''] = 'offline';
    assert.equal(c.canConfigure, false);
    await c.load();
});
test('disconnect discards a late collector reply and keeps the last snapshot', async () => {
    const c = connectionsContext(); const snapshot = { groups: [] }; c.current = snapshot;
    let release; const wait = new Promise(resolve => { release = resolve; });
    c.request = async () => { await wait; return collectorState({snapshot:{groups:[{key:'late'}]}}); };
    const pending = c.load();
    c.$root.agentStatusList.remote = 'offline';
    connectionsOptions.watch.transportOnline.call(c, false);
    release(); await pending;
    assert.equal(c.canConfigure, false);
    assert.equal(c.stateAvailable, false);
    assert.equal(c.current, snapshot);
});
test('collector sampling errors do not prevent stopping an enabled collector', () => {
    const c = connectionsContext(); c.apply(collectorState({ lastError: true }));
    assert.equal(c.error, true);
    assert.equal(c.canConfigure, true);
    c.$root.userAccess.role = 'restricted';
    assert.equal(c.canConfigure, false);
});
test('failed settings restore checkbox values and require a successful read before retrying', async () => {
    const c = connectionsContext(); c.apply(collectorState());
    c.collectionEnabled = false; c.includeGluetun = false;
    c.request = async () => { throw Error('Disconnected while saving'); };
    await c.saveSettings();
    assert.equal(c.canConfigure, false);
    assert.equal(c.saving, false);
    assert.equal(c.collectionEnabled, true);
    assert.equal(c.includeGluetun, true);
});
test('collector availability messages exist in all supported locales', () => {
    for (const locale of ['fr','en','de','es','zh-CN']) {
        const entries = JSON.parse(readFileSync(new URL('./lang/'+locale+'.json',import.meta.url),'utf8'));
        for (const key of ['offline','checking','disabled','selectInstances','noSelectedData','resourceUnsupported']) assert.ok(entries.networkMap[key]?.trim(),locale+':'+key);
    }
});

test('installer requires an online supported administrator instance and explicit consent', async () => {
    const c = connectionsContext();
    c.apply(collectorState({ enabled: false, installation: { phase: 'idle' } }));
    assert.equal(c.canInstall, true);
    let calls = 0;
    c.request = async (event, options) => {
        calls++;
        assert.equal(event, 'topology:connections:install');
        assert.equal(options.confirmed, true);
        assert.equal(c.endpoint, 'remote');
        return {ok: true, installation: {phase:'preparing'}};
    };
    await c.installCollector(); assert.equal(calls, 0);
    c.installAccepted = true;
    c.$root.agentStatusList.remote = 'offline';
    await c.installCollector(); assert.equal(calls, 0);
    c.$root.agentStatusList.remote = 'online';
    c.$root.userAccess.role = 'restricted';
    await c.installCollector(); assert.equal(calls, 0);
    c.$root.userAccess.role = 'admin';
    await c.installCollector(); assert.equal(calls, 1);
    assert.equal(c.canInstall, false);
    assert.equal(c.canConfigure, false);
    c.apply(collectorState({settings:{enabled:false,includeGluetun:false},installation:{phase:'ready'}}));
    assert.equal(c.canConfigure, true);
    assert.equal(c.collectionEnabled, false);
});
test('installer does not accept a reply from an instance disconnected during installation', async () => {
    const c = connectionsContext();
    c.apply(collectorState({enabled:false,installation:{phase:'idle'}}));
    c.installAccepted = true;
    let release;
    c.request = () => new Promise(resolve => { release = resolve; });
    const pending = c.installCollector();
    c.invalidateAvailability();
    release({ok:true,installation:{phase:'ready'}});
    await pending;
    assert.equal(c.installation, null);
    assert.equal(c.canInstall, false);
    assert.equal(c.canConfigure, false);
});
test('older agents never expose an unsupported installation action', () => {
    const c = connectionsContext();
    c.apply(collectorState({enabled:false}));
    assert.equal(c.canInstall, false);
});

test('all-instances selection excludes unchecked servers and unavailable collector snapshots', () => {
    const c = context(); c.instance = '*';
    c.snapshots = { '': {containers:[container('local')]}, remote: {containers:[container('remote')]} };
    c.connectionSnapshots = { '': {live:{groups:[]}}, remote: {live:{groups:[]}} };
    assert.equal(c.connectionSources.length, 2);
    c.toggleInstance('remote', false);
    assert.equal(c.entries.length, 1);
    assert.equal(c.connectionSources.length, 1);
    c.connectionSnapshots.remote = {live:{groups:[{key:'late'}]}};
    assert.equal(c.connectionSources.length, 1);
    c.toggleInstance('remote', true);
    assert.equal(c.entries.length, 2);
    assert.equal(c.connectionSources.length, 1);
    c.connectionSnapshots.remote = {live:{groups:[]}};
    c.failures = ['remote'];
    assert.equal(c.connectionSources.length, 1);
    c.instance = 'remote'; c.failures = [];
    assert.equal(c.entries.length, 1);
    assert.equal(c.connectionSources[0].endpoint, 'remote');
});
test('failed collector reads withdraw its data from the shared map without losing private history', () => {
    const c = connectionsContext(); const emitted = [];
    c.$emit = (event, value) => emitted.push({event, value});
    const snapshot = {groups:[]};
    c.apply(collectorState({snapshot}));
    assert.equal(emitted.at(-1).value.live, snapshot);
    c.apply({ok:false});
    assert.equal(emitted.at(-1).value, null);
    assert.equal(c.current, snapshot);
    c.invalidateAvailability();
    assert.equal(emitted.at(-1).value, null);
});
