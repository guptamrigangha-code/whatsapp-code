import test from "node:test";
import assert from "node:assert/strict";
import { splitText, CHUNK_LIMIT } from "../src/chunker.js";

test("short text stays one chunk", () => {
  assert.deepEqual(splitText("hello"), ["hello"]);
  assert.deepEqual(splitText(""), []);
});

test("splits at paragraph boundaries first", () => {
  const paras = ["a".repeat(2000), "b".repeat(2000), "c".repeat(2000)];
  const chunks = splitText(paras.join("\n\n"));
  assert.equal(chunks.length, 3);
  for (const c of chunks) assert.ok(c.length <= CHUNK_LIMIT);
  assert.deepEqual(chunks, paras);
});

test("splits at line breaks when no paragraph fits", () => {
  const lines = Array.from({ length: 900 }, (_, i) => `line ${i}`);
  const chunks = splitText(lines.join("\n"));
  assert.ok(chunks.length > 1);
  for (const c of chunks) assert.ok(c.length <= CHUNK_LIMIT);
  assert.equal(chunks.join("\n"), lines.join("\n"));
});

test("hard-cuts text without any separator", () => {
  const chunks = splitText("x".repeat(10000));
  assert.equal(chunks.length, 3);
  assert.deepEqual(chunks.map((c) => c.length), [3500, 3500, 3000]);
});

test("no content lost on mixed text", () => {
  const text = `${"word ".repeat(1500)}\n\n${"y".repeat(4000)} end of it`;
  const chunks = splitText(text);
  const original = text.replace(/\s+/g, "");
  const rejoined = chunks.join("").replace(/\s+/g, "");
  assert.equal(rejoined.length, original.length);
  assert.equal(rejoined, original);
});
