import { afterEach, describe, expect, it, vi } from "vitest";
import { createActor, waitFor } from "xstate";
import { create, materialize, update } from "./doc";
import { hlc } from "./hlc";
import { list, world, worldOn } from "./lists";
import { appMachine, type Deps } from "./machine";
import { makeRepeating } from "./repeat";
import { add, logItems, setStatus, type Op } from "./ops";

function deps(over: Partial<Deps> = {}) {
  let push: (docs: unknown[]) => void = () => {};
  const d: Deps = {
    keyStatus: vi.fn(async () => null),
    saveKey: vi.fn(async () => "npub1test"),
    load: vi.fn(async () => []),
    save: vi.fn(async () => {}),
    listen: (fn) => ((push = fn), () => {}),
    now: () => Date.parse("2026-11-23T10:00:00"),
    ...over,
  };
  return { d, push: (docs: unknown[]) => push(docs) };
}

const ready = (actor: ReturnType<typeof start>) =>
  waitFor(actor, (s) => s.matches({ data: "ready" }));
const start = (d: Deps) => createActor(appMachine(d)).start();

describe("app machine", () => {
  it("asks for a key when none is stored and saves a new one", async () => {
    const { d } = deps();
    const actor = start(d);
    await waitFor(actor, (s) => s.matches({ key: "missing" }));
    actor.send({ type: "key.create" });
    await waitFor(actor, (s) => s.matches({ key: "ready" }));
    expect(d.saveKey).toHaveBeenCalledWith("generate_key", undefined);
    expect(actor.getSnapshot().context.npub).toBe("npub1test");
  });

  it("shows the import error and stays on key setup", async () => {
    const { d } = deps({ saveKey: async () => Promise.reject("That is not a valid nsec") });
    const actor = start(d);
    await waitFor(actor, (s) => s.matches({ key: "missing" }));
    actor.send({ type: "key.import", nsec: "nope" });
    await waitFor(actor, (s) => !!s.context.keyError);
    expect(actor.getSnapshot().context.keyError).toBe("That is not a valid nsec");
  });

  it("loads stored documents, applies edits and saves them as dirty", async () => {
    const clock = hlc("x", () => 1);
    const stored = create("todo", "t1", { title: "stored", start: "inbox" }, clock);
    const { d } = deps({ load: async () => [stored, { junk: true }] });
    const actor = start(d);
    await ready(actor);
    actor.send({ type: "change", op: add("todo", { title: "new" }, "inbox") });
    const w = world(actor.getSnapshot().context.docs.values());
    expect(list(w, "inbox", "2026-11-23")[0]!.items.map((t) => t.title)).toEqual(["stored", "new"]);
    expect(d.save).toHaveBeenCalledWith([expect.objectContaining({ type: "todo" })], true);
  });

  it("merges documents from other windows and sync without saving them again", async () => {
    const clock = hlc("x", () => 1);
    const base = create("todo", "t1", { title: "a" }, clock);
    const { d, push } = deps({ load: async () => [base] });
    const actor = start(d);
    await ready(actor);
    push([
      update(
        base,
        { notes: "from elsewhere" },
        hlc("y", () => 2),
      ),
    ]);
    expect(materialize(actor.getSnapshot().context.docs.get("t1")!)).toMatchObject({
      title: "a",
      notes: "from elsewhere",
    });
    expect(d.save).not.toHaveBeenCalled();
  });

  it("reports a failing edit instead of crashing", async () => {
    const { d } = deps();
    const actor = start(d);
    await ready(actor);
    actor.send({
      type: "change",
      op: () => {
        throw new Error("No item x");
      },
    });
    expect(actor.getSnapshot().context.error).toBe("No item x");
  });

  it("undoes and redoes edits, and a new edit clears the redo stack", async () => {
    const { d } = deps();
    const actor = start(d);
    await ready(actor);
    const titles = () =>
      list(world(actor.getSnapshot().context.docs.values()), "inbox", "2026-11-23")[0]!.items.map(
        (t) => t.title,
      );
    actor.send({ type: "change", op: add("todo", { title: "a" }, "inbox") });
    actor.send({ type: "change", op: add("todo", { title: "b" }, "inbox") });
    actor.send({ type: "undo" });
    expect(titles()).toEqual(["a"]);
    actor.send({ type: "undo" });
    expect(titles()).toEqual([]);
    actor.send({ type: "redo" });
    actor.send({ type: "undo" });
    actor.send({ type: "change", op: add("todo", { title: "c" }, "inbox") });
    actor.send({ type: "redo" });
    expect(titles()).toEqual(["c"]);
    expect(actor.getSnapshot().context.redo).toEqual([]);
    expect(d.save).toHaveBeenLastCalledWith([expect.objectContaining({ type: "todo" })], true);
  });
});

