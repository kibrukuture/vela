import { describe, expect, test } from "bun:test";
import { Checker } from "../src/checker";
import { generateC } from "../src/codegen";
import { OwnershipChecker } from "../src/ownership";
import { parse } from "../src/parser";

function messages(source: string): string[] {
  const parsed = parse(source);
  expect(parsed.diagnostics).toEqual([]);
  return new Checker().check(parsed.program).diagnostics.map((d) => d.message);
}

describe("ui builtins", () => {
  test("window and drawing functions are typed", () => {
    const source = `
      let w = ui.window(320, 200, "test");
      ui.frame(w, 0x101820);
      ui.rect(w, 10, 10, 100, 50, 0xFF0000);
      ui.rectA(w, 0, 0, 10, 10, 0xFFFFFF, 128);
      ui.circle(w, 50, 50, 8, 0x00FF00);
      ui.roundRect(w, 60, 10, 40, 20, 6, 0x0000FF);
      ui.drawText(w, 10, 80, "Vela", 0xFFFFFF);
      let code = ui.poll(w);
      let mx = ui.mouseX();
      let my = ui.mouseY();
      let down = ui.mouseDown();
      let px = ui.pixel(w, 50, 30);
      let ok = ui.save(w, "/tmp/x.png");
      let ww = ui.width(w);
      let wh = ui.height(w);
      let key = ui.key(w);
      let typed = ui.text(w);
      ui.present(w);
    `;
    expect(messages(source)).toEqual([]);
  });

  test("bad arguments are reported", () => {
    expect(messages('let w = ui.window(320, 200, "t"); ui.rect(w, 1, 2, 3, 4);')).toEqual([
      "expected 6 argument(s), got 5",
    ]);
  });

  test("unknown ui members are reported", () => {
    expect(messages("ui.nope();")).toEqual(["'ui' has no member 'nope'"]);
  });

  test("ui calls do not consume their arguments", () => {
    const source = `
      let w = ui.window(10, 10, "t");
      let label = "hi";
      ui.drawText(w, 0, 0, label, 0xFFFFFF);
      ui.drawText(w, 0, 20, label, 0xFFFFFF);
    `;
    const parsed = parse(source);
    expect(parsed.diagnostics).toEqual([]);
    const checker = new Checker();
    expect(checker.check(parsed.program).diagnostics).toEqual([]);
    expect(new OwnershipChecker(checker.types).check(parsed.program).diagnostics).toEqual([]);
  });

  test("the SDL shim is emitted only for ui programs", () => {
    const uiParsed = parse('let w = ui.window(10, 10, "t");');
    const uiChecker = new Checker();
    uiChecker.check(uiParsed.program);
    const uiCode = generateC(uiParsed.program, uiChecker.types).code;
    expect(uiCode).toContain("#include <SDL2/SDL.h>");
    expect(uiCode).toContain("vela_ui_window(");

    const plainParsed = parse("print(1);");
    const plainChecker = new Checker();
    plainChecker.check(plainParsed.program);
    const plainCode = generateC(plainParsed.program, plainChecker.types).code;
    expect(plainCode).not.toContain("SDL");
  });
});
