import assert from "node:assert/strict";
import test from "node:test";
import yaml from "yaml";
import { envsubstYAML, parseDockerPortLink } from "./util-common";

test("substitutes nested Compose values without changing keys or alias targets twice", () => {
    const source = [
        "services:",
        "  app:",
        "    ports:",
        "      - target: 80",
        "        published: '${PORT}'",
        "    volumes:",
        "      - source: '${DATA}'",
        "        read_only: true",
        "    labels: { '${KEY}': '${DATA}' }",
        "x-list: &list [[ '${DATA}' ]]",
        "x-copy: *list",
    ].join("\n");
    const doc = yaml.parse(envsubstYAML(source, {
        PORT: "8080",
        DATA: "/data",
        KEY: "unchanged",
    }));
    assert.deepEqual(doc.services.app.ports, [{ target: 80,
        published: "8080" }]);
    assert.deepEqual(doc.services.app.volumes, [{ source: "/data",
        read_only: true }]);
    assert.deepEqual(doc.services.app.labels, { "${KEY}": "/data" });
    assert.deepEqual(doc["x-list"], [[ "/data" ]]);
    assert.equal(doc["x-copy"], doc["x-list"]);
});

test("supports scalar, sequence and empty YAML roots", () => {
    const env = { NAME: "app" };
    assert.equal(yaml.parse(envsubstYAML("${NAME}", env)), "app");
    assert.deepEqual(yaml.parse(envsubstYAML("- ${NAME}", env)), [ "app" ]);
    assert.equal(yaml.parse(envsubstYAML("", env)), null);
});

test("numeric ports use the same links as quoted ports", () => {
    for (const port of [ 3000, 443 ]) {
        assert.deepEqual(parseDockerPortLink(port, "example.test"), parseDockerPortLink(String(port), "example.test"));
    }
});
