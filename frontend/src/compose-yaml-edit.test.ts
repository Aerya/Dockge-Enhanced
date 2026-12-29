import assert from "node:assert/strict";
import test from "node:test";
import { parseDocument } from "yaml";
import { editComposeYAML } from "./compose-yaml-edit";

const fixture = `# My compose
x-common: &common
  restart: unless-stopped

services:
  web:
    <<: *common
    image: 'nginx:old' # keep me
    labels: {version: "001", date: "2026-11-06"}
    command: |-
      echo hello
      echo world
    ports:
      # public port
      - "8080:80"
    tmpfs:
      - /run
  db:
    image: postgres:latest
    volumes:
      - type: tmpfs
        target: /tmp
        tmpfs:
          mode: 01777
# footer
`;

test("opening and saving is byte-identical, including empty UI networks", () => {
    const config = parseDocument(fixture).toJS();
    config.networks = {};
    assert.equal(editComposeYAML(fixture, config), fixture);
    assert.equal(editComposeYAML("# empty\n", { services: {},
        networks: {} }), "# empty\n");
});

test("one scalar edit changes only its original quoted token", () => {
    const config = parseDocument(fixture).toJS();
    config.services.web.image = "nginx:new";
    assert.equal(editComposeYAML(fixture, config), fixture.replace("'nginx:old'", "'nginx:new'"));
});

test("flow map and sequence leaf edits preserve comments, anchors and other syntax", () => {
    const config = parseDocument(fixture).toJS();
    config.services.web.labels.version = "002";
    config.services.web.ports[0] = "9090:80";
    assert.equal(editComposeYAML(fixture, config), fixture.replace("\"001\"", "\"002\"").replace("\"8080:80\"", "\"9090:80\""));
});

test("nested additions and deletions preserve unrelated source", () => {
    const source = "services:\n  web:\n    image: nginx\n    restart: always\n  db:\n    image: postgres # untouched\n";
    const config = parseDocument(source).toJS();
    delete config.services.web.restart;
    config.services.web.ports = [ "8080:80" ];
    const result = editComposeYAML(source, config);
    assert.deepEqual(parseDocument(result).toJS(), config);
    assert.ok(result.endsWith("  db:\n    image: postgres # untouched\n"));
    assert.ok(result.startsWith("services:\n  web:\n    image: nginx\n"));
});

test("empty mappings and new services remain valid", () => {
    for (const source of [ "services: {}\n", "services:\n  web:\n    image: nginx\n" ]) {
        const config = parseDocument(source).toJS();
        config.services = {};
        assert.deepEqual(parseDocument(editComposeYAML(source, config)).toJS(), config);
        config.services = { app: { image: "alpine",
            ports: [ "8080:80" ] } };
        assert.deepEqual(parseDocument(editComposeYAML(source, config)).toJS(), config);
    }
});

test("CRLF is preserved for scalar edits", () => {
    const source = fixture.replaceAll("\n", "\r\n");
    const config = parseDocument(source).toJS();
    config.services.db.image = "postgres:17";
    assert.equal(editComposeYAML(source, config), source.replace("postgres:latest", "postgres:17"));
});

test("Compose tags outside the edited leaf are retained", () => {
    const source = "services:\n  web:\n    image: nginx\n    ports: !override [8080:80]\n    command: !reset null\n";
    const config = parseDocument(source).toJS();
    config.services.web.image = "nginx:stable";
    assert.equal(editComposeYAML(source, config), source.replace("image: nginx", "image: nginx:stable"));
});

test("invalid source is rejected, not normalized into another document", () => {
    assert.throws(() => editComposeYAML("services: [\n", { services: {} }));
});

test("creating the first service preserves a comment-only document", () => {
    const source = "# keep this header\r\n";
    const config = { services: { web: { image: "nginx" } } };
    const result = editComposeYAML(source, config);
    assert.ok(result.startsWith(source));
    assert.deepEqual(parseDocument(result).toJS(), config);
    assert.ok(!result.replaceAll("\r\n", "").includes("\n"));
});

test("editing a block scalar preserves its string value and unrelated source", () => {
    const config = parseDocument(fixture).toJS();
    config.services.web.command = "echo new\necho again\n";
    const result = editComposeYAML(fixture, config);
    assert.deepEqual(parseDocument(result).toJS(), config);
    assert.ok(result.endsWith(fixture.slice(fixture.indexOf("    ports:"))));
});

test("adding and removing list entries retain existing comments and spellings", () => {
    const source = "services:\n  web:\n    ports:\n      # first\n      - \"8080:80\" # keep\n      - \"9090:90\"\n    image: nginx\n";
    for (const ports of [[ "8080:80", "9090:90", "7070:70" ], [ "8080:80" ], [ "5050:50", "8080:80", "9090:90" ]]) {
        const config = parseDocument(source).toJS();
        config.services.web.ports = ports;
        const result = editComposeYAML(source, config);
        assert.deepEqual(parseDocument(result).toJS(), config);
        assert.ok(result.includes("      # first\n"));
        assert.ok(result.includes("      - \"8080:80\" # keep\n"));
        assert.ok(result.endsWith("    image: nginx\n"));
    }
});

