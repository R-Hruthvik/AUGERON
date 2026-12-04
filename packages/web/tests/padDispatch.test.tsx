import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshImport, installBrowserStubs, removeBrowserStubs } from "./support/browser";

type Scroll = typeof import("../src/components/scrollToCoord");

beforeEach(() => {
  installBrowserStubs();
});

afterEach(() => {
  removeBrowserStubs();
});

describe("scrollToCoord lookup", () => {
  it("returns -1 when the address is not on the sheet, and the position when it is", async () => {
    const scroll: Scroll = await freshImport(() => import("../src/components/scrollToCoord"));
    const items = [{ coord: "§1" }, { coord: "§1a" }, { coord: "§1.1" }];

    expect(scroll.indexOfCoord(items, "§9z")).toBe(-1);
    expect(scroll.indexOfCoord(items, "§1.1")).toBe(2);
  });
});