describe("ticked items", () => {
  afterEach(() => void vi.useRealTimers());

  async function inbox(titles: string[]) {
    vi.useFakeTimers({ now: new Date(2026, 10, 23, 10) });
    const { d, push } = deps({ now: () => Date.now() });
    const actor = start(d);
    await ready(actor);
    const context = () => actor.getSnapshot().context;
    const change = (op: Op) => actor.send({ type: "change", op });
    for (const title of titles) change(add("todo", { title }, "inbox"));
    const id = (title: string) =>
      world(context().docs.values()).todos.find((t) => t.title === title && !t.repeat)!.id;
    const shown = () => {
      const w = worldOn(context().docs.values(), context().today);
      w.lingering = context().lingering;
      return list(w, "inbox", context().today)[0]!.items.map((t) => t.title);
    };
    const tick = (title: string) => change(setStatus([id(title)], "completed"));
    const fading = () => actor.getSnapshot().matches({ linger: "fading" });
    return { d, push, actor, change, id, shown, tick, fading };
  }

  it("are saved at once, linger, then fade and go", async () => {
    const { d, shown, tick, fading } = await inbox(["a", "b"]);
    tick("a");
    expect(d.save).toHaveBeenLastCalledWith(
      [expect.objectContaining({ f: expect.objectContaining({ status: expect.anything() }) })],
      true,
    );
    vi.advanceTimersByTime(1499);
    expect([shown(), fading()]).toEqual([["a", "b"], false]);
    vi.advanceTimersByTime(1);
    expect([shown(), fading()]).toEqual([["a", "b"], true]);
    vi.advanceTimersByTime(300);
    expect([shown(), fading()]).toEqual([["b"], false]);
  });

  it("all wait again after each new tick, and a second tick keeps one", async () => {
    const { shown, tick } = await inbox(["a", "b", "c"]);
    tick("a");
    vi.advanceTimersByTime(1000);
    tick("b");
    vi.advanceTimersByTime(1000);
    tick("b");
    vi.advanceTimersByTime(1499);
    expect(shown()).toEqual(["a", "b", "c"]);
    vi.advanceTimersByTime(301);
    expect(shown()).toEqual(["b", "c"]);
  });

  it("come back to their place on undo, before and after they're gone", async () => {
    const { actor, shown, tick } = await inbox(["a", "b", "c"]);
    for (const wait of [500, 5000]) {
      tick("b");
      vi.advanceTimersByTime(wait);
      actor.send({ type: "undo" });
      vi.advanceTimersByTime(5000);
      expect(shown()).toEqual(["a", "b", "c"]);
    }
  });

  it("stay while open in the editor, and go at once when you leave the list", async () => {
    const { actor, id, shown, tick } = await inbox(["a", "b"]);
    actor.send({ type: "edit", id: id("a") });
    tick("a");
    vi.advanceTimersByTime(5000);
    expect(shown()).toEqual(["a", "b"]);
    actor.send({ type: "edit", id: null });
    vi.advanceTimersByTime(1800);
    expect(shown()).toEqual(["b"]);
    tick("b");
    actor.send({ type: "view", view: "today" });
    expect(shown()).toEqual([]);
  });

  it("go at once when finished elsewhere, and never fade under Daily", async () => {
    const { actor, push, change, id, shown, tick } = await inbox(["a", "b"]);
    const doc = actor.getSnapshot().context.docs.get(id("a"))!;
    const later = hlc("y", () => Date.parse("2026-11-23T10:00:01"));
    push([update(doc, { status: "completed", stopped: 1 }, later)]);
    expect(shown()).toEqual(["b"]);
    change(logItems("daily"));
    vi.advanceTimersByTime(1000);
    tick("b");
    vi.advanceTimersByTime(5000);
    expect(shown()).toEqual(["b"]);
    tick("b");
    tick("b");
    expect(actor.getSnapshot().context.lingering.size).toBe(0);
  });

  it("still set a repeating to-do's next date", async () => {
    const { actor, change, id, tick } = await inbox(["a"]);
    change(makeRepeating(id("a"), { mode: "after", every: 1, unit: "week" }));
    tick("a");
    const template = world(actor.getSnapshot().context.docs.values()).todos.find((t) => t.repeat);
    expect(template?.next).toBe("2026-11-30");
  });
});
