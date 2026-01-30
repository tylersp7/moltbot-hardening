import { describe, expect, it } from "vitest";

import { LruMap } from "./lru-map.js";

describe("LruMap", () => {
  it("should store and retrieve values", () => {
    const map = new LruMap<string, number>(3);
    map.set("a", 1);
    map.set("b", 2);
    map.set("c", 3);

    expect(map.get("a")).toBe(1);
    expect(map.get("b")).toBe(2);
    expect(map.get("c")).toBe(3);
    expect(map.size).toBe(3);
  });

  it("should evict oldest entries when exceeding max size", () => {
    const map = new LruMap<string, number>(3);
    map.set("a", 1);
    map.set("b", 2);
    map.set("c", 3);
    map.set("d", 4); // Should evict "a"

    expect(map.get("a")).toBeUndefined();
    expect(map.get("b")).toBe(2);
    expect(map.get("c")).toBe(3);
    expect(map.get("d")).toBe(4);
    expect(map.size).toBe(3);
  });

  it("should update position when getting a key", () => {
    const map = new LruMap<string, number>(3);
    map.set("a", 1);
    map.set("b", 2);
    map.set("c", 3);

    // Access "a" to make it most recently used
    expect(map.get("a")).toBe(1);

    // Add new entry - should evict "b" (now oldest)
    map.set("d", 4);

    expect(map.get("a")).toBe(1); // Still present
    expect(map.get("b")).toBeUndefined(); // Evicted
    expect(map.get("c")).toBe(3);
    expect(map.get("d")).toBe(4);
  });

  it("should update position when setting existing key", () => {
    const map = new LruMap<string, number>(3);
    map.set("a", 1);
    map.set("b", 2);
    map.set("c", 3);

    // Update "a" to make it most recently used
    map.set("a", 10);

    // Add new entry - should evict "b" (now oldest)
    map.set("d", 4);

    expect(map.get("a")).toBe(10);
    expect(map.get("b")).toBeUndefined();
    expect(map.get("c")).toBe(3);
    expect(map.get("d")).toBe(4);
  });

  it("should return undefined for non-existent keys", () => {
    const map = new LruMap<string, number>(3);
    map.set("a", 1);

    expect(map.get("nonexistent")).toBeUndefined();
  });

  it("should support delete operation", () => {
    const map = new LruMap<string, number>(3);
    map.set("a", 1);
    map.set("b", 2);

    map.delete("a");

    expect(map.get("a")).toBeUndefined();
    expect(map.size).toBe(1);
  });

  it("should support has operation", () => {
    const map = new LruMap<string, number>(3);
    map.set("a", 1);

    expect(map.has("a")).toBe(true);
    expect(map.has("b")).toBe(false);
  });

  it("should support clear operation", () => {
    const map = new LruMap<string, number>(3);
    map.set("a", 1);
    map.set("b", 2);

    map.clear();

    expect(map.size).toBe(0);
    expect(map.get("a")).toBeUndefined();
  });

  it("should support iteration", () => {
    const map = new LruMap<string, number>(3);
    map.set("a", 1);
    map.set("b", 2);

    const entries = [...map.entries()];
    expect(entries).toEqual([
      ["a", 1],
      ["b", 2],
    ]);
  });

  it("should report max size", () => {
    const map = new LruMap<string, number>(100);
    expect(map.getMaxSize()).toBe(100);
  });

  it("should handle max size of 1", () => {
    const map = new LruMap<string, number>(1);
    map.set("a", 1);
    map.set("b", 2);

    expect(map.size).toBe(1);
    expect(map.get("a")).toBeUndefined();
    expect(map.get("b")).toBe(2);
  });
});