test("flow list additions keep quoted mounts, anchors, aliases, blank lines and comments", () => {
    const source = "services:\r\n  web:\r\n    volumes: [&data './one:/one', # keep\r\n\r\n      \"./two:/two\"] # end\r\nx-volume: *data\r\n";
    const config = parseDocument(source).toJS();
    config.services.web.volumes.push("./more:/more");
    const result = editComposeYAML(source, config);
    assert.equal(result, "services:\r\n  web:\r\n    volumes: [&data './one:/one', # keep\r\n\r\n      \"./two:/two\", ./more:/more] # end\r\nx-volume: *data\r\n");
    config.services.web.volumes.pop();
    assert.equal(editComposeYAML(result, config), source);
    config.services.web.volumes.shift();
    assert.throws(() => editComposeYAML(source, config));
});

test("insertion before tagged and anchored values keeps their prefixes attached", () => {
    const source = "ports: !override [&port '80:80', \"90:90\",] # end\nother: *port\n";
    const config = parseDocument(source).toJS();
    config.ports.unshift("70:70");
    assert.equal(editComposeYAML(source, config), "ports: !override [70:70, &port '80:80', \"90:90\",] # end\nother: *port\n");
});

test("flow maps preserve retained entries when adding, deleting and editing keys together", () => {
    const source = "labels: {a: 'one', # group\n\n  b: &label \"002\", old: false,} # end\ncopy: *label\n";
    const config = parseDocument(source).toJS();
    config.labels.a = "two";
    delete config.labels.old;
    config.labels.extra = "a,b";
    const result = editComposeYAML(source, config);
    assert.ok(result.includes("a: 'two', # group\n\n  b: &label \"002\""));
    assert.ok(result.endsWith(",} # end\ncopy: *label\n"));
    assert.deepEqual(parseDocument(result).toJS(), config);
});

test("empty, multiline and trailing-comma flow collections retain their comments", () => {
    for (const source of [ "items: [ # note\n  ]", "items: [a, b, # note\n  ]", "items: [a, b # note\n  ]" ]) {
        for (const items of [[], [ "new" ], [ "a", "b", "new" ]]) {
            const result = editComposeYAML(source, { items });
            assert.ok(result.includes("# note\n"));
            assert.deepEqual(parseDocument(result).toJS(), { items });
        }
    }
});

test("a shared anchor is edited once without expanding its aliases", () => {
    const source = "x-labels: &labels {version: '1'}\nservices:\n  app:\n    labels: *labels # shared\n";
    const config = parseDocument(source).toJS();
    config.services.app.labels.version = "2";
    assert.equal(editComposeYAML(source, config), source.replace("'1'", "'2'"));
    config.services.app.labels = { version: "3" };
    assert.throws(() => editComposeYAML(source, config));
});

test("flow maps allow shorthand networks and explicit key indicators", () => {
    const source = "networks: {default, ? extra: {}}\n";
    assert.equal(editComposeYAML(source, { networks: { default: null } }), "networks: {default}\n");
    const result = editComposeYAML("networks: {default}\n", { networks: { default: null,
        extra: {} } });
    assert.ok(result.startsWith("networks: {default, extra:"));
    assert.deepEqual(parseDocument(result).toJS(), parseDocument(source).toJS());
    assert.equal(editComposeYAML(source, { networks: {} }), "networks: {}\n");
});

test("insertion before a commented list item keeps its comment next to it", () => {
    assert.equal(editComposeYAML("items: [a, # for b\n  b]", { items: [ "a", "new", "b" ] }),
        "items: [a, new, # for b\n  b]");
});

test("a closing bracket aligned with the key keeps its own line after appending", () => {
    const source = "services:\n  web:\n    volumes: [\n      ./one:/one,\n      ./two:/two\n    ] # end\n";
    const config = parseDocument(source).toJS();
    config.services.web.volumes.push("./more:/more");
    assert.equal(editComposeYAML(source, config), source.replace("./two:/two", "./two:/two,\n      ./more:/more"));
});

test("editing a plain scalar inside a flow collection quotes reserved punctuation", () => {
    const source = "items: [a, b, c] # keep\nlabels: {key: plain}\n";
    const config = parseDocument(source).toJS();
    config.items[1] = "a,b";
    config.labels.key = "item[1]";
    const result = editComposeYAML(source, config);
    assert.deepEqual(parseDocument(result).toJS(), config);
    assert.ok(result.includes(", c] # keep"));
});

test("prepending never separates an anchor from its commented value", () => {
    const source = "ports: [&port # keep\n  '80:80', '90:90']\nother: *port\n";
    const config = parseDocument(source).toJS();
    config.ports.unshift("70:70");
    assert.equal(editComposeYAML(source, config), "ports: [70:70, &port # keep\n  '80:80', '90:90']\nother: *port\n");
});

test("replacing a multiline scalar cannot insert inside the deleted token", () => {
    assert.equal(editComposeYAML("items: [\"a\n b\", c]\n", { items: [ "new" ] }), "items: [new]\n");
});

test("multiline append and removal restore both comma styles and line endings", () => {
    for (const newline of [ "\n", "\r\n" ]) {
        for (const comma of [ "", "," ]) {
            for (const note of [ "", " # keep" ]) {
                const source = "items: [a, b" + comma + note + newline + "]" + newline;
                const added = editComposeYAML(source, { items: [ "a", "b", "c" ] });
                assert.equal(editComposeYAML(added, { items: [ "a", "b" ] }), source);
            }
        }
    }
});
