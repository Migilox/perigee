import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const site = JSON.parse(fs.readFileSync("src/lib/og/site.json", "utf8"));
const html = fs.readFileSync("index.html", "utf8");

test("site.json declares x:game and Esoteric 5D assets", () => {
  assert.equal(site.ogType, "x:game");
  assert.equal(site.og.image, "/og/perigee-x-game-5d.png");
  assert.equal(site.brand.emblem, "/brand/prg-emblem-5d.svg");
  assert.equal(site.brand.eyeMandala, "/brand/prg-eye-mandala.svg");
  assert.equal(site.brand.wordmark, "/brand/perigee-wordmark-5d.svg");
});

test("index.html sets og:type x:game and og:image", () => {
  assert.match(html, /property="og:type"\s+content="x:game"/);
  assert.match(html, /property="og:image"\s+content="\/og\/perigee-x-game-5d\.png"/);
});

test("required public assets exist and have valid headers", () => {
  const required = [
    "public/brand/prg-emblem-5d.svg",
    "public/brand/prg-eye-mandala.svg",
    "public/brand/perigee-wordmark-5d.svg",
    "public/og/perigee-x-game-5d.png",
    "public/og/prg-token-card-5d.png",
  ];
  for (const rel of required) {
    const buf = fs.readFileSync(path.resolve(rel));
    assert.ok(buf.length > 0, rel);
    if (rel.endsWith(".png")) {
      assert.equal(buf[0], 0x89);
      assert.equal(buf[1], 0x50);
      assert.equal(buf[2], 0x4e);
      assert.equal(buf[3], 0x47);
    }
    if (rel.endsWith(".svg")) {
      assert.match(buf.toString("utf8"), /<svg/);
    }
  }
});
