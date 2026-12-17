import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

// Dependency-contract test (spec 012) for fflate, which spec 016 uses to
// write the DOCX package. The app relies on exactly two behaviors: zip a set
// of named entries, and get them back byte-for-byte.
describe("fflate", () => {
  it("round-trips a string entry", () => {
    const zipped = zipSync({ "a.txt": strToU8("hello, world") });
    expect(strFromU8(unzipSync(zipped)["a.txt"])).toBe("hello, world");
  });

  it("round-trips a binary entry unchanged", () => {
    const bytes = new Uint8Array([0, 1, 2, 127, 128, 250, 255]);
    const zipped = zipSync({ "a.bin": bytes });
    expect(Array.from(unzipSync(zipped)["a.bin"])).toEqual([0, 1, 2, 127, 128, 250, 255]);
  });

  it("keeps every entry of a multi-part archive", () => {
    const zipped = zipSync({ "one.xml": strToU8("<a/>"), "two.xml": strToU8("<b/>") });
    expect(Object.keys(unzipSync(zipped)).sort()).toEqual(["one.xml", "two.xml"]);
  });
});
